import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { getAuth } from "@clerk/express";
import { eq, count } from "drizzle-orm";
import {
  db,
  usersTable,
  userRolesTable,
  customerProfilesTable,
  vehiclesTable,
  vehicleSubmissionsTable,
  audioUploadsTable,
  imageUploadsTable,
  ordersTable,
  productEntitlementsTable,
  generatedReportsTable,
  generatedListingsTable,
} from "@workspace/db";
import { isValidRealEmail, normalizeEmail } from "./emailValidation";

export interface ActorRequest extends Request {
  actorId?: string;
  isAuthenticatedUser?: boolean;
  actorRoles?: string[];
}

const GUEST_COOKIE = "rydsell_guest_id";

export async function ensureUserRecord(
  userId: string,
  isGuest: boolean,
  email?: string | null,
  fullName?: string | null,
): Promise<string[]> {
  const existing = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (existing.length === 0) {
    await db
      .insert(usersTable)
      .values({
        id: userId,
        email: email ?? null,
        fullName: fullName ?? null,
        isGuest,
      })
      .onConflictDoNothing();

    await db
      .insert(customerProfilesTable)
      .values({ userId })
      .onConflictDoNothing();

    await db
      .insert(userRolesTable)
      .values({ userId, role: "customer" })
      .onConflictDoNothing();

    // First non-guest signed-in user automatically receives super_admin so the founder can operate Admin/Concierge immediately
    if (!isGuest) {
      const [{ total }] = await db
        .select({ total: count() })
        .from(userRolesTable)
        .where(eq(userRolesTable.role, "super_admin"));

      if (Number(total) === 0) {
        await db
          .insert(userRolesTable)
          .values({ userId, role: "super_admin" })
          .onConflictDoNothing();
      }
    }
  } else if (!isGuest && (email || fullName)) {
    await db
      .update(usersTable)
      .set({
        email: email ?? existing[0].email,
        fullName: fullName ?? existing[0].fullName,
        isGuest: false,
        updatedAt: new Date(),
      })
      .where(eq(usersTable.id, userId));
  }

  const roles = await db
    .select({ role: userRolesTable.role })
    .from(userRolesTable)
    .where(eq(userRolesTable.userId, userId));

  return roles.map((r) => r.role);
}

async function mergeGuestIntoUser(guestId: string, clerkUserId: string): Promise<void> {
  if (!guestId || guestId === clerkUserId) return;
  const [guest] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, guestId))
    .limit(1);

  if (!guest || !guest.isGuest) return;

  // Preserve captured lead email if Clerk user has no real email yet (never overwrite a real Clerk email)
  if (isValidRealEmail(guest.email)) {
    const [clerkUser] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, clerkUserId))
      .limit(1);
    if (clerkUser && !isValidRealEmail(clerkUser.email)) {
      await db
        .update(usersTable)
        .set({
          email: normalizeEmail(guest.email),
          updatedAt: new Date(),
        })
        .where(eq(usersTable.id, clerkUserId));
    }
  }

  await db.update(vehiclesTable).set({ userId: clerkUserId }).where(eq(vehiclesTable.userId, guestId));
  await db
    .update(vehicleSubmissionsTable)
    .set({ userId: clerkUserId })
    .where(eq(vehicleSubmissionsTable.userId, guestId));
  await db
    .update(audioUploadsTable)
    .set({ userId: clerkUserId })
    .where(eq(audioUploadsTable.userId, guestId));
  await db
    .update(imageUploadsTable)
    .set({ userId: clerkUserId })
    .where(eq(imageUploadsTable.userId, guestId));
  await db.update(ordersTable).set({ userId: clerkUserId }).where(eq(ordersTable.userId, guestId));
  await db
    .update(productEntitlementsTable)
    .set({ userId: clerkUserId })
    .where(eq(productEntitlementsTable.userId, guestId));
  await db
    .update(generatedReportsTable)
    .set({ userId: clerkUserId })
    .where(eq(generatedReportsTable.userId, guestId));
  await db
    .update(generatedListingsTable)
    .set({ userId: clerkUserId })
    .where(eq(generatedListingsTable.userId, guestId));
}

/**
 * Resolves either the signed-in Clerk user or a persistent HttpOnly guest session
 * so mobile sellers can start voice/photo intake with zero friction and keep their work
 * when they sign in later.
 */
export async function resolveActor(
  req: ActorRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const auth = getAuth(req);
  const clerkUserId = (auth?.sessionClaims?.userId as string | undefined) || auth?.userId;
  const guestCookie = req.cookies?.[GUEST_COOKIE] as string | undefined;

  if (clerkUserId) {
    const email = (auth?.sessionClaims?.email as string | undefined) ?? null;
    const roles = await ensureUserRecord(clerkUserId, false, email, null);
    if (guestCookie && guestCookie.startsWith("guest_")) {
      await mergeGuestIntoUser(guestCookie, clerkUserId);
      res.clearCookie(GUEST_COOKIE);
    }
    req.actorId = clerkUserId;
    req.isAuthenticatedUser = true;
    req.actorRoles = roles;
    next();
    return;
  }

  let guestId = guestCookie;
  if (!guestId || !guestId.startsWith("guest_")) {
    guestId = `guest_${crypto.randomBytes(16).toString("hex")}`;
    res.cookie(GUEST_COOKIE, guestId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 1000 * 60 * 60 * 24 * 30,
    });
  }

  const roles = await ensureUserRecord(guestId, true);
  req.actorId = guestId;
  req.isAuthenticatedUser = false;
  req.actorRoles = roles;
  next();
}

export function requireSignedIn(
  req: ActorRequest,
  res: Response,
  next: NextFunction,
): void {
  if (!req.isAuthenticatedUser || !req.actorId) {
    res.status(401).json({ error: "Please sign in to access this resource." });
    return;
  }
  next();
}

export function requireStaff(
  req: ActorRequest,
  res: Response,
  next: NextFunction,
): void {
  const roles = req.actorRoles ?? [];
  const isStaff =
    roles.includes("super_admin") ||
    roles.includes("fulfilment") ||
    roles.includes("support");

  if (!req.isAuthenticatedUser || !isStaff) {
    res.status(403).json({ error: "Staff authorization required." });
    return;
  }
  next();
}

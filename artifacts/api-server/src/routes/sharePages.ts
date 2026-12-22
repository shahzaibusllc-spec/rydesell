import crypto from "node:crypto";
import { Router, type IRouter } from "express";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import {
  db,
  generatedListingsTable,
  sharePagesTable,
  buyerInquiriesTable,
  imageUploadsTable,
  vehicleSubmissionsTable,
  vehiclesTable,
  productEntitlementsTable,
  ordersTable,
  orderItemsTable,
  productsTable,
  analyticsEventsTable,
  type PublicSharePhoto,
} from "@workspace/db";
import { resolveActor, type ActorRequest } from "../lib/auth";
import { isValidRealEmail, normalizeEmail } from "../lib/emailValidation";
import {
  publishStrippedSharePhoto,
  readPublicSharePhoto,
  deletePublicSharePhotos,
} from "../lib/sharePhotos";
import { loadPublicSharePayload } from "../lib/sharePageMeta";
import { sendTransactionalNotification, getDashboardUrl } from "../lib/notifications";

const router: IRouter = Router();

const PAID_ORDER_STATUSES = ["paid", "fulfilling", "delivered", "human_review"];
const INQUIRY_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const INQUIRY_MAX_PER_IP = 5;
const ipInquiryHits = new Map<string, number[]>();

function getClientIp(req: ActorRequest): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  } else if (Array.isArray(xff) && xff[0]) {
    const first = xff[0].split(",")[0]?.trim();
    if (first) return first;
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function checkInquiryRateLimit(ip: string, nowMs: number): boolean {
  const cutoff = nowMs - INQUIRY_WINDOW_MS;
  const recent = (ipInquiryHits.get(ip) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= INQUIRY_MAX_PER_IP) {
    ipInquiryHits.set(ip, recent);
    return false;
  }
  recent.push(nowMs);
  ipInquiryHits.set(ip, recent);
  return true;
}

async function verifyListingEntitlement(
  listingId: number,
  actorId: string,
): Promise<
  | { ok: true; listing: typeof generatedListingsTable.$inferSelect }
  | { ok: false; status: number; error: string }
> {
  const [listing] = await db
    .select()
    .from(generatedListingsTable)
    .where(eq(generatedListingsTable.id, listingId))
    .limit(1);

  if (!listing) return { ok: false, status: 404, error: "Listing not found" };
  if (listing.userId !== actorId) return { ok: false, status: 403, error: "Forbidden" };

  const [directEnt] = await db
    .select({ id: productEntitlementsTable.id })
    .from(productEntitlementsTable)
    .where(
      and(
        eq(productEntitlementsTable.submissionId, listing.submissionId),
        eq(productEntitlementsTable.userId, actorId),
        eq(productEntitlementsTable.productSlug, "listing-generator"),
      ),
    )
    .limit(1);
  if (directEnt) return { ok: true, listing };

  const paidOrders = await db
    .select({ id: ordersTable.id })
    .from(ordersTable)
    .where(
      and(
        eq(ordersTable.submissionId, listing.submissionId),
        eq(ordersTable.userId, actorId),
        inArray(ordersTable.status, PAID_ORDER_STATUSES),
      ),
    );
  if (paidOrders.length === 0) {
    return {
      ok: false,
      status: 403,
      error: "An active Listing Generator entitlement is required.",
    };
  }
  if (paidOrders.some((o) => o.id === listing.orderId)) {
    return { ok: true, listing };
  }

  const items = await db
    .select({ productSlug: orderItemsTable.productSlug })
    .from(orderItemsTable)
    .where(inArray(orderItemsTable.orderId, paidOrders.map((o) => o.id)));
  if (items.length > 0) {
    const products = await db
      .select({ slug: productsTable.slug, includedSlugs: productsTable.includedSlugs })
      .from(productsTable)
      .where(inArray(productsTable.slug, items.map((i) => i.productSlug)));
    if (
      products.some(
        (p) =>
          p.slug === "listing-generator" ||
          (Array.isArray(p.includedSlugs) && p.includedSlugs.includes("listing-generator")),
      )
    ) {
      return { ok: true, listing };
    }
  }

  return {
    ok: false,
    status: 403,
    error: "An active Listing Generator entitlement is required.",
  };
}

function orderPhotosByRecommendation<
  T extends { id: number; category: string; aiCategory: string | null },
>(photos: T[], photoOrder: string[]): T[] {
  if (!Array.isArray(photoOrder) || photoOrder.length === 0) return [...photos];
  const remaining = [...photos];
  const ordered: T[] = [];
  for (const target of photoOrder) {
    const norm = target.toLowerCase().trim();
    if (!norm) continue;
    let idx = remaining.findIndex(
      (p) =>
        p.category.toLowerCase().trim() === norm ||
        (p.aiCategory ?? "").toLowerCase().trim() === norm,
    );
    if (idx === -1) {
      idx = remaining.findIndex(
        (p) =>
          p.category.toLowerCase().includes(norm) ||
          norm.includes(p.category.toLowerCase().trim()) ||
          (p.aiCategory ?? "").toLowerCase().includes(norm),
      );
    }
    if (idx >= 0) {
      const [picked] = remaining.splice(idx, 1);
      ordered.push(picked);
    }
  }
  return [...ordered, ...remaining];
}

// =========================================================================
// A. SELLER ENDPOINTS (authenticated owner + listing-generator entitlement)
// =========================================================================

// 1. POST /api/listings/:id/share — Publish (or republish) EXIF-stripped share page
router.post("/listings/:id/share", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid listing ID" });
    return;
  }

  const auth = await verifyListingEntitlement(id, req.actorId!);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const { selectedPhotoIds, consentConfirmed } = req.body ?? {};
  if (consentConfirmed !== true) {
    res.status(400).json({
      error: "Please confirm your consent before publishing a public share page.",
    });
    return;
  }

  const rawPhotoIds: number[] = Array.isArray(selectedPhotoIds)
    ? Array.from(
        new Set(
          selectedPhotoIds
            .map((n: unknown) => Number(n))
            .filter((n: number) => Number.isInteger(n) && n > 0),
        ),
      )
    : [];

  // Validate every selected photo belongs to this listing's submission
  const allSubmissionPhotos = await db
    .select()
    .from(imageUploadsTable)
    .where(eq(imageUploadsTable.submissionId, auth.listing.submissionId))
    .orderBy(asc(imageUploadsTable.sortOrder), asc(imageUploadsTable.createdAt));

  const photoById = new Map(allSubmissionPhotos.map((p) => [p.id, p]));
  const selectedPhotos = [];
  for (const pid of rawPhotoIds) {
    const found = photoById.get(pid);
    if (!found) {
      res.status(400).json({ error: `Photo #${pid} does not belong to this vehicle submission.` });
      return;
    }
    selectedPhotos.push(found);
  }

  const orderedSelected = orderPhotosByRecommendation(
    selectedPhotos,
    auth.listing.photoOrder ?? [],
  );

  // Check if a non-deleted share page already exists for this listing
  const [existingPage] = await db
    .select()
    .from(sharePagesTable)
    .where(
      and(
        eq(sharePagesTable.listingId, auth.listing.id),
        ne(sharePagesTable.status, "deleted"),
      ),
    )
    .limit(1);

  if (existingPage && existingPage.status === "taken_down") {
    res.status(403).json({
      error: "This share page was taken down by an administrator and cannot be republished.",
    });
    return;
  }

  const slug =
    existingPage && existingPage.status === "unpublished"
      ? existingPage.slug
      : crypto.randomBytes(12).toString("base64url");

  // Clean up prior stripped public copies if updating an existing unpublished/published page
  if (existingPage && Array.isArray(existingPage.publicPhotos) && existingPage.publicPhotos.length > 0) {
    await deletePublicSharePhotos(existingPage.publicPhotos.map((p) => p.storageKey));
  }

  // Strip EXIF/GPS from each selected photo and copy to dedicated public path
  const publicPhotos: PublicSharePhoto[] = [];
  for (let i = 0; i < orderedSelected.length; i++) {
    const photo = orderedSelected[i];
    const published = await publishStrippedSharePhoto({
      privateObjectPath: photo.objectPath,
      slug,
      photoId: photo.id,
      index: i,
    });
    publicPhotos.push({
      photoId: photo.id,
      fileName: published.fileName,
      storageKey: published.storageKey,
      category: photo.category || photo.aiCategory || "Vehicle photo",
    });
  }

  const now = new Date();
  let savedPage: typeof sharePagesTable.$inferSelect;

  if (existingPage) {
    const [updated] = await db
      .update(sharePagesTable)
      .set({
        status: "published",
        selectedPhotoIds: orderedSelected.map((p) => p.id),
        publicPhotos,
        consentConfirmedAt: now,
        updatedAt: now,
      })
      .where(eq(sharePagesTable.id, existingPage.id))
      .returning();
    savedPage = updated;
  } else {
    const [created] = await db
      .insert(sharePagesTable)
      .values({
        slug,
        listingId: auth.listing.id,
        submissionId: auth.listing.submissionId,
        userId: req.actorId!,
        status: "published",
        selectedPhotoIds: orderedSelected.map((p) => p.id),
        publicPhotos,
        consentConfirmedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    savedPage = created;
  }

  const [submission] = await db
    .select({ vehicleId: vehicleSubmissionsTable.vehicleId })
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, auth.listing.submissionId))
    .limit(1);
  const [vehicle] = submission
    ? await db
        .select({ countryCode: vehiclesTable.countryCode })
        .from(vehiclesTable)
        .where(eq(vehiclesTable.id, submission.vehicleId))
        .limit(1)
    : [null];

  await db.insert(analyticsEventsTable).values({
    eventName: "share_page_created",
    userId: req.actorId!,
    submissionId: auth.listing.submissionId,
    countryCode: vehicle?.countryCode || "US",
    metadata: {
      sharePageId: savedPage.id,
      listingId: auth.listing.id,
      slug: savedPage.slug,
      photoCount: publicPhotos.length,
    },
  });

  res.status(201).json({
    sharePage: savedPage,
    path: `/car/${savedPage.slug}`,
  });
});

// 2. PATCH /api/share-pages/:id/unpublish — Owner unpublishes share page
router.patch("/share-pages/:id/unpublish", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid share page ID" });
    return;
  }

  const [existing] = await db
    .select()
    .from(sharePagesTable)
    .where(eq(sharePagesTable.id, id))
    .limit(1);

  if (!existing) {
    res.status(404).json({ error: "Share page not found" });
    return;
  }
  if (existing.userId !== req.actorId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const [updated] = await db
    .update(sharePagesTable)
    .set({ status: "unpublished", updatedAt: new Date() })
    .where(eq(sharePagesTable.id, id))
    .returning();

  res.json({ sharePage: updated });
});

// 3. DELETE /api/share-pages/:id — Owner deletes share page & strips public copies
router.delete("/share-pages/:id", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid share page ID" });
    return;
  }

  const [existing] = await db
    .select()
    .from(sharePagesTable)
    .where(eq(sharePagesTable.id, id))
    .limit(1);

  if (!existing) {
    res.status(404).json({ error: "Share page not found" });
    return;
  }
  if (existing.userId !== req.actorId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  if (Array.isArray(existing.publicPhotos) && existing.publicPhotos.length > 0) {
    await deletePublicSharePhotos(existing.publicPhotos.map((p) => p.storageKey));
  }

  await db
    .update(sharePagesTable)
    .set({
      status: "deleted",
      publicPhotos: [],
      updatedAt: new Date(),
    })
    .where(eq(sharePagesTable.id, id));

  res.json({ ok: true });
});

// =========================================================================
// B. PUBLIC ENDPOINTS (NO authentication required)
// =========================================================================

// 4. GET /api/public/share-photos/:slug/:fileName — Stream EXIF-stripped JPEG
router.get("/public/share-photos/:slug/:fileName", async (req, res): Promise<void> => {
  const slug = String(req.params.slug || "");
  const fileName = String(req.params.fileName || "");

  const [sharePage] = await db
    .select()
    .from(sharePagesTable)
    .where(and(eq(sharePagesTable.slug, slug), eq(sharePagesTable.status, "published")))
    .limit(1);

  if (!sharePage) {
    res.status(404).json({ error: "Photo not found" });
    return;
  }

  const entry = (sharePage.publicPhotos ?? []).find((p) => p.fileName === fileName);
  if (!entry) {
    res.status(404).json({ error: "Photo not found" });
    return;
  }

  try {
    const media = await readPublicSharePhoto(entry.storageKey);
    if (!media) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (media.size !== undefined) {
      res.setHeader("Content-Length", String(media.size));
    }
    media.stream.pipe(res);
  } catch (err) {
    req.log.error({ err, slug, fileName }, "Failed to stream public share photo");
    res.status(500).json({ error: "Failed to load photo" });
  }
});

// 5. GET /api/public/car/:slug — Privacy-filtered public listing payload
router.get("/public/car/:slug", async (req, res): Promise<void> => {
  const slug = String(req.params.slug || "");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");

  const payload = await loadPublicSharePayload(slug);
  if (!payload) {
    res.status(404).json({ error: "Share page not found or no longer available." });
    return;
  }

  const isMetaOnly = req.query.metaOnly === "1";
  if (!isMetaOnly) {
    await db.insert(analyticsEventsTable).values({
      eventName: "share_page_view",
      submissionId: payload.submissionId,
      countryCode: payload.countryCode,
      metadata: {
        sharePageId: payload.sharePageId,
        slug: payload.slug,
      },
    });
  }

  res.json(payload);
});

// 6. POST /api/public/car/:slug/inquiries — Public buyer inquiry form
router.post("/public/car/:slug/inquiries", async (req: ActorRequest, res): Promise<void> => {
  const slug = String(req.params.slug || "");
  const { buyerName, buyerEmail, buyerPhone, message, offerAmount, website } = req.body ?? {};

  // Honeypot check: silently succeed without storing or emailing
  if (typeof website === "string" && website.trim().length > 0) {
    res.status(200).json({ ok: true, id: 0 });
    return;
  }

  // Per-IP rate limit: max 5 inquiries per 15 minutes
  const clientIp = getClientIp(req);
  if (!checkInquiryRateLimit(clientIp, Date.now())) {
    res.setHeader("Retry-After", "900");
    res.status(429).json({
      error: "Too many inquiries from this IP. Please try again later.",
    });
    return;
  }

  const [sharePage] = await db
    .select()
    .from(sharePagesTable)
    .where(and(eq(sharePagesTable.slug, slug), eq(sharePagesTable.status, "published")))
    .limit(1);

  if (!sharePage) {
    res.status(404).json({ error: "Share page not found or no longer available." });
    return;
  }

  const cleanName = typeof buyerName === "string" ? buyerName.trim() : "";
  const cleanMessage = typeof message === "string" ? message.trim() : "";
  const rawEmail = typeof buyerEmail === "string" ? buyerEmail.trim() : "";
  const cleanPhone = typeof buyerPhone === "string" ? buyerPhone.trim() : "";

  if (!cleanName || cleanName.length > 120) {
    res.status(400).json({ error: "Please enter your name (up to 120 characters)." });
    return;
  }
  if (!cleanMessage || cleanMessage.length > 2000) {
    res.status(400).json({ error: "Please enter a message (up to 2,000 characters)." });
    return;
  }
  if (!rawEmail && !cleanPhone) {
    res.status(400).json({ error: "Please provide either an email address or a phone number." });
    return;
  }
  let validEmail: string | null = null;
  if (rawEmail) {
    if (!isValidRealEmail(rawEmail)) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }
    validEmail = normalizeEmail(rawEmail);
  }
  if (cleanPhone && cleanPhone.length > 40) {
    res.status(400).json({ error: "Phone number is too long." });
    return;
  }

  let offerAmountCents: number | null = null;
  if (offerAmount !== undefined && offerAmount !== null && String(offerAmount).trim() !== "") {
    const parsedOffer = Number(String(offerAmount).replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(parsedOffer) || parsedOffer <= 0 || parsedOffer > 10_000_000) {
      res.status(400).json({ error: "Offer amount must be a valid positive number." });
      return;
    }
    offerAmountCents = Math.round(parsedOffer * 100);
  }

  const [[listing], [submission]] = await Promise.all([
    db
      .select({ title: generatedListingsTable.title })
      .from(generatedListingsTable)
      .where(eq(generatedListingsTable.id, sharePage.listingId))
      .limit(1),
    db
      .select({ vehicleId: vehicleSubmissionsTable.vehicleId })
      .from(vehicleSubmissionsTable)
      .where(eq(vehicleSubmissionsTable.id, sharePage.submissionId))
      .limit(1),
  ]);

  const [vehicle] = submission
    ? await db
        .select({ countryCode: vehiclesTable.countryCode, currency: vehiclesTable.currency })
        .from(vehiclesTable)
        .where(eq(vehiclesTable.id, submission.vehicleId))
        .limit(1)
    : [null];

  const currency = vehicle?.currency || "USD";

  const [created] = await db
    .insert(buyerInquiriesTable)
    .values({
      sharePageId: sharePage.id,
      submissionId: sharePage.submissionId,
      sellerUserId: sharePage.userId,
      buyerName: cleanName,
      buyerEmail: validEmail,
      buyerPhone: cleanPhone || null,
      message: cleanMessage,
      offerAmountCents,
      offerCurrency: currency,
      ipAddress: clientIp,
      status: "new",
    })
    .returning();

  await db.insert(analyticsEventsTable).values({
    eventName: "buyer_inquiry_submitted",
    submissionId: sharePage.submissionId,
    countryCode: vehicle?.countryCode || "US",
    metadata: {
      sharePageId: sharePage.id,
      inquiryId: created.id,
      hasOffer: Boolean(offerAmountCents),
    },
  });

  // Notify seller without ever exposing seller contact info to buyer
  const contactLines = [
    validEmail ? `Email: ${validEmail}` : null,
    cleanPhone ? `Phone: ${cleanPhone}` : null,
    offerAmountCents
      ? `Offer: ${currency} ${(offerAmountCents / 100).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const dashboardUrl = getDashboardUrl();
  await sendTransactionalNotification({
    userId: sharePage.userId,
    templateName: "buyer_inquiry",
    subject: `New Buyer Inquiry on "${listing?.title || "Your RydeSell Listing"}"`,
    bodyPreview: `${cleanName} sent an inquiry from your RydeSell share page.\n\n${contactLines}\n\nMessage:\n${cleanMessage}`,
    ctaLabel: "View Inquiry in Dashboard",
    ctaUrl: dashboardUrl,
  });

  res.status(201).json({ ok: true, inquiryId: created.id });
});

export default router;

import crypto from "node:crypto";
import { Router, type IRouter } from "express";
import { eq, desc, asc, and, gte, ne, sql } from "drizzle-orm";
import {
  db,
  usersTable,
  customerProfilesTable,
  vehiclesTable,
  vehicleSubmissionsTable,
  audioUploadsTable,
  imageUploadsTable,
  extractedVehicleFactsTable,
  aiProcessingJobsTable,
  countryProfilesTable,
  productEntitlementsTable,
  ordersTable,
  orderItemsTable,
  generatedReportsTable,
  generatedListingsTable,
  sharePagesTable,
  buyerInquiriesTable,
  pricingComparablesTable,
  revisionsTable,
  conciergeCasesTable,
  analyticsEventsTable,
} from "@workspace/db";
import { resolveActor, type ActorRequest } from "../lib/auth";
import {
  isValidRealEmail,
  normalizeEmail,
  validateAndNormalizeEmail,
} from "../lib/emailValidation";
import {
  formatVehicle,
  isAllowedLeadSource,
  mapCountry,
  notifyLeadsSheetWebhook,
} from "../lib/leadsWebhook";
import { ObjectStorageService, objectStorageClient } from "../lib/objectStorage";
import {
  transcribeAudioBuffer,
  extractVehicleAndPreview,
  type PhotoVisionInput,
} from "../lib/aiEngine";
import { sendTransactionalNotification } from "../lib/notifications";

const SUPPORTED_VISION_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const MAX_VISION_PHOTOS = 4;
const MAX_VISION_BYTES = 4 * 1024 * 1024;

async function loadVisionPhotos(
  photos: { objectPath: string; mimeType: string; category: string; fileName: string; isLead: boolean }[],
): Promise<PhotoVisionInput[]> {
  // Prioritize lead photo first, then remaining uploaded order
  const ordered = [...photos].sort((a, b) => Number(b.isLead) - Number(a.isLead));
  const results: PhotoVisionInput[] = [];

  for (const photo of ordered) {
    if (results.length >= MAX_VISION_PHOTOS) break;
    const normalizedMime = (photo.mimeType || "").toLowerCase().split(";")[0].trim();
    if (!SUPPORTED_VISION_MIME_TYPES.has(normalizedMime)) {
      continue;
    }
    try {
      const file = await storageService.getObjectEntityFile(photo.objectPath);
      const response = await storageService.downloadObject(file, 60);
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.length === 0 || buf.length > MAX_VISION_BYTES) continue;
      const mime = normalizedMime === "image/jpg" ? "image/jpeg" : normalizedMime;
      results.push({
        category: photo.category,
        fileName: photo.fileName,
        dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
      });
    } catch {
      // Skip unreadable photo without failing intake
    }
  }
  return results;
}

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_AUDIO_DURATION_SEC = 600; // 10 minutes
const AUDIO_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 rolling hour
const AUDIO_MAX_PER_EMAIL_PER_HOUR = 5;
const AUDIO_MAX_PER_IP_PER_HOUR = 10;

// In-memory rolling 1-hour sliding window for per-IP audio requests (per-email is durable in PostgreSQL)
const ipAudioHits = new Map<string, number[]>();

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

function checkAndPruneIpAudioLimit(ip: string, nowMs: number): { allowed: boolean; retryAfterSec: number } {
  const cutoff = nowMs - AUDIO_LIMIT_WINDOW_MS;
  const recent = (ipAudioHits.get(ip) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= AUDIO_MAX_PER_IP_PER_HOUR) {
    ipAudioHits.set(ip, recent);
    const oldest = recent[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + AUDIO_LIMIT_WINDOW_MS - nowMs) / 1000));
    return { allowed: false, retryAfterSec };
  }
  ipAudioHits.set(ip, recent);
  return { allowed: true, retryAfterSec: 0 };
}

function recordIpAudioHit(ip: string, nowMs: number): void {
  const cutoff = nowMs - AUDIO_LIMIT_WINDOW_MS;
  const recent = (ipAudioHits.get(ip) ?? []).filter((ts) => ts > cutoff);
  recent.push(nowMs);
  ipAudioHits.set(ip, recent);
}

function isAllowedAudioMimeType(mimeType: unknown): boolean {
  if (mimeType === undefined || mimeType === null || mimeType === "") return true;
  if (typeof mimeType !== "string") return false;
  const base = mimeType.toLowerCase().split(";")[0].trim();
  return (
    base.startsWith("audio/") ||
    base === "video/webm" ||
    base === "application/octet-stream"
  );
}

const router: IRouter = Router();
const storageService = new ObjectStorageService();

function parseBucketAndObject(fullPath: string): { bucketName: string; objectName: string } {
  const normalized = fullPath.startsWith("/") ? fullPath : `/${fullPath}`;
  const parts = normalized.split("/");
  return { bucketName: parts[1], objectName: parts.slice(2).join("/") };
}

function isStaffActor(req: ActorRequest): boolean {
  const roles = req.actorRoles ?? [];
  return (
    roles.includes("super_admin") ||
    roles.includes("fulfilment") ||
    roles.includes("support")
  );
}

async function loadSubmissionBundle(submissionId: number) {
  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, submissionId))
    .limit(1);

  if (!submission) return null;

  const [
    [vehicle],
    audioUploads,
    imageUploads,
    facts,
    entitlements,
    orders,
    reports,
    listings,
    comparables,
  ] = await Promise.all([
    db.select().from(vehiclesTable).where(eq(vehiclesTable.id, submission.vehicleId)).limit(1),
    db
      .select()
      .from(audioUploadsTable)
      .where(eq(audioUploadsTable.submissionId, submissionId))
      .orderBy(desc(audioUploadsTable.createdAt)),
    db
      .select()
      .from(imageUploadsTable)
      .where(eq(imageUploadsTable.submissionId, submissionId))
      .orderBy(asc(imageUploadsTable.sortOrder), asc(imageUploadsTable.createdAt)),
    db
      .select()
      .from(extractedVehicleFactsTable)
      .where(eq(extractedVehicleFactsTable.submissionId, submissionId))
      .orderBy(asc(extractedVehicleFactsTable.id)),
    db
      .select()
      .from(productEntitlementsTable)
      .where(eq(productEntitlementsTable.submissionId, submissionId)),
    db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.submissionId, submissionId))
      .orderBy(desc(ordersTable.createdAt)),
    db
      .select()
      .from(generatedReportsTable)
      .where(eq(generatedReportsTable.submissionId, submissionId))
      .orderBy(desc(generatedReportsTable.version)),
    db
      .select()
      .from(generatedListingsTable)
      .where(eq(generatedListingsTable.submissionId, submissionId))
      .orderBy(desc(generatedListingsTable.createdAt)),
    db
      .select()
      .from(pricingComparablesTable)
      .where(eq(pricingComparablesTable.submissionId, submissionId))
      .orderBy(desc(pricingComparablesTable.researchedAt)),
  ]);

  return {
    submission,
    vehicle: vehicle ?? null,
    audioUploads,
    imageUploads,
    facts,
    entitlements,
    orders,
    reports,
    listings,
    comparables,
  };
}

router.get("/me", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const actorId = req.actorId!;
  const [
    [user],
    [profile],
    submissions,
    vehicles,
    orders,
    reports,
    listings,
    revisions,
    conciergeCases,
    images,
    countryProfiles,
    sharePages,
    buyerInquiries,
  ] = await Promise.all([
    db.select().from(usersTable).where(eq(usersTable.id, actorId)).limit(1),
    db
      .select()
      .from(customerProfilesTable)
      .where(eq(customerProfilesTable.userId, actorId))
      .limit(1),
    db
      .select()
      .from(vehicleSubmissionsTable)
      .where(eq(vehicleSubmissionsTable.userId, actorId))
      .orderBy(desc(vehicleSubmissionsTable.updatedAt)),
    db
      .select()
      .from(vehiclesTable)
      .where(eq(vehiclesTable.userId, actorId))
      .orderBy(desc(vehiclesTable.updatedAt)),
    db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.userId, actorId))
      .orderBy(desc(ordersTable.createdAt)),
    db
      .select()
      .from(generatedReportsTable)
      .where(eq(generatedReportsTable.userId, actorId))
      .orderBy(desc(generatedReportsTable.createdAt)),
    db
      .select()
      .from(generatedListingsTable)
      .where(eq(generatedListingsTable.userId, actorId))
      .orderBy(desc(generatedListingsTable.createdAt)),
    db
      .select()
      .from(revisionsTable)
      .where(eq(revisionsTable.userId, actorId))
      .orderBy(desc(revisionsTable.createdAt)),
    db
      .select()
      .from(conciergeCasesTable)
      .where(eq(conciergeCasesTable.userId, actorId))
      .orderBy(desc(conciergeCasesTable.createdAt)),
    db
      .select()
      .from(imageUploadsTable)
      .where(eq(imageUploadsTable.userId, actorId))
      .orderBy(asc(imageUploadsTable.sortOrder), asc(imageUploadsTable.createdAt)),
    db
      .select()
      .from(countryProfilesTable)
      .where(eq(countryProfilesTable.enabled, true)),
    db
      .select()
      .from(sharePagesTable)
      .where(
        and(
          eq(sharePagesTable.userId, actorId),
          ne(sharePagesTable.status, "deleted"),
        ),
      )
      .orderBy(desc(sharePagesTable.createdAt)),
    db
      .select()
      .from(buyerInquiriesTable)
      .where(eq(buyerInquiriesTable.sellerUserId, actorId))
      .orderBy(desc(buyerInquiriesTable.createdAt)),
  ]);

  const orderItems =
    orders.length > 0
      ? await db.select().from(orderItemsTable)
      : [];
  const itemsByOrder = new Map<number, typeof orderItems>();
  for (const item of orderItems) {
    const arr = itemsByOrder.get(item.orderId) ?? [];
    arr.push(item);
    itemsByOrder.set(item.orderId, arr);
  }

  const validEmail = isValidRealEmail(user?.email) ? normalizeEmail(user?.email) : null;

  res.json({
    user: user ?? null,
    profile: profile ?? null,
    isAuthenticated: Boolean(req.isAuthenticatedUser),
    voiceUnlocked: Boolean(validEmail),
    capturedEmail: validEmail,
    roles: req.actorRoles ?? ["customer"],
    isStaff: isStaffActor(req),
    submissions,
    vehicles,
    orders: orders.map((o) => ({ ...o, items: itemsByOrder.get(o.id) ?? [] })),
    reports,
    listings,
    revisions,
    conciergeCases,
    images,
    countryProfiles,
    sharePages,
    buyerInquiries,
  });
});

router.get("/intake/email-status", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const actorId = req.actorId!;
  const [user] = await db
    .select({ email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.id, actorId))
    .limit(1);

  const validEmail = isValidRealEmail(user?.email) ? normalizeEmail(user?.email) : null;
  res.json({
    voiceUnlocked: Boolean(validEmail),
    email: validEmail,
  });
});

router.post("/intake/email", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const actorId = req.actorId!;
  const validation = validateAndNormalizeEmail(req.body?.email);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  await db
    .update(usersTable)
    .set({
      email: validation.email,
      updatedAt: new Date(),
    })
    .where(eq(usersTable.id, actorId));

  try {
    const [latestVehicle] = await db
      .select({
        countryCode: vehiclesTable.countryCode,
        year: vehiclesTable.year,
        make: vehiclesTable.make,
        model: vehiclesTable.model,
        trim: vehiclesTable.trim,
      })
      .from(vehiclesTable)
      .where(eq(vehiclesTable.userId, actorId))
      .orderBy(desc(vehiclesTable.updatedAt))
      .limit(1);

    const source = isAllowedLeadSource(req.body?.source)
      ? req.body.source
      : "Voice Email Wall";

    notifyLeadsSheetWebhook({
      capturedAt: new Date().toISOString(),
      email: validation.email,
      source,
      accountType: req.isAuthenticatedUser ? "Signed-in" : "Guest",
      country: mapCountry(latestVehicle?.countryCode || "US"),
      vehicle: formatVehicle(latestVehicle),
      stageReached: "Email Captured",
      productPurchased: "None",
      amountUsd: 0,
      notes: "",
    });
  } catch {
    // Non-blocking leads sync must never affect intake email capture
  }

  res.json({ ok: true, email: validation.email });
});

router.post("/submissions", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const actorId = req.actorId!;
  const countryCode = typeof req.body?.countryCode === "string" ? req.body.countryCode : "US";
  const language = typeof req.body?.language === "string" ? req.body.language : "English (US)";

  const [country] = await db
    .select()
    .from(countryProfilesTable)
    .where(eq(countryProfilesTable.code, countryCode))
    .limit(1);

  const [vehicle] = await db
    .insert(vehiclesTable)
    .values({
      userId: actorId,
      countryCode: country?.code ?? "US",
      currency: country?.currency ?? "USD",
      mileageUnit: country?.distanceUnit ?? "miles",
    })
    .returning();

  const [submission] = await db
    .insert(vehicleSubmissionsTable)
    .values({
      vehicleId: vehicle.id,
      userId: actorId,
      status: "draft",
      language,
    })
    .returning();

  await db.insert(analyticsEventsTable).values({
    eventName: "intake_started",
    userId: actorId,
    submissionId: submission.id,
    countryCode: vehicle.countryCode,
  });

  const bundle = await loadSubmissionBundle(submission.id);
  res.status(201).json(bundle);
});

router.get("/submissions/:id", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  if (Number.isNaN(id)) {
    res.status(400).json({ error: "Invalid submission ID" });
    return;
  }

  const bundle = await loadSubmissionBundle(id);
  if (!bundle) {
    res.status(404).json({ error: "Submission not found" });
    return;
  }

  if (bundle.submission.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Not authorized to view this submission" });
    return;
  }

  res.json(bundle);
});

router.patch("/submissions/:id/vehicle", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, id))
    .limit(1);

  if (!submission) {
    res.status(404).json({ error: "Submission not found" });
    return;
  }
  if (submission.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const body = req.body ?? {};
  const allowedVehicleFields: Record<string, unknown> = {};
  const keys = [
    "countryCode",
    "city",
    "currency",
    "make",
    "model",
    "year",
    "trim",
    "transmission",
    "fuelType",
    "mileage",
    "mileageUnit",
    "exteriorColor",
    "interiorColor",
    "ownerCount",
    "serviceHistory",
    "accidentHistory",
    "mechanicalCondition",
    "cosmeticCondition",
    "knownDefects",
    "registrationStatus",
    "askingPriceCents",
    "sellingTimeline",
    "additionalInfo",
  ];
  for (const key of keys) {
    if (body[key] !== undefined) {
      allowedVehicleFields[key] = body[key];
    }
  }

  if (Object.keys(allowedVehicleFields).length > 0) {
    await db
      .update(vehiclesTable)
      .set({ ...allowedVehicleFields, updatedAt: new Date() })
      .where(eq(vehiclesTable.id, submission.vehicleId));
  }

  const submissionPatch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof body.language === "string") submissionPatch.language = body.language;
  if (body.privacyConsent === true) submissionPatch.privacyConsentAt = new Date();

  await db
    .update(vehicleSubmissionsTable)
    .set(submissionPatch)
    .where(eq(vehicleSubmissionsTable.id, id));

  const bundle = await loadSubmissionBundle(id);
  res.json(bundle);
});

router.post("/submissions/:id/audio", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, id))
    .limit(1);

  if (!submission) {
    res.status(404).json({ error: "Submission not found" });
    return;
  }
  if (submission.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const actorId = req.actorId!;
  const { audioBase64, fileName, mimeType, durationSec, manualTranscript, email: bodyEmail } =
    req.body ?? {};

  // 1. Server-side email wall enforcement (applies to audio uploads AND manualTranscript)
  const [actorRow] = await db
    .select({ email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.id, actorId))
    .limit(1);

  let verifiedEmail = isValidRealEmail(actorRow?.email) ? normalizeEmail(actorRow?.email) : null;

  // Optional hardening: accept valid email in audio body and persist it to users.email
  if (!verifiedEmail && bodyEmail !== undefined && bodyEmail !== null && String(bodyEmail).trim() !== "") {
    const check = validateAndNormalizeEmail(bodyEmail);
    if (check.ok) {
      await db
        .update(usersTable)
        .set({ email: check.email, updatedAt: new Date() })
        .where(eq(usersTable.id, actorId));
      verifiedEmail = check.email;
    }
  }

  if (!verifiedEmail) {
    res.status(403).json({
      code: "EMAIL_REQUIRED",
      error: "Please enter a valid email address to use voice recording.",
    });
    return;
  }

  // 2. Abuse protection: durable per-email limit (5/hr in PostgreSQL) + per-IP limit (10/hr in-memory)
  const nowMs = Date.now();
  const oneHourAgo = new Date(nowMs - AUDIO_LIMIT_WINDOW_MS);

  const recentEmailUploads = await db
    .select({ createdAt: audioUploadsTable.createdAt })
    .from(audioUploadsTable)
    .innerJoin(usersTable, eq(audioUploadsTable.userId, usersTable.id))
    .where(
      and(
        sql`lower(${usersTable.email}) = ${verifiedEmail}`,
        gte(audioUploadsTable.createdAt, oneHourAgo),
      ),
    )
    .orderBy(asc(audioUploadsTable.createdAt));

  if (recentEmailUploads.length >= AUDIO_MAX_PER_EMAIL_PER_HOUR) {
    const oldestMs = recentEmailUploads[0]?.createdAt?.getTime() ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldestMs + AUDIO_LIMIT_WINDOW_MS - nowMs) / 1000));
    res.setHeader("Retry-After", String(retryAfterSec));
    res.status(429).json({
      code: "RATE_LIMITED",
      error: "You've reached the voice recording limit for now. Please try again in a little while.",
    });
    return;
  }

  const clientIp = getClientIp(req);
  const ipCheck = checkAndPruneIpAudioLimit(clientIp, nowMs);
  if (!ipCheck.allowed) {
    res.setHeader("Retry-After", String(ipCheck.retryAfterSec));
    res.status(429).json({
      code: "RATE_LIMITED",
      error: "You've reached the voice recording limit for now. Please try again in a little while.",
    });
    return;
  }

  // 3. Duration cap (max 600s) & MIME validation
  if (durationSec !== undefined && durationSec !== null) {
    if (
      typeof durationSec !== "number" ||
      !Number.isFinite(durationSec) ||
      durationSec < 0 ||
      durationSec > MAX_AUDIO_DURATION_SEC
    ) {
      res.status(400).json({
        error: "Voice recordings must be 10 minutes (600 seconds) or shorter.",
      });
      return;
    }
  }

  const retentionExpiresAt = new Date(nowMs + 30 * 24 * 60 * 60 * 1000); // 30-day retention

  let objectPath = "";
  let fileSizeBytes = 0;
  let transcriptText = typeof manualTranscript === "string" ? manualTranscript.trim() : "";

  if (audioBase64 && typeof audioBase64 === "string") {
    if (!isAllowedAudioMimeType(mimeType)) {
      res.status(400).json({
        error: "Unsupported file type. Please upload an audio recording.",
      });
      return;
    }

    const cleanBase64 = audioBase64.includes(",") ? audioBase64.split(",")[1] : audioBase64;
    const rawBuffer = Buffer.from(cleanBase64, "base64");
    fileSizeBytes = rawBuffer.length;
    if (fileSizeBytes > MAX_AUDIO_BYTES) {
      res.status(413).json({
        error: "Audio clip exceeds the 10 MB limit. Please record a shorter clip or upload a smaller file.",
      });
      return;
    }

    // Store raw audio privately in Replit App Storage
    const privateDir = storageService.getPrivateObjectDir();
    const ext = (mimeType || "audio/webm").includes("mp4") ? "m4a" : "webm";
    const objectId = `audio/s${id}-${crypto.randomUUID()}.${ext}`;
    const fullPath = `${privateDir.replace(/\/$/, "")}/${objectId}`;
    const { bucketName, objectName } = parseBucketAndObject(fullPath);

    await objectStorageClient
      .bucket(bucketName)
      .file(objectName)
      .save(rawBuffer, {
        contentType: mimeType || "audio/webm",
        resumable: false,
      });

    objectPath = `/objects/${objectId}`;

    // Transcribe via OpenAI gpt-4o-mini-transcribe
    if (!transcriptText && rawBuffer.length > 500) {
      try {
        transcriptText = await transcribeAudioBuffer(rawBuffer, id);
      } catch (err) {
        req.log.warn({ err, submissionId: id }, "Transcription returned error; saving audio record");
      }
    }
  } else if (transcriptText) {
    objectPath = `/objects/notes/s${id}-${crypto.randomUUID()}.txt`;
    fileSizeBytes = Buffer.byteLength(transcriptText, "utf8");
  } else {
    res.status(400).json({ error: "Provide an audio recording or voice note text." });
    return;
  }

  recordIpAudioHit(clientIp, nowMs);

  const [audioRow] = await db
    .insert(audioUploadsTable)
    .values({
      submissionId: id,
      userId: submission.userId,
      objectPath,
      fileName: typeof fileName === "string" ? fileName : "voice-note.webm",
      mimeType: typeof mimeType === "string" ? mimeType : "audio/webm",
      fileSizeBytes,
      durationSec: typeof durationSec === "number" ? durationSec : null,
      transcriptText: transcriptText || null,
      status: transcriptText ? "transcribed" : "uploaded",
      retentionExpiresAt,
    })
    .returning();

  await db.insert(analyticsEventsTable).values({
    eventName: "audio_upload_completed",
    userId: submission.userId,
    submissionId: id,
  });

  res.status(201).json({ audioUpload: audioRow });
});

router.post("/submissions/:id/photos", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, id))
    .limit(1);

  if (!submission) {
    res.status(404).json({ error: "Submission not found" });
    return;
  }
  if (submission.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const existingPhotos = await db
    .select()
    .from(imageUploadsTable)
    .where(eq(imageUploadsTable.submissionId, id));

  if (existingPhotos.length >= 20) {
    res.status(400).json({ error: "Maximum 20 photos allowed per vehicle submission." });
    return;
  }

  const { objectPath, fileName, mimeType, fileSizeBytes, category } = req.body ?? {};
  if (!objectPath || typeof objectPath !== "string" || !objectPath.startsWith("/objects/")) {
    res.status(400).json({ error: "Valid private objectPath is required." });
    return;
  }

  const [photo] = await db
    .insert(imageUploadsTable)
    .values({
      submissionId: id,
      userId: submission.userId,
      objectPath,
      fileName: typeof fileName === "string" ? fileName : "vehicle-photo.jpg",
      mimeType: typeof mimeType === "string" ? mimeType : "image/jpeg",
      fileSizeBytes: Number(fileSizeBytes ?? 0),
      category: typeof category === "string" ? category : "Additional photographs",
      sortOrder: existingPhotos.length,
      isLead: existingPhotos.length === 0,
      aiQualityNote: "Uploaded privately — ready for presentation sequencing",
    })
    .returning();

  await db.insert(analyticsEventsTable).values({
    eventName: "photo_upload_completed",
    userId: submission.userId,
    submissionId: id,
  });

  res.status(201).json({ photo });
});

router.patch("/submissions/:id/photos/:photoId", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const photoId = Number(Array.isArray(req.params.photoId) ? req.params.photoId[0] : req.params.photoId);

  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, id))
    .limit(1);

  if (!submission || (submission.userId !== req.actorId && !isStaffActor(req))) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const { category, isLead, sortOrder } = req.body ?? {};
  if (isLead === true) {
    await db
      .update(imageUploadsTable)
      .set({ isLead: false })
      .where(eq(imageUploadsTable.submissionId, id));
  }

  const patch: Record<string, unknown> = {};
  if (typeof category === "string") patch.category = category;
  if (typeof isLead === "boolean") patch.isLead = isLead;
  if (typeof sortOrder === "number") patch.sortOrder = sortOrder;

  const [updated] = await db
    .update(imageUploadsTable)
    .set(patch)
    .where(and(eq(imageUploadsTable.id, photoId), eq(imageUploadsTable.submissionId, id)))
    .returning();

  res.json({ photo: updated });
});

router.delete("/submissions/:id/photos/:photoId", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const photoId = Number(Array.isArray(req.params.photoId) ? req.params.photoId[0] : req.params.photoId);

  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, id))
    .limit(1);

  if (!submission || (submission.userId !== req.actorId && !isStaffActor(req))) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  await db
    .delete(imageUploadsTable)
    .where(and(eq(imageUploadsTable.id, photoId), eq(imageUploadsTable.submissionId, id)));

  res.sendStatus(204);
});

router.post("/submissions/:id/process", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const forceRefresh = Boolean(req.body?.force);

  const bundle = await loadSubmissionBundle(id);
  if (!bundle) {
    res.status(404).json({ error: "Submission not found" });
    return;
  }
  if (bundle.submission.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  // Cost control: return cached preview on refresh unless explicitly re-run
  if (bundle.submission.previewData && !forceRefresh) {
    res.json(bundle);
    return;
  }

  // Enforce configurable free preview limit (max 4 runs per submission)
  if (bundle.submission.freePreviewCount >= 4 && !isStaffActor(req)) {
    res.status(429).json({
      error: "Free preview generation limit reached for this vehicle. Edit facts directly or unlock your playbook.",
    });
    return;
  }

  const combinedTranscript = bundle.audioUploads
    .map((a) => a.transcriptText)
    .filter(Boolean)
    .join("\n\n");

  const [country] = await db
    .select()
    .from(countryProfilesTable)
    .where(eq(countryProfilesTable.code, bundle.vehicle?.countryCode || "US"))
    .limit(1);

  const jobKey = `extract_s${id}_v${bundle.submission.freePreviewCount + 1}_${Date.now()}`;
  const [job] = await db
    .insert(aiProcessingJobsTable)
    .values({
      submissionId: id,
      jobType: "intake_extract",
      idempotencyKey: jobKey,
      status: "running",
      attempts: 1,
      startedAt: new Date(),
    })
    .returning();

  await db
    .update(vehicleSubmissionsTable)
    .set({ status: "ai_processing", updatedAt: new Date() })
    .where(eq(vehicleSubmissionsTable.id, id));

  try {
    const photoImages = await loadVisionPhotos(bundle.imageUploads);
    const extracted = await extractVehicleAndPreview({
      submissionId: id,
      transcript: combinedTranscript,
      existingVehicle: (bundle.vehicle ?? {}) as Record<string, unknown>,
      photoCategories: bundle.imageUploads.map((p) => p.category),
      photoImages,
      countryName: country?.name ?? "United States",
      currency: country?.currency ?? "USD",
      currencySymbol: country?.currencySymbol ?? "$",
      distanceUnit: country?.distanceUnit ?? "miles",
    });

    if (Object.keys(extracted.vehiclePatch).length > 0 && bundle.vehicle) {
      await db
        .update(vehiclesTable)
        .set({ ...extracted.vehiclePatch, updatedAt: new Date() })
        .where(eq(vehiclesTable.id, bundle.vehicle.id));
    }

    // Replace unconfirmed facts with freshly extracted ones (preserve customer_confirmed facts)
    await db
      .delete(extractedVehicleFactsTable)
      .where(
        and(
          eq(extractedVehicleFactsTable.submissionId, id),
          eq(extractedVehicleFactsTable.trustState, "owner_reported"),
        ),
      );
    await db
      .delete(extractedVehicleFactsTable)
      .where(
        and(
          eq(extractedVehicleFactsTable.submissionId, id),
          eq(extractedVehicleFactsTable.trustState, "ai_observed"),
        ),
      );

    if (extracted.facts.length > 0) {
      await db.insert(extractedVehicleFactsTable).values(
        extracted.facts.map((f) => ({
          submissionId: id,
          fieldName: f.fieldName,
          fieldLabel: f.fieldLabel,
          extractedValue: f.extractedValue,
          confidence: f.confidence ?? 0.85,
          source: f.source || "Voice recording",
          trustState: f.trustState === "ai_observed" ? "ai_observed" : "owner_reported",
        })),
      );
    }

    await db
      .update(vehicleSubmissionsTable)
      .set({
        status: "preview_ready",
        previewData: {
          ...extracted.preview,
          generatedAt: new Date().toISOString(),
        },
        freePreviewCount: bundle.submission.freePreviewCount + 1,
        updatedAt: new Date(),
      })
      .where(eq(vehicleSubmissionsTable.id, id));

    await db
      .update(aiProcessingJobsTable)
      .set({
        status: "completed",
        modelUsed: process.env.RYDSELL_AI_MODEL || "gpt-6.1-sol",
        completedAt: new Date(),
      })
      .where(eq(aiProcessingJobsTable.id, job.id));

    await db.insert(analyticsEventsTable).values({
      eventName: "preview_generated",
      userId: bundle.submission.userId,
      submissionId: id,
      countryCode: bundle.vehicle?.countryCode ?? "US",
    });

    await sendTransactionalNotification({
      userId: bundle.submission.userId,
      templateName: "preview_ready",
      subject: "Your RydeSell Personalized Preview Is Ready",
      bodyPreview: extracted.preview.summary,
    });

    const refreshed = await loadSubmissionBundle(id);
    res.json(refreshed);
  } catch (err) {
    await db
      .update(aiProcessingJobsTable)
      .set({
        status: "failed",
        errorMessage: err instanceof Error ? err.message : "AI extraction error",
        completedAt: new Date(),
      })
      .where(eq(aiProcessingJobsTable.id, job.id));

    req.log.error({ err, submissionId: id }, "AI extraction failed");
    res.status(500).json({ error: "AI processing encountered an issue. Please retry." });
  }
});

router.patch("/submissions/:id/facts/:factId", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const factId = Number(Array.isArray(req.params.factId) ? req.params.factId[0] : req.params.factId);

  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, id))
    .limit(1);

  if (!submission || (submission.userId !== req.actorId && !isStaffActor(req))) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const { extractedValue, confirm } = req.body ?? {};
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof extractedValue === "string" && extractedValue.trim()) {
    patch.extractedValue = extractedValue.trim();
  }
  if (confirm === true || typeof extractedValue === "string") {
    patch.trustState = "customer_confirmed";
    patch.confirmedAt = new Date();
  }

  const [updated] = await db
    .update(extractedVehicleFactsTable)
    .set(patch)
    .where(
      and(
        eq(extractedVehicleFactsTable.id, factId),
        eq(extractedVehicleFactsTable.submissionId, id),
      ),
    )
    .returning();

  if (!updated) {
    res.status(404).json({ error: "Fact not found" });
    return;
  }

  res.json({ fact: updated });
});

router.post("/account/request-deletion", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const actorId = req.actorId!;
  await db
    .update(usersTable)
    .set({ deletionRequestedAt: new Date(), updatedAt: new Date() })
    .where(eq(usersTable.id, actorId));

  res.json({
    ok: true,
    message: "Your account and private file deletion request has been logged.",
  });
});

export default router;

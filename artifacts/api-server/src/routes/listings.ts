import { Router, type IRouter } from "express";
import { and, asc, eq, inArray } from "drizzle-orm";
import JSZip from "jszip";
import {
  db,
  generatedListingsTable,
  vehicleSubmissionsTable,
  vehiclesTable,
  extractedVehicleFactsTable,
  imageUploadsTable,
  countryProfilesTable,
  productEntitlementsTable,
  ordersTable,
  orderItemsTable,
  productsTable,
  type MarketplaceVariant,
} from "@workspace/db";
import { resolveActor, type ActorRequest } from "../lib/auth";
import { generateMarketplaceListingContent } from "../lib/aiEngine";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

const MAX_LISTING_REGENERATIONS = 3;
const PAID_ORDER_STATUSES = ["paid", "fulfilling", "delivered", "human_review"];

function sanitizeZipSegment(input: string, fallback: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || fallback;
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Verifies the caller owns the listing AND holds an active listing-generator entitlement
 * (either via product_entitlements, a paid order whose product includes listing-generator,
 * or the listing's own paid order).
 */
async function loadAuthorizedListing(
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

  if (!listing) {
    return { ok: false, status: 404, error: "Listing not found" };
  }

  if (listing.userId !== actorId) {
    return { ok: false, status: 403, error: "Forbidden" };
  }

  // 1. Check direct entitlement record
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

  if (directEnt) {
    return { ok: true, listing };
  }

  // 2. Check paid orders + includedSlugs for this submission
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

  const paidOrderIds = paidOrders.map((o) => o.id);
  const items = await db
    .select({ productSlug: orderItemsTable.productSlug })
    .from(orderItemsTable)
    .where(inArray(orderItemsTable.orderId, paidOrderIds));

  if (items.length > 0) {
    const slugs = items.map((i) => i.productSlug);
    const products = await db
      .select({ slug: productsTable.slug, includedSlugs: productsTable.includedSlugs })
      .from(productsTable)
      .where(inArray(productsTable.slug, slugs));

    const hasEnt = products.some(
      (p) =>
        p.slug === "listing-generator" ||
        (Array.isArray(p.includedSlugs) && p.includedSlugs.includes("listing-generator")),
    );
    if (hasEnt) {
      return { ok: true, listing };
    }
  }

  return {
    ok: false,
    status: 403,
    error: "An active Listing Generator entitlement is required.",
  };
}

/**
 * Orders uploaded photos according to listing.photoOrder categories (case-insensitive),
 * appending any unmatched photos at the end in their existing sortOrder.
 */
function orderPhotosByRecommendation<
  T extends { id: number; category: string; aiCategory: string | null },
>(photos: T[], photoOrder: string[]): T[] {
  if (!Array.isArray(photoOrder) || photoOrder.length === 0) {
    return [...photos];
  }

  const remaining = [...photos];
  const ordered: T[] = [];

  for (const target of photoOrder) {
    const normTarget = target.toLowerCase().trim();
    if (!normTarget) continue;

    // Exact match first, then substring match
    let idx = remaining.findIndex(
      (p) =>
        p.category.toLowerCase().trim() === normTarget ||
        (p.aiCategory ?? "").toLowerCase().trim() === normTarget,
    );
    if (idx === -1) {
      idx = remaining.findIndex(
        (p) =>
          p.category.toLowerCase().includes(normTarget) ||
          normTarget.includes(p.category.toLowerCase().trim()) ||
          (p.aiCategory ?? "").toLowerCase().includes(normTarget),
      );
    }
    if (idx >= 0) {
      const [picked] = remaining.splice(idx, 1);
      ordered.push(picked);
    }
  }

  return [...ordered, ...remaining];
}

// 1. PATCH /api/listings/:id — Save inline seller edits
router.patch("/listings/:id", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid listing ID" });
    return;
  }

  const auth = await loadAuthorizedListing(id, req.actorId!);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const body = req.body ?? {};
  const patch: Partial<typeof generatedListingsTable.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (body.title !== undefined) {
    if (typeof body.title !== "string" || !body.title.trim()) {
      res.status(400).json({ error: "title must be a non-empty string" });
      return;
    }
    patch.title = body.title.trim();
  }

  if (body.longDescription !== undefined) {
    if (typeof body.longDescription !== "string") {
      res.status(400).json({ error: "longDescription must be a string" });
      return;
    }
    patch.longDescription = body.longDescription;
  }

  if (body.shortDescription !== undefined) {
    if (typeof body.shortDescription !== "string") {
      res.status(400).json({ error: "shortDescription must be a string" });
      return;
    }
    patch.shortDescription = body.shortDescription;
  }

  if (body.featureBullets !== undefined) {
    if (!Array.isArray(body.featureBullets) || !body.featureBullets.every((b: unknown) => typeof b === "string")) {
      res.status(400).json({ error: "featureBullets must be an array of strings" });
      return;
    }
    patch.featureBullets = body.featureBullets.map((b: string) => b.trim()).filter(Boolean);
  }

  if (body.socialCaptions !== undefined) {
    if (!Array.isArray(body.socialCaptions) || !body.socialCaptions.every((c: unknown) => typeof c === "string")) {
      res.status(400).json({ error: "socialCaptions must be an array of strings" });
      return;
    }
    patch.socialCaptions = body.socialCaptions.map((c: string) => c.trim()).filter(Boolean);
  }

  if (body.buyerFaq !== undefined) {
    if (
      !Array.isArray(body.buyerFaq) ||
      !body.buyerFaq.every(
        (item: unknown) =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as { q?: unknown }).q === "string" &&
          typeof (item as { a?: unknown }).a === "string",
      )
    ) {
      res.status(400).json({ error: "buyerFaq must be an array of { q, a } objects" });
      return;
    }
    patch.buyerFaq = (body.buyerFaq as { q: string; a: string }[])
      .map((item) => ({ q: item.q.trim(), a: item.a.trim() }))
      .filter((item) => item.q || item.a);
  }

  if (body.marketplaceVariants !== undefined) {
    if (
      !Array.isArray(body.marketplaceVariants) ||
      !body.marketplaceVariants.every(
        (v: unknown) =>
          typeof v === "object" &&
          v !== null &&
          typeof (v as MarketplaceVariant).marketplace === "string" &&
          typeof (v as MarketplaceVariant).title === "string" &&
          typeof (v as MarketplaceVariant).description === "string",
      )
    ) {
      res.status(400).json({ error: "marketplaceVariants must be an array of valid variant objects" });
      return;
    }
    patch.marketplaceVariants = (body.marketplaceVariants as MarketplaceVariant[]).map((v) => ({
      marketplace: v.marketplace.trim(),
      title: v.title,
      description: v.description,
      tone: typeof v.tone === "string" ? v.tone : "",
      titleCharLimit: Number.isFinite(Number(v.titleCharLimit)) ? Number(v.titleCharLimit) : 90,
      descriptionCharLimit: Number.isFinite(Number(v.descriptionCharLimit))
        ? Number(v.descriptionCharLimit)
        : 2500,
    }));
  }

  const [updated] = await db
    .update(generatedListingsTable)
    .set(patch)
    .where(eq(generatedListingsTable.id, id))
    .returning();

  res.json({ listing: updated });
});

// 2. POST /api/listings/:id/regenerate — Regenerate listing (capped at 3 server-side)
router.post("/listings/:id/regenerate", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid listing ID" });
    return;
  }

  const auth = await loadAuthorizedListing(id, req.actorId!);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const existing = auth.listing;
  if ((existing.regenerationCount ?? 0) >= MAX_LISTING_REGENERATIONS) {
    res.status(429).json({
      error: "Regeneration limit reached (3 of 3 used for this listing).",
    });
    return;
  }

  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, existing.submissionId))
    .limit(1);

  if (!submission) {
    res.status(404).json({ error: "Vehicle submission not found" });
    return;
  }

  const [[vehicle], facts, photos] = await Promise.all([
    db.select().from(vehiclesTable).where(eq(vehiclesTable.id, submission.vehicleId)).limit(1),
    db
      .select()
      .from(extractedVehicleFactsTable)
      .where(eq(extractedVehicleFactsTable.submissionId, submission.id)),
    db
      .select()
      .from(imageUploadsTable)
      .where(eq(imageUploadsTable.submissionId, submission.id))
      .orderBy(asc(imageUploadsTable.sortOrder), asc(imageUploadsTable.createdAt)),
  ]);

  const [country] = await db
    .select()
    .from(countryProfilesTable)
    .where(eq(countryProfilesTable.code, vehicle?.countryCode || "US"))
    .limit(1);

  // STRICT FACT-GROUNDING: only owner_reported / customer_confirmed facts
  const verifiedFacts = facts
    .filter((f) => f.trustState === "owner_reported" || f.trustState === "customer_confirmed")
    .map((f) => ({
      fieldLabel: f.fieldLabel,
      extractedValue: f.extractedValue,
      trustState: f.trustState,
    }));

  try {
    const regenerated = await generateMarketplaceListingContent({
      submissionId: existing.submissionId,
      orderId: existing.orderId,
      vehicle: (vehicle ?? {}) as Record<string, unknown>,
      facts: verifiedFacts,
      photoCategories: photos.map((p) => p.category),
      countryName: country?.name ?? "United States",
      currency: country?.currency ?? "USD",
      currencySymbol: country?.currencySymbol ?? "$",
      distanceUnit: country?.distanceUnit ?? "miles",
      marketplaces: country?.marketplaces ?? [],
    });

    const [updated] = await db
      .update(generatedListingsTable)
      .set({
        title: regenerated.title,
        longDescription: regenerated.longDescription,
        shortDescription: regenerated.shortDescription,
        featureBullets: regenerated.featureBullets,
        socialCaptions: regenerated.socialCaptions,
        buyerFaq: regenerated.buyerFaq,
        photoOrder: regenerated.photoOrder,
        marketplaceVariants: regenerated.marketplaceVariants,
        regenerationCount: (existing.regenerationCount ?? 0) + 1,
        status: "ready",
        updatedAt: new Date(),
      })
      .where(eq(generatedListingsTable.id, existing.id))
      .returning();

    res.json({ listing: updated });
  } catch (err) {
    req.log.error({ err, listingId: existing.id }, "Listing regeneration failed");
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : "Listing regeneration failed quality checks. Please try again.",
    });
  }
});

// 3. GET /api/listings/:id/photos.zip — Download uploaded photos in recommended photoOrder
router.get("/listings/:id/photos.zip", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid listing ID" });
    return;
  }

  const auth = await loadAuthorizedListing(id, req.actorId!);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const photos = await db
    .select()
    .from(imageUploadsTable)
    .where(eq(imageUploadsTable.submissionId, auth.listing.submissionId))
    .orderBy(asc(imageUploadsTable.sortOrder), asc(imageUploadsTable.createdAt));

  if (photos.length === 0) {
    res.status(400).json({
      error: "No uploaded photos found for this vehicle. Add photos in your intake first.",
    });
    return;
  }

  const orderedPhotos = orderPhotosByRecommendation(photos, auth.listing.photoOrder ?? []);
  const zip = new JSZip();
  let addedCount = 0;

  for (let i = 0; i < orderedPhotos.length; i++) {
    const photo = orderedPhotos[i];
    try {
      const objectFile = await objectStorageService.getObjectEntityFile(photo.objectPath);
      const buffer = await streamToBuffer(objectFile.createReadStream());
      const indexPrefix = String(i + 1).padStart(2, "0");
      const safeCategory = sanitizeZipSegment(photo.category || photo.aiCategory || "photo", "photo");
      const safeFile = sanitizeZipSegment(photo.fileName || `image-${photo.id}.jpg`, `image-${photo.id}.jpg`);
      const entryName = `${indexPrefix}-${safeCategory}-${safeFile}`;
      zip.file(entryName, buffer);
      addedCount += 1;
    } catch (err) {
      if (err instanceof ObjectNotFoundError) {
        req.log.warn({ photoId: photo.id, objectPath: photo.objectPath }, "Photo missing in storage; skipping from ZIP");
        continue;
      }
      req.log.error({ err, photoId: photo.id }, "Failed to read photo for ZIP");
    }
  }

  if (addedCount === 0) {
    res.status(404).json({ error: "Could not retrieve uploaded photos from storage." });
    return;
  }

  const zipBuffer = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="rydesell-photos-order-${auth.listing.id}.zip"`,
  );
  res.setHeader("Content-Length", String(zipBuffer.length));
  res.send(zipBuffer);
});

export default router;

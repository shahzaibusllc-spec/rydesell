import { Router, type IRouter } from "express";
import { desc, eq, isNotNull } from "drizzle-orm";
import {
  db,
  usersTable,
  ordersTable,
  orderItemsTable,
  vehicleSubmissionsTable,
  vehiclesTable,
  generatedReportsTable,
  generatedListingsTable,
  sharePagesTable,
  buyerInquiriesTable,
  revisionsTable,
  conciergeCasesTable,
  productsTable,
  promoCodesTable,
  analyticsEventsTable,
  aiGenerationLogsTable,
  adminAuditLogsTable,
  extractedVehicleFactsTable,
  countryProfilesTable,
  pricingComparablesTable,
  type PlaybookReportData,
} from "@workspace/db";
import { resolveActor, requireStaff, type ActorRequest } from "../lib/auth";
import { renderAndStorePlaybookPdf } from "../lib/pdfGenerator";
import { validatePlaybookReport } from "../lib/aiEngine";
import { refundOrderPayment, fulfillOrderDeliverables } from "../lib/payments";
import { getEmailMode } from "../lib/notifications";
import { isValidRealEmail } from "../lib/emailValidation";
import { deletePublicSharePhotos } from "../lib/sharePhotos";

const router: IRouter = Router();

router.use("/admin", resolveActor, requireStaff);

async function audit(
  staffUserId: string,
  action: string,
  targetType: string,
  targetId: string,
  details: Record<string, unknown> = {},
) {
  await db.insert(adminAuditLogsTable).values({
    staffUserId,
    action,
    targetType,
    targetId,
    details,
  });
}

router.get("/admin/overview", async (_req, res): Promise<void> => {
  const [
    orders,
    orderItems,
    submissions,
    vehicles,
    reports,
    revisions,
    conciergeCases,
    products,
    promoCodes,
    analyticsEvents,
    aiLogs,
    auditLogs,
    leadUsers,
    allSharePages,
    allListings,
    allInquiries,
    allUsers,
  ] = await Promise.all([
    db.select().from(ordersTable).orderBy(desc(ordersTable.createdAt)).limit(100),
    db.select().from(orderItemsTable),
    db.select().from(vehicleSubmissionsTable).orderBy(desc(vehicleSubmissionsTable.createdAt)).limit(100),
    db.select().from(vehiclesTable),
    db.select().from(generatedReportsTable).orderBy(desc(generatedReportsTable.createdAt)).limit(100),
    db.select().from(revisionsTable).orderBy(desc(revisionsTable.createdAt)).limit(50),
    db.select().from(conciergeCasesTable).orderBy(desc(conciergeCasesTable.createdAt)).limit(50),
    db.select().from(productsTable),
    db.select().from(promoCodesTable).orderBy(desc(promoCodesTable.createdAt)),
    db.select().from(analyticsEventsTable).orderBy(desc(analyticsEventsTable.createdAt)).limit(500),
    db.select().from(aiGenerationLogsTable).orderBy(desc(aiGenerationLogsTable.createdAt)).limit(200),
    db.select().from(adminAuditLogsTable).orderBy(desc(adminAuditLogsTable.createdAt)).limit(50),
    db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        isGuest: usersTable.isGuest,
        createdAt: usersTable.createdAt,
        updatedAt: usersTable.updatedAt,
      })
      .from(usersTable)
      .where(isNotNull(usersTable.email))
      .orderBy(desc(usersTable.updatedAt))
      .limit(50),
    db.select().from(sharePagesTable).orderBy(desc(sharePagesTable.createdAt)).limit(100),
    db.select().from(generatedListingsTable),
    db.select({ id: buyerInquiriesTable.id, sharePageId: buyerInquiriesTable.sharePageId }).from(buyerInquiriesTable),
    db.select({ id: usersTable.id, email: usersTable.email }).from(usersTable),
  ]);

  const recentLeads = leadUsers
    .filter((u) => isValidRealEmail(u.email))
    .map((u) => ({
      id: u.id,
      email: u.email!,
      isGuest: u.isGuest,
      createdAt: u.createdAt,
    }));

  const paidOrders = orders.filter((o) =>
    ["paid", "fulfilling", "delivered", "human_review", "fulfillment_failed"].includes(o.status),
  );
  const livePaidOrders = paidOrders.filter((o) => !o.isTestMode);
  const testPaidOrders = paidOrders.filter((o) => o.isTestMode);

  const totalLiveRevenueCents = livePaidOrders.reduce((s, o) => s + o.totalCents, 0);
  const totalTestRevenueCents = testPaidOrders.reduce((s, o) => s + o.totalCents, 0);
  const totalAiCostCents = aiLogs.reduce((s, l) => s + l.estimatedCostUsdCents, 0);

  const eventCounts: Record<string, number> = {};
  for (const ev of analyticsEvents) {
    eventCounts[ev.eventName] = (eventCounts[ev.eventName] ?? 0) + 1;
  }

  const vehiclesById = new Map(vehicles.map((v) => [v.id, v]));
  const submissionsById = new Map(submissions.map((s) => [s.id, s]));
  const listingsById = new Map(allListings.map((l) => [l.id, l]));
  const usersById = new Map(allUsers.map((u) => [u.id, u]));
  const inquiryCountBySharePage = new Map<number, number>();
  for (const inq of allInquiries) {
    inquiryCountBySharePage.set(
      inq.sharePageId,
      (inquiryCountBySharePage.get(inq.sharePageId) ?? 0) + 1,
    );
  }
  const sharePagesOverview = allSharePages.map((sp) => {
    const listing = listingsById.get(sp.listingId);
    const sub = submissionsById.get(sp.submissionId);
    const veh = sub ? vehiclesById.get(sub.vehicleId) : undefined;
    const owner = usersById.get(sp.userId);
    const vehicleSummary =
      [veh?.year, veh?.make, veh?.model, veh?.trim].filter(Boolean).join(" ") || null;
    return {
      id: sp.id,
      slug: sp.slug,
      listingId: sp.listingId,
      submissionId: sp.submissionId,
      status: sp.status,
      listingTitle: listing?.title ?? `Listing #${sp.listingId}`,
      vehicleSummary,
      ownerEmail: owner?.email ?? null,
      photoCount: Array.isArray(sp.publicPhotos) ? sp.publicPhotos.length : 0,
      inquiryCount: inquiryCountBySharePage.get(sp.id) ?? 0,
      takedownReason: sp.takedownReason,
      takenDownBy: sp.takenDownBy,
      takenDownAt: sp.takenDownAt,
      createdAt: sp.createdAt,
    };
  });

  const itemsByOrder = new Map<number, typeof orderItems>();
  for (const item of orderItems) {
    const arr = itemsByOrder.get(item.orderId) ?? [];
    arr.push(item);
    itemsByOrder.set(item.orderId, arr);
  }

  res.json({
    emailMode: getEmailMode(),
    metrics: {
      livePaidOrders: livePaidOrders.length,
      testPaidOrders: testPaidOrders.length,
      totalLiveRevenueCents,
      totalTestRevenueCents,
      avgOrderValueCents:
        paidOrders.length > 0
          ? Math.round(paidOrders.reduce((s, o) => s + o.totalCents, 0) / paidOrders.length)
          : 0,
      totalAiCostUsdCents: Number(totalAiCostCents.toFixed(2)),
      avgAiCostPerOrderCents:
        paidOrders.length > 0 ? Number((totalAiCostCents / paidOrders.length).toFixed(2)) : 0,
      humanReviewQueueCount: orders.filter((o) => o.status === "human_review").length,
      openRevisionsCount: revisions.filter((r) => r.status === "open").length,
      eventCounts,
    },
    orders: orders.map((o) => ({
      ...o,
      vehicle: vehiclesById.get(o.vehicleId) ?? null,
      items: itemsByOrder.get(o.id) ?? [],
    })),
    submissions,
    reports,
    revisions,
    conciergeCases,
    products,
    promoCodes,
    auditLogs,
    recentLeads,
    sharePages: sharePagesOverview,
  });
});

router.patch("/admin/products/:id", async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const { name, priceCents, tagline, active } = req.body ?? {};
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof name === "string" && name.trim()) patch.name = name.trim();
  if (typeof priceCents === "number" && priceCents >= 0) patch.priceCents = Math.round(priceCents);
  if (typeof tagline === "string") patch.tagline = tagline;
  if (typeof active === "boolean") patch.active = active;

  const [updated] = await db
    .update(productsTable)
    .set(patch)
    .where(eq(productsTable.id, id))
    .returning();

  if (!updated) {
    res.status(404).json({ error: "Product not found" });
    return;
  }

  await audit(req.actorId!, "update_product", "product", String(id), patch);
  res.json({ product: updated });
});

router.post("/admin/promo-codes", async (req: ActorRequest, res): Promise<void> => {
  const { code, discountType, discountValue, maxRedemptions } = req.body ?? {};
  if (!code || typeof code !== "string" || typeof discountValue !== "number") {
    res.status(400).json({ error: "code and discountValue are required" });
    return;
  }

  const [created] = await db
    .insert(promoCodesTable)
    .values({
      code: code.trim().toUpperCase(),
      discountType: discountType === "fixed_cents" ? "fixed_cents" : "percent",
      discountValue: Math.round(discountValue),
      maxRedemptions: typeof maxRedemptions === "number" ? maxRedemptions : null,
      active: true,
    })
    .returning();

  await audit(req.actorId!, "create_promo_code", "promo_code", String(created.id), {
    code: created.code,
  });
  res.status(201).json({ promoCode: created });
});

router.patch("/admin/orders/:orderId/status", async (req: ActorRequest, res): Promise<void> => {
  const orderId = Number(Array.isArray(req.params.orderId) ? req.params.orderId[0] : req.params.orderId);
  const { status, fulfillmentNotes } = req.body ?? {};
  const allowed = [
    "pending_payment",
    "paid",
    "fulfilling",
    "fulfillment_failed",
    "delivered",
    "human_review",
    "refunded",
    "cancelled",
  ];
  if (status && !allowed.includes(status)) {
    res.status(400).json({ error: "Invalid order status" });
    return;
  }

  // Real Stripe refund path when transitioning to "refunded"
  if (status === "refunded") {
    try {
      const result = await refundOrderPayment({
        orderId,
        fulfillmentNotes: typeof fulfillmentNotes === "string" ? fulfillmentNotes : undefined,
      });
      await audit(req.actorId!, "refund_order", "order", String(orderId), {
        provider: result.provider,
        refundRef: result.refundRef,
      });
      res.json({ order: result.order, refundRef: result.refundRef, provider: result.provider });
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Refund failed";
      const code = /not found/i.test(message) ? 404 : /STRIPE_SECRET_KEY/i.test(message) ? 400 : 502;
      res.status(code).json({ error: message });
      return;
    }
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (status) patch.status = status;
  if (typeof fulfillmentNotes === "string") patch.fulfillmentNotes = fulfillmentNotes;

  const [updated] = await db
    .update(ordersTable)
    .set(patch)
    .where(eq(ordersTable.id, orderId))
    .returning();

  if (!updated) {
    res.status(404).json({ error: "Order not found" });
    return;
  }

  if (status === "delivered") {
    await db
      .update(vehicleSubmissionsTable)
      .set({ status: "report_ready", updatedAt: new Date() })
      .where(eq(vehicleSubmissionsTable.id, updated.submissionId));
  }

  await audit(req.actorId!, "update_order_status", "order", String(orderId), patch);
  res.json({ order: updated });
});

router.post("/admin/orders/:orderId/refund", async (req: ActorRequest, res): Promise<void> => {
  const orderId = Number(Array.isArray(req.params.orderId) ? req.params.orderId[0] : req.params.orderId);
  const { fulfillmentNotes } = req.body ?? {};
  try {
    const result = await refundOrderPayment({
      orderId,
      fulfillmentNotes: typeof fulfillmentNotes === "string" ? fulfillmentNotes : undefined,
    });
    await audit(req.actorId!, "refund_order", "order", String(orderId), {
      provider: result.provider,
      refundRef: result.refundRef,
    });
    res.json({ order: result.order, refundRef: result.refundRef, provider: result.provider });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Refund failed";
    const code = /not found/i.test(message) ? 404 : /STRIPE_SECRET_KEY/i.test(message) ? 400 : 502;
    res.status(code).json({ error: message });
  }
});

router.post("/admin/orders/:orderId/retry-fulfillment", async (req: ActorRequest, res): Promise<void> => {
  const orderId = Number(Array.isArray(req.params.orderId) ? req.params.orderId[0] : req.params.orderId);
  try {
    const result = await fulfillOrderDeliverables(orderId);
    await audit(req.actorId!, "retry_order_fulfillment", "order", String(orderId), {
      orderStatus: result.orderStatus,
      failureReason: result.failureReason ?? null,
    });
    res.json({
      ok: result.orderStatus !== "fulfillment_failed",
      orderId,
      ...result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Retry failed";
    res.status(/not found/i.test(message) ? 404 : 500).json({ error: message });
  }
});

router.patch("/admin/reports/:reportId", async (req: ActorRequest, res): Promise<void> => {
  const reportId = Number(Array.isArray(req.params.reportId) ? req.params.reportId[0] : req.params.reportId);
  const [existing] = await db
    .select()
    .from(generatedReportsTable)
    .where(eq(generatedReportsTable.id, reportId))
    .limit(1);

  if (!existing || !existing.reportData) {
    res.status(404).json({ error: "Report not found" });
    return;
  }

  const updatedData: PlaybookReportData = {
    ...existing.reportData,
    ...(req.body?.reportData ?? {}),
  };

  const qc = validatePlaybookReport(updatedData);
  const facts = await db
    .select()
    .from(extractedVehicleFactsTable)
    .where(eq(extractedVehicleFactsTable.submissionId, existing.submissionId));

  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, existing.submissionId))
    .limit(1);

  const [vehicle] = submission
    ? await db
        .select()
        .from(vehiclesTable)
        .where(eq(vehiclesTable.id, submission.vehicleId))
        .limit(1)
    : [null];

  const [country] = await db
    .select()
    .from(countryProfilesTable)
    .where(eq(countryProfilesTable.code, vehicle?.countryCode || "US"))
    .limit(1);

  const pdfObjectPath = await renderAndStorePlaybookPdf({
    report: updatedData,
    submissionId: existing.submissionId,
    orderId: existing.orderId,
    ownerFacts: facts.map((f) => ({
      fieldLabel: f.fieldLabel,
      extractedValue: f.extractedValue,
      trustState: f.trustState,
    })),
    countryName: country?.name ?? "United States",
  });

  const [updated] = await db
    .update(generatedReportsTable)
    .set({
      version: existing.version + 1,
      reportData: updatedData,
      pdfObjectPath,
      qcPassed: qc.passed,
      qcNotes: qc.notes,
      status: "ready",
      editedByStaffId: req.actorId!,
      generatedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(generatedReportsTable.id, reportId))
    .returning();

  await audit(req.actorId!, "edit_and_regenerate_pdf", "report", String(reportId), {
    newVersion: updated.version,
  });
  res.json({ report: updated });
});

router.patch("/admin/revisions/:revisionId", async (req: ActorRequest, res): Promise<void> => {
  const revisionId = Number(
    Array.isArray(req.params.revisionId) ? req.params.revisionId[0] : req.params.revisionId,
  );
  const { status, staffResponse } = req.body ?? {};
  const [updated] = await db
    .update(revisionsTable)
    .set({
      status: status || "completed",
      staffResponse: typeof staffResponse === "string" ? staffResponse : null,
      resolvedByStaffId: req.actorId!,
      resolvedAt: new Date(),
    })
    .where(eq(revisionsTable.id, revisionId))
    .returning();

  if (!updated) {
    res.status(404).json({ error: "Revision not found" });
    return;
  }

  await audit(req.actorId!, "resolve_revision", "revision", String(revisionId), {
    status: updated.status,
  });
  res.json({ revision: updated });
});

router.post("/admin/submissions/:id/comparables", async (req: ActorRequest, res): Promise<void> => {
  const submissionId = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const { sourceUrl, sourceName, askingPriceCents, currency, location, year, make, model, trim, mileage, conditionNote } =
    req.body ?? {};

  if (!sourceUrl || !sourceName || !askingPriceCents || !year || !make || !model) {
    res.status(400).json({ error: "Verified sourceUrl, sourceName, askingPriceCents, year, make, and model are required." });
    return;
  }

  const [created] = await db
    .insert(pricingComparablesTable)
    .values({
      submissionId,
      sourceUrl,
      sourceName,
      askingPriceCents: Number(askingPriceCents),
      currency: currency || "USD",
      location: location || "Local Market",
      year: Number(year),
      make,
      model,
      trim: trim || null,
      mileage: mileage ? Number(mileage) : null,
      conditionNote: conditionNote || null,
      isVerified: true,
    })
    .returning();

  await audit(req.actorId!, "add_pricing_comparable", "submission", String(submissionId), {
    comparableId: created.id,
  });
  res.status(201).json({ comparable: created });
});

router.post("/admin/share-pages/:id/takedown", async (req: ActorRequest, res): Promise<void> => {
  const id = Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid share page ID" });
    return;
  }
  if (!reason) {
    res.status(400).json({ error: "A takedown reason is required." });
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

  if (Array.isArray(existing.publicPhotos) && existing.publicPhotos.length > 0) {
    await deletePublicSharePhotos(existing.publicPhotos.map((p) => p.storageKey));
  }

  const now = new Date();
  const [updated] = await db
    .update(sharePagesTable)
    .set({
      status: "taken_down",
      takedownReason: reason,
      takenDownBy: req.actorId!,
      takenDownAt: now,
      publicPhotos: [],
      updatedAt: now,
    })
    .where(eq(sharePagesTable.id, id))
    .returning();

  await audit(req.actorId!, "share_page_takedown", "share_page", String(id), {
    slug: existing.slug,
    reason,
    listingId: existing.listingId,
    ownerUserId: existing.userId,
  });

  res.json({ sharePage: updated });
});

export default router;

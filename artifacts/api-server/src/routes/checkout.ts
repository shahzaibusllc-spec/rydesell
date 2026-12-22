import { Router, type IRouter } from "express";
import { eq, sql } from "drizzle-orm";
import {
  db,
  usersTable,
  productsTable,
  promoCodesTable,
  vehicleSubmissionsTable,
  productEntitlementsTable,
  ordersTable,
  orderItemsTable,
  paymentsTable,
  generatedReportsTable,
  revisionsTable,
  analyticsEventsTable,
} from "@workspace/db";
import { resolveActor, type ActorRequest } from "../lib/auth";
import { isValidRealEmail, normalizeEmail } from "../lib/emailValidation";
import { calculateUpgradeQuote } from "../lib/pricingEngine";
import {
  getStripeClient,
  isStripeConfigured,
  settleOrderPayment,
  fulfillOrderDeliverables,
  generateTestEventId,
} from "../lib/payments";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { sendTransactionalNotification } from "../lib/notifications";

const router: IRouter = Router();
const storageService = new ObjectStorageService();

function isStaffActor(req: ActorRequest): boolean {
  const roles = req.actorRoles ?? [];
  return (
    roles.includes("super_admin") ||
    roles.includes("fulfilment") ||
    roles.includes("support")
  );
}

function resolveAllowedCheckoutOrigin(req: ActorRequest): string {
  const replitHosts = (process.env.REPLIT_DOMAINS || "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);

  const allowlist = new Set<string>([
    ...replitHosts,
    "rydesell.cc",
    "www.rydesell.cc",
  ]);

  const rawForwarded = req.headers["x-forwarded-host"];
  const rawHost =
    (typeof rawForwarded === "string"
      ? rawForwarded.split(",")[0]
      : Array.isArray(rawForwarded)
        ? rawForwarded[0]
        : req.headers.host) || "";
  const candidateHost = rawHost.trim().toLowerCase();
  const hostnameOnly = candidateHost.split(":")[0];

  const isLocalDev =
    process.env.NODE_ENV !== "production" &&
    (hostnameOnly === "localhost" || hostnameOnly === "127.0.0.1");

  if (candidateHost && (allowlist.has(candidateHost) || allowlist.has(hostnameOnly) || isLocalDev)) {
    const rawProto = req.headers["x-forwarded-proto"];
    const proto =
      typeof rawProto === "string"
        ? rawProto.split(",")[0].trim()
        : isLocalDev
          ? "http"
          : "https";
    return `${proto === "http" ? "http" : "https"}://${candidateHost}`;
  }

  const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (appUrl) {
    return appUrl;
  }

  const firstReplitDomain = replitHosts[0];
  return firstReplitDomain ? `https://${firstReplitDomain}` : "http://localhost:80";
}

router.post("/checkout/create", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const actorId = req.actorId!;
  const { submissionId, productSlug, promoCode } = req.body ?? {};

  if (!submissionId || !productSlug) {
    res.status(400).json({ error: "submissionId and productSlug are required" });
    return;
  }

  const [submission] = await db
    .select()
    .from(vehicleSubmissionsTable)
    .where(eq(vehicleSubmissionsTable.id, Number(submissionId)))
    .limit(1);

  if (!submission) {
    res.status(404).json({ error: "Submission not found" });
    return;
  }
  if (submission.userId !== actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const [product] = await db
    .select()
    .from(productsTable)
    .where(eq(productsTable.slug, String(productSlug)))
    .limit(1);

  if (!product || !product.active) {
    res.status(404).json({ error: "Product not found" });
    return;
  }

  // Compute owned entitlements for purchase-aware upgrade credits
  const ents = await db
    .select({
      productSlug: productEntitlementsTable.productSlug,
      orderId: productEntitlementsTable.orderId,
    })
    .from(productEntitlementsTable)
    .where(eq(productEntitlementsTable.submissionId, submission.id));

  const ownedEntitlements: { productSlug: string; paidCents: number }[] = [];
  for (const ent of ents) {
    const [item] = await db
      .select({ finalPriceCents: orderItemsTable.finalPriceCents })
      .from(orderItemsTable)
      .where(eq(orderItemsTable.orderId, ent.orderId))
      .limit(1);
    ownedEntitlements.push({
      productSlug: ent.productSlug,
      paidCents: item?.finalPriceCents ?? 0,
    });
  }

  let promo = null;
  if (promoCode && typeof promoCode === "string" && promoCode.trim()) {
    const [found] = await db
      .select()
      .from(promoCodesTable)
      .where(eq(promoCodesTable.code, promoCode.trim().toUpperCase()))
      .limit(1);
    if (
      found &&
      found.active &&
      (!found.expiresAt || found.expiresAt > new Date()) &&
      (!found.maxRedemptions || found.currentRedemptions < found.maxRedemptions)
    ) {
      promo = found;
    } else {
      res.status(400).json({ error: "Promo code is invalid or expired." });
      return;
    }
  }

  const quote = calculateUpgradeQuote(
    {
      id: product.id,
      slug: product.slug,
      name: product.name,
      priceCents: product.priceCents,
      includedSlugs: product.includedSlugs,
      upgradeCreditEligible: product.upgradeCreditEligible,
    },
    ownedEntitlements,
    promo,
  );

  if (quote.alreadyOwned) {
    res.status(409).json({ error: "You already own this product for this vehicle." });
    return;
  }

  const stripe = getStripeClient();
  const useStripe = Boolean(stripe && quote.totalCents > 0);
  const provider: "stripe" | "dev_test" = useStripe ? "stripe" : "dev_test";

  const [order] = await db
    .insert(ordersTable)
    .values({
      userId: submission.userId,
      vehicleId: submission.vehicleId,
      submissionId: submission.id,
      status: "pending_payment",
      subtotalCents: quote.subtotalCents,
      creditAppliedCents: quote.creditAppliedCents,
      discountCents: quote.discountCents,
      totalCents: quote.totalCents,
      currency: product.currency,
      promoCodeId: promo?.id ?? null,
      paymentProvider: provider,
      isTestMode: !useStripe,
    })
    .returning();

  await db.insert(orderItemsTable).values({
    orderId: order.id,
    productId: product.id,
    productSlug: product.slug,
    productName: product.name,
    unitPriceCents: quote.subtotalCents,
    creditCents: quote.creditAppliedCents,
    finalPriceCents: quote.totalCents,
  });

  if (promo) {
    await db
      .update(promoCodesTable)
      .set({ currentRedemptions: sql`${promoCodesTable.currentRedemptions} + 1` })
      .where(eq(promoCodesTable.id, promo.id));
  }

  await db.insert(analyticsEventsTable).values({
    eventName: "checkout_started",
    userId: submission.userId,
    submissionId: submission.id,
    orderId: order.id,
    isTestMode: !useStripe,
    metadata: { productSlug: product.slug, totalCents: quote.totalCents },
  });

  if (useStripe && stripe) {
    const origin = resolveAllowedCheckoutOrigin(req);

    const [owner] = await db
      .select({ email: usersTable.email })
      .from(usersTable)
      .where(eq(usersTable.id, submission.userId))
      .limit(1);
    const customerEmail = isValidRealEmail(owner?.email)
      ? normalizeEmail(owner?.email) ?? undefined
      : undefined;

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      ...(customerEmail ? { customer_email: customerEmail } : {}),
      line_items: [
        {
          price_data: {
            currency: product.currency.toLowerCase(),
            product_data: {
              name: `RydeSell — ${product.name}`,
              description: product.tagline,
            },
            unit_amount: quote.totalCents,
          },
          quantity: 1,
        },
      ],
      metadata: {
        orderId: String(order.id),
        submissionId: String(submission.id),
        productSlug: product.slug,
      },
      success_url: `${origin}/dashboard?order=${order.id}&status=processing`,
      cancel_url: `${origin}/intake/${submission.id}?step=preview&cancelled=1`,
    });

    await db.insert(paymentsTable).values({
      orderId: order.id,
      provider: "stripe",
      providerSessionId: session.id,
      status: "pending",
      amountCents: quote.totalCents,
      currency: product.currency,
      isTestMode: false,
    });

    res.status(201).json({
      orderId: order.id,
      provider: "stripe",
      isTestMode: false,
      checkoutUrl: session.url,
      quote,
    });
    return;
  }

  // Clearly labeled Development / Test Checkout Mode when Stripe is not configured
  const sessionId = `dev_session_${order.id}_${Date.now()}`;
  await db.insert(paymentsTable).values({
    orderId: order.id,
    provider: "dev_test",
    providerSessionId: sessionId,
    status: "pending",
    amountCents: quote.totalCents,
    currency: product.currency,
    isTestMode: true,
  });

  res.status(201).json({
    orderId: order.id,
    provider: "dev_test",
    isTestMode: true,
    checkoutUrl: null,
    quote,
    notice:
      "Development/Test Checkout Mode: Stripe live keys are not yet connected. Confirming will simulate a verified webhook event and generate your real personalized PDF.",
  });
});

router.post("/checkout/dev-confirm/:orderId", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  if (isStripeConfigured()) {
    res.status(403).json({
      error: "Development test confirmation is disabled when live Stripe keys are configured.",
    });
    return;
  }

  const orderId = Number(Array.isArray(req.params.orderId) ? req.params.orderId[0] : req.params.orderId);
  const [order] = await db
    .select()
    .from(ordersTable)
    .where(eq(ordersTable.id, orderId))
    .limit(1);

  if (!order) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  if (order.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const eventId =
    typeof req.body?.idempotencyKey === "string" && req.body.idempotencyKey.trim()
      ? `evt_dev_${req.body.idempotencyKey.trim()}`
      : generateTestEventId(order.id);

  const result = await settleOrderPayment({
    orderId: order.id,
    provider: "dev_test",
    providerEventId: eventId,
    eventType: "dev_test.checkout.completed",
    providerPaymentIntentId: `pi_dev_${order.id}`,
    payload: { orderId: order.id, simulated: true },
  });

  res.json({
    ok: true,
    isTestMode: true,
    orderId: order.id,
    ...result,
  });
});

router.post("/webhooks/stripe", async (req, res): Promise<void> => {
  const stripe = getStripeClient();
  const sig = req.headers["stripe-signature"];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!stripe || !webhookSecret || typeof sig !== "string") {
    res.status(400).json({ error: "Stripe webhook configuration missing" });
    return;
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, sig, webhookSecret);
  } catch (err) {
    req.log.warn({ err }, "Invalid Stripe webhook signature");
    res.status(400).json({ error: "Webhook signature verification failed" });
    return;
  }

  let orderIdToFulfill: number | null = null;

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const orderId = Number(session.metadata?.orderId);
    if (!Number.isNaN(orderId) && orderId > 0) {
      const settlement = await settleOrderPayment({
        orderId,
        provider: "stripe",
        providerEventId: event.id,
        eventType: event.type,
        providerPaymentIntentId:
          typeof session.payment_intent === "string" ? session.payment_intent : null,
        payload: { sessionId: session.id, paymentStatus: session.payment_status },
        asyncFulfillment: true,
      });
      if (!settlement.alreadyProcessed) {
        orderIdToFulfill = orderId;
      }
    }
  }

  res.status(200).json({ received: true });

  if (orderIdToFulfill !== null) {
    const targetOrderId = orderIdToFulfill;
    void fulfillOrderDeliverables(targetOrderId).catch((err) =>
      req.log.error({ err, orderId: targetOrderId }, "Async order fulfillment failed"),
    );
  }
});

router.get("/reports/:reportId/download", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const reportId = Number(Array.isArray(req.params.reportId) ? req.params.reportId[0] : req.params.reportId);
  const [report] = await db
    .select()
    .from(generatedReportsTable)
    .where(eq(generatedReportsTable.id, reportId))
    .limit(1);

  if (!report || !report.pdfObjectPath) {
    res.status(404).json({ error: "Playbook PDF not found" });
    return;
  }
  if (report.status === "failed") {
    res.status(409).json({
      error: "Playbook generation failed. Please retry generation from your dashboard.",
    });
    return;
  }
  if (report.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Not authorized to download this playbook" });
    return;
  }

  try {
    const objectFile = await storageService.getObjectEntityFile(report.pdfObjectPath);
    const response = await storageService.downloadObject(objectFile, 120);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="RydeSell-Playbook-Order-${report.orderId}-v${report.version}.pdf"`,
    );
    if (response.body) {
      const { Readable } = await import("node:stream");
      Readable.fromWeb(response.body as unknown as import("node:stream/web").ReadableStream).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "PDF file missing in storage" });
      return;
    }
    req.log.error({ err, reportId }, "Failed to stream PDF download");
    res.status(500).json({ error: "Failed to download PDF" });
  }
});

router.post("/orders/:orderId/revisions", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const orderId = Number(Array.isArray(req.params.orderId) ? req.params.orderId[0] : req.params.orderId);
  const requestText = typeof req.body?.requestText === "string" ? req.body.requestText.trim() : "";

  if (!requestText || requestText.length < 5) {
    res.status(400).json({ error: "Please describe the revision you need." });
    return;
  }

  const [order] = await db
    .select()
    .from(ordersTable)
    .where(eq(ordersTable.id, orderId))
    .limit(1);

  if (!order) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  if (order.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const [revision] = await db
    .insert(revisionsTable)
    .values({
      orderId: order.id,
      userId: order.userId,
      requestText,
      status: "open",
    })
    .returning();

  await sendTransactionalNotification({
    userId: order.userId,
    templateName: "revision_received",
    subject: `Revision Request Received for Order #${order.id}`,
    bodyPreview: requestText,
  });

  res.status(201).json({ revision });
});

router.post("/orders/:orderId/retry-fulfillment", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const orderId = Number(Array.isArray(req.params.orderId) ? req.params.orderId[0] : req.params.orderId);
  const [order] = await db
    .select()
    .from(ordersTable)
    .where(eq(ordersTable.id, orderId))
    .limit(1);

  if (!order) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  if (order.userId !== req.actorId && !isStaffActor(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  if (order.status !== "fulfillment_failed" && order.status !== "paid" && order.status !== "fulfilling") {
    res.status(409).json({
      error: `Order #${order.id} is in status "${order.status}" and does not need retry.`,
    });
    return;
  }

  const result = await fulfillOrderDeliverables(order.id);
  res.json({
    ok: result.orderStatus !== "fulfillment_failed",
    orderId: order.id,
    ...result,
  });
});

export default router;

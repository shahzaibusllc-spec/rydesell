import crypto from "node:crypto";
import Stripe from "stripe";
import { eq, and, desc } from "drizzle-orm";
import {
  db,
  ordersTable,
  orderItemsTable,
  paymentsTable,
  paymentEventsTable,
  productEntitlementsTable,
  productsTable,
  vehicleSubmissionsTable,
  vehiclesTable,
  extractedVehicleFactsTable,
  imageUploadsTable,
  countryProfilesTable,
  generatedReportsTable,
  generatedListingsTable,
  conciergeCasesTable,
  analyticsEventsTable,
  usersTable,
} from "@workspace/db";
import {
  generatePlaybookReportContent,
  validatePlaybookReport,
  generateMarketplaceListingContent,
  DeliverableGenerationError,
} from "./aiEngine";
import { renderAndStorePlaybookPdf } from "./pdfGenerator";
import { sendTransactionalNotification, getDashboardUrl } from "./notifications";
import { isValidRealEmail } from "./emailValidation";
import {
  formatVehicle,
  mapCountry,
  mapProductPurchased,
  notifyLeadsSheetWebhook,
} from "./leadsWebhook";
import { logger } from "./logger";

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function getStripeClient(): Stripe | null {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

/**
 * Refunds an order. For real Stripe orders (paymentProvider === "stripe" && !isTestMode),
 * issues a real Stripe refund with an idempotency key and ONLY marks the order refunded
 * in the database after Stripe accepts it. dev_test orders stay DB-only refunds.
 */
export async function refundOrderPayment(params: {
  orderId: number;
  fulfillmentNotes?: string;
}): Promise<{
  order: typeof ordersTable.$inferSelect;
  refundRef: string | null;
  provider: string;
}> {
  const [order] = await db
    .select()
    .from(ordersTable)
    .where(eq(ordersTable.id, params.orderId))
    .limit(1);

  if (!order) {
    throw new Error(`Order #${params.orderId} not found`);
  }

  const [payment] = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.orderId, order.id))
    .orderBy(desc(paymentsTable.createdAt))
    .limit(1);

  if (order.status === "refunded") {
    return {
      order,
      refundRef: payment?.refundRef ?? null,
      provider: order.paymentProvider,
    };
  }

  const isRealStripeOrder = order.paymentProvider === "stripe" && !order.isTestMode;
  let refundRef: string | null = null;

  if (isRealStripeOrder) {
    const stripe = getStripeClient();
    if (!stripe) {
      throw new Error(
        "Cannot refund a live Stripe order because STRIPE_SECRET_KEY is not configured.",
      );
    }

    const paymentIntentId = payment?.providerPaymentIntentId;
    if (!paymentIntentId) {
      throw new Error(
        `Cannot refund Stripe order #${order.id}: no Stripe payment intent ID is recorded.`,
      );
    }

    try {
      const refund = await stripe.refunds.create(
        { payment_intent: paymentIntentId },
        { idempotencyKey: `rydsell_refund_order_${order.id}` },
      );
      refundRef = refund.id;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown Stripe refund error";
      logger.error({ err, orderId: order.id, paymentIntentId }, "Stripe refund failed");
      throw new Error(`Stripe refund failed: ${message}`);
    }
  } else {
    refundRef = `dev_refund_${order.id}`;
  }

  if (payment) {
    await db
      .update(paymentsTable)
      .set({
        status: "refunded",
        refundedAt: new Date(),
        refundRef,
      })
      .where(eq(paymentsTable.id, payment.id));
  }

  const noteParts = [
    params.fulfillmentNotes ?? order.fulfillmentNotes ?? "",
    refundRef ? `Refunded (${order.paymentProvider}): ${refundRef}` : "",
  ].filter(Boolean);

  const [updatedOrder] = await db
    .update(ordersTable)
    .set({
      status: "refunded",
      fulfillmentNotes: noteParts.join(" | ") || null,
      updatedAt: new Date(),
    })
    .where(eq(ordersTable.id, order.id))
    .returning();

  return {
    order: updatedOrder,
    refundRef,
    provider: order.paymentProvider,
  };
}

/**
 * Server-side idempotent order payment settlement.
 * Used identically by Stripe webhooks and clearly-labeled Development Test Checkout.
 */
export async function settleOrderPayment(params: {
  orderId: number;
  provider: "stripe" | "dev_test";
  providerEventId: string;
  eventType: string;
  providerPaymentIntentId?: string | null;
  payload: Record<string, unknown>;
  asyncFulfillment?: boolean;
}): Promise<{ alreadyProcessed: boolean; orderStatus: string; failureReason?: string }> {
  // 1. Idempotency check via unique providerEventId
  const existingEvent = await db
    .select()
    .from(paymentEventsTable)
    .where(eq(paymentEventsTable.providerEventId, params.providerEventId))
    .limit(1);

  if (existingEvent.length > 0) {
    const [ord] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, params.orderId))
      .limit(1);
    return { alreadyProcessed: true, orderStatus: ord?.status ?? "paid" };
  }

  const [order] = await db
    .select()
    .from(ordersTable)
    .where(eq(ordersTable.id, params.orderId))
    .limit(1);

  if (!order) {
    throw new Error(`Order #${params.orderId} not found`);
  }

  // 2. Idempotency check via order status so retries or concurrent webhooks never double-grant/fulfill
  if (
    order.status === "paid" ||
    order.status === "fulfilling" ||
    order.status === "delivered" ||
    order.status === "human_review"
  ) {
    return { alreadyProcessed: true, orderStatus: order.status };
  }

  const [payment] = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.orderId, order.id))
    .limit(1);

  // Record event first to guarantee idempotency across retries
  await db.insert(paymentEventsTable).values({
    paymentId: payment?.id ?? null,
    provider: params.provider,
    providerEventId: params.providerEventId,
    eventType: params.eventType,
    payload: params.payload,
  });

  if (payment) {
    await db
      .update(paymentsTable)
      .set({
        status: "succeeded",
        providerPaymentIntentId:
          params.providerPaymentIntentId ?? payment.providerPaymentIntentId,
        paidAt: new Date(),
      })
      .where(eq(paymentsTable.id, payment.id));
  }

  const items = await db
    .select()
    .from(orderItemsTable)
    .where(eq(orderItemsTable.orderId, order.id));

  const allProducts = await db.select().from(productsTable);
  const productBySlug = new Map(allProducts.map((p) => [p.slug, p]));

  const grantedSlugs = new Set<string>();
  let requiresHumanReview = false;

  for (const item of items) {
    const prod = productBySlug.get(item.productSlug);
    const slugsToGrant = prod?.includedSlugs?.length
      ? prod.includedSlugs
      : [item.productSlug];

    for (const slug of slugsToGrant) {
      grantedSlugs.add(slug);
      const targetProd = productBySlug.get(slug);
      if (targetProd) {
        await db
          .insert(productEntitlementsTable)
          .values({
            userId: order.userId,
            vehicleId: order.vehicleId,
            submissionId: order.submissionId,
            productId: targetProd.id,
            productSlug: targetProd.slug,
            orderId: order.id,
          })
          .onConflictDoNothing();
      }
    }

    if (
      item.productSlug === "complete-selling-kit" ||
      item.productSlug === "seller-concierge"
    ) {
      requiresHumanReview = true;
    }
  }

  await db
    .update(ordersTable)
    .set({
      status: "fulfilling",
      humanReviewRequired: requiresHumanReview,
      updatedAt: new Date(),
    })
    .where(eq(ordersTable.id, order.id));

  await db
    .update(vehicleSubmissionsTable)
    .set({ status: "payment_confirmed", updatedAt: new Date() })
    .where(eq(vehicleSubmissionsTable.id, order.submissionId));

  await db.insert(analyticsEventsTable).values({
    eventName:
      grantedSlugs.has("rydsell-playbook") &&
      items.some((i) => i.productSlug === "rydsell-playbook")
        ? "playbook_purchase"
        : "upsell_purchase",
    userId: order.userId,
    submissionId: order.submissionId,
    orderId: order.id,
    isTestMode: order.isTestMode,
    metadata: {
      totalCents: order.totalCents,
      creditAppliedCents: order.creditAppliedCents,
      slugs: Array.from(grantedSlugs),
    },
  });

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, order.userId))
    .limit(1);

  const productNames = items.map((i) => i.productName).join(", ") || "RydeSell Deliverable";
  const dashboardUrl = getDashboardUrl();
  await sendTransactionalNotification({
    userId: order.userId,
    recipientEmail: user?.email,
    templateName: "payment_receipt",
    subject: `RydeSell Order #${order.id} Confirmed — ${productNames}`,
    bodyPreview: `Thank you for your RydeSell order!\n\nOrder #${order.id}\nProduct: ${productNames}\nAmount Paid: $${(order.totalCents / 100).toFixed(2)} USD\n\nWe are generating your personalized deliverables now. View your order anytime in your dashboard: ${dashboardUrl}`,
    ctaLabel: "View Order in Dashboard",
    ctaUrl: dashboardUrl,
    isTestMode: order.isTestMode,
    orderId: order.id,
  });

  try {
    if (isValidRealEmail(user?.email)) {
      const [orderVehicle] = await db
        .select({
          countryCode: vehiclesTable.countryCode,
          year: vehiclesTable.year,
          make: vehiclesTable.make,
          model: vehiclesTable.model,
          trim: vehiclesTable.trim,
        })
        .from(vehiclesTable)
        .where(eq(vehiclesTable.id, order.vehicleId))
        .limit(1);

      notifyLeadsSheetWebhook({
        capturedAt: new Date().toISOString(),
        email: user!.email!,
        source: "Checkout",
        accountType: user?.isGuest ? "Guest" : "Signed-in",
        country: mapCountry(orderVehicle?.countryCode || "US"),
        vehicle: formatVehicle(orderVehicle),
        stageReached: "Paid",
        productPurchased: mapProductPurchased(items),
        amountUsd: order.totalCents / 100,
        notes: `Order #${order.id}${order.isTestMode ? " (test mode)" : ""}`,
      });
    }
  } catch {
    // Non-blocking leads sync must never affect payment settlement or fulfillment
  }

  if (params.asyncFulfillment) {
    return {
      alreadyProcessed: false,
      orderStatus: "fulfilling",
    };
  }

  const fulfillment = await fulfillOrderDeliverables(order.id);
  return {
    alreadyProcessed: false,
    orderStatus: fulfillment.orderStatus,
    failureReason: fulfillment.failureReason,
  };
}

/**
 * Generates all entitled deliverables for a paid order (initial settlement or retry).
 * Never delivers a generic fallback PDF/listing: if AI output fails validation, marks
 * the deliverable and order as failed so the customer or admin can retry cleanly.
 */
export async function fulfillOrderDeliverables(orderId: number): Promise<{
  orderStatus: string;
  failureReason?: string;
}> {
  const [order] = await db
    .select()
    .from(ordersTable)
    .where(eq(ordersTable.id, orderId))
    .limit(1);

  if (!order) {
    throw new Error(`Order #${orderId} not found`);
  }

  await db
    .update(ordersTable)
    .set({ status: "fulfilling", updatedAt: new Date() })
    .where(eq(ordersTable.id, order.id));

  await db
    .update(vehicleSubmissionsTable)
    .set({ status: "report_generating", updatedAt: new Date() })
    .where(eq(vehicleSubmissionsTable.id, order.submissionId));

  const items = await db
    .select()
    .from(orderItemsTable)
    .where(eq(orderItemsTable.orderId, order.id));

  const allProducts = await db.select().from(productsTable);
  const productBySlug = new Map(allProducts.map((p) => [p.slug, p]));

  const grantedSlugs = new Set<string>();
  let requiresHumanReview = order.humanReviewRequired;
  for (const item of items) {
    const prod = productBySlug.get(item.productSlug);
    const slugs = prod?.includedSlugs?.length ? prod.includedSlugs : [item.productSlug];
    for (const s of slugs) grantedSlugs.add(s);
    if (
      item.productSlug === "complete-selling-kit" ||
      item.productSlug === "seller-concierge"
    ) {
      requiresHumanReview = true;
    }
  }

  const [vehicle] = await db
    .select()
    .from(vehiclesTable)
    .where(eq(vehiclesTable.id, order.vehicleId))
    .limit(1);

  const facts = await db
    .select()
    .from(extractedVehicleFactsTable)
    .where(eq(extractedVehicleFactsTable.submissionId, order.submissionId));

  const photos = await db
    .select()
    .from(imageUploadsTable)
    .where(eq(imageUploadsTable.submissionId, order.submissionId));

  const [country] = await db
    .select()
    .from(countryProfilesTable)
    .where(eq(countryProfilesTable.code, vehicle?.countryCode || "US"))
    .limit(1);

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, order.userId))
    .limit(1);

  const failures: string[] = [];

  // 1. Fulfil Playbook PDF if entitled and not yet ready
  if (grantedSlugs.has("rydsell-playbook")) {
    const existingReadyReport = await db
      .select()
      .from(generatedReportsTable)
      .where(
        and(
          eq(generatedReportsTable.submissionId, order.submissionId),
          eq(generatedReportsTable.status, "ready"),
        ),
      )
      .limit(1);

    if (existingReadyReport.length === 0) {
      try {
        await fulfillPlaybookPdf({
          submissionId: order.submissionId,
          orderId: order.id,
          userId: order.userId,
          vehicle: (vehicle ?? {}) as Record<string, unknown>,
          facts,
          photoCategories: photos.map((p) => p.category),
          countryName: country?.name ?? "United States",
          currency: country?.currency ?? "USD",
          currencySymbol: country?.currencySymbol ?? "$",
          distanceUnit: country?.distanceUnit ?? "miles",
          disclaimerText:
            country?.disclaimerText ??
            "RydeSell provides private-sale preparation and educational guidance only.",
          marketplaces: country?.marketplaces ?? ["AutoTrader", "Facebook Marketplace"],
          recipientEmail: user?.email,
          isTestMode: order.isTestMode,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Playbook generation failed";
        const notes =
          err instanceof DeliverableGenerationError ? err.validationNotes : [reason];
        failures.push(`Playbook: ${reason}`);
        logger.error({ err, orderId: order.id }, "Playbook fulfillment failed; recording failed state");

        const existingFailed = await db
          .select()
          .from(generatedReportsTable)
          .where(
            and(
              eq(generatedReportsTable.orderId, order.id),
              eq(generatedReportsTable.status, "failed"),
            ),
          )
          .limit(1);

        if (existingFailed.length > 0) {
          await db
            .update(generatedReportsTable)
            .set({
              qcPassed: false,
              qcNotes: notes,
              pdfObjectPath: null,
              updatedAt: new Date(),
            })
            .where(eq(generatedReportsTable.id, existingFailed[0].id));
        } else {
          await db.insert(generatedReportsTable).values({
            submissionId: order.submissionId,
            orderId: order.id,
            userId: order.userId,
            version: 1,
            status: "failed",
            reportData: null,
            pdfObjectPath: null,
            qcPassed: false,
            qcNotes: notes,
          });
        }
      }
    }
  }

  // 2. Fulfil Listing Generator if entitled and not yet ready
  if (grantedSlugs.has("listing-generator")) {
    const existingReadyListing = await db
      .select()
      .from(generatedListingsTable)
      .where(
        and(
          eq(generatedListingsTable.submissionId, order.submissionId),
          eq(generatedListingsTable.status, "ready"),
        ),
      )
      .limit(1);

    if (existingReadyListing.length === 0) {
      try {
        const verifiedListingFacts = facts
          .filter(
            (f) => f.trustState === "owner_reported" || f.trustState === "customer_confirmed",
          )
          .map((f) => ({
            fieldLabel: f.fieldLabel,
            extractedValue: f.extractedValue,
            trustState: f.trustState,
          }));

        const listing = await generateMarketplaceListingContent({
          submissionId: order.submissionId,
          orderId: order.id,
          vehicle: (vehicle ?? {}) as Record<string, unknown>,
          facts: verifiedListingFacts,
          photoCategories: photos.map((p) => p.category),
          countryName: country?.name ?? "United States",
          currency: country?.currency ?? "USD",
          currencySymbol: country?.currencySymbol ?? "$",
          distanceUnit: country?.distanceUnit ?? "miles",
          marketplaces: country?.marketplaces ?? [],
        });

        // Remove any prior failed listing stub for this order before inserting ready listing
        await db
          .delete(generatedListingsTable)
          .where(
            and(
              eq(generatedListingsTable.orderId, order.id),
              eq(generatedListingsTable.status, "failed"),
            ),
          );

        await db.insert(generatedListingsTable).values({
          submissionId: order.submissionId,
          orderId: order.id,
          userId: order.userId,
          title: listing.title,
          longDescription: listing.longDescription,
          shortDescription: listing.shortDescription,
          featureBullets: listing.featureBullets,
          socialCaptions: listing.socialCaptions,
          buyerFaq: listing.buyerFaq,
          photoOrder: listing.photoOrder,
          marketplaceVariants: listing.marketplaceVariants,
          status: "ready",
        });

        const dashboardUrl = getDashboardUrl();
        await sendTransactionalNotification({
          userId: order.userId,
          recipientEmail: user?.email,
          templateName: "listing_ready",
          subject: "Your RydeSell Marketplace Listing Pack Is Ready",
          bodyPreview: `Your ready-to-paste marketplace listing copy for "${listing.title}" (Order #${order.id}) is now ready in your dashboard: ${dashboardUrl}`,
          ctaLabel: "View Your Listing Copy",
          ctaUrl: dashboardUrl,
          isTestMode: order.isTestMode,
          orderId: order.id,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Listing generation failed";
        failures.push(`Listing: ${reason}`);
        logger.error({ err, orderId: order.id }, "Listing fulfillment failed; recording failed state");

        const existingFailedListing = await db
          .select()
          .from(generatedListingsTable)
          .where(
            and(
              eq(generatedListingsTable.orderId, order.id),
              eq(generatedListingsTable.status, "failed"),
            ),
          )
          .limit(1);

        if (existingFailedListing.length === 0) {
          await db.insert(generatedListingsTable).values({
            submissionId: order.submissionId,
            orderId: order.id,
            userId: order.userId,
            title: "Listing generation failed",
            longDescription: reason,
            shortDescription: "Generation failed — please retry.",
            featureBullets: [],
            socialCaptions: [],
            buyerFaq: [],
            photoOrder: [],
            status: "failed",
          });
        }
      }
    }
  }

  // 3. Create Concierge Case if Seller Concierge purchased
  if (grantedSlugs.has("seller-concierge")) {
    const coachingEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    await db
      .insert(conciergeCasesTable)
      .values({
        orderId: order.id,
        userId: order.userId,
        status: "active",
        coachingEndsAt,
        consultationNotes: "14-day private-sale coaching window activated.",
      })
      .onConflictDoNothing();
  }

  if (failures.length > 0) {
    const failureReason = failures.join(" | ");
    await db
      .update(ordersTable)
      .set({
        status: "fulfillment_failed",
        fulfillmentNotes: failureReason,
        updatedAt: new Date(),
      })
      .where(eq(ordersTable.id, order.id));

    await db
      .update(vehicleSubmissionsTable)
      .set({ status: "report_failed", updatedAt: new Date() })
      .where(eq(vehicleSubmissionsTable.id, order.submissionId));

    const dashboardUrl = getDashboardUrl();
    await sendTransactionalNotification({
      userId: order.userId,
      recipientEmail: user?.email,
      templateName: "fulfillment_failed",
      subject: `Action Needed: Retry Your RydeSell Order #${order.id}`,
      bodyPreview: `We confirmed your payment for Order #${order.id}, but your personalized deliverable did not pass our quality check. No generic file was issued — please click Retry Generation in your RydeSell dashboard: ${dashboardUrl}`,
      ctaLabel: "Retry Generation in Dashboard",
      ctaUrl: dashboardUrl,
      isTestMode: order.isTestMode,
      orderId: order.id,
    });

    return { orderStatus: "fulfillment_failed", failureReason };
  }

  const finalOrderStatus = requiresHumanReview ? "human_review" : "delivered";
  const finalSubmissionStatus = requiresHumanReview ? "human_review" : "report_ready";

  await db
    .update(ordersTable)
    .set({
      status: finalOrderStatus,
      fulfillmentNotes: null,
      updatedAt: new Date(),
    })
    .where(eq(ordersTable.id, order.id));

  await db
    .update(vehicleSubmissionsTable)
    .set({ status: finalSubmissionStatus, updatedAt: new Date() })
    .where(eq(vehicleSubmissionsTable.id, order.submissionId));

  return { orderStatus: finalOrderStatus };
}

export async function fulfillPlaybookPdf(params: {
  submissionId: number;
  orderId: number;
  userId: string;
  vehicle: Record<string, unknown>;
  facts: { fieldLabel: string; extractedValue: string; trustState: string }[];
  photoCategories: string[];
  countryName: string;
  currency: string;
  currencySymbol: string;
  distanceUnit: string;
  disclaimerText: string;
  marketplaces: string[];
  recipientEmail?: string | null;
  isTestMode?: boolean;
}): Promise<number> {
  const reportData = await generatePlaybookReportContent({
    submissionId: params.submissionId,
    orderId: params.orderId,
    vehicle: params.vehicle,
    facts: params.facts,
    photoCategories: params.photoCategories,
    countryName: params.countryName,
    currency: params.currency,
    currencySymbol: params.currencySymbol,
    distanceUnit: params.distanceUnit,
    disclaimerText: params.disclaimerText,
    marketplaces: params.marketplaces,
  });

  const qc = validatePlaybookReport(reportData);
  if (!qc.passed) {
    throw new DeliverableGenerationError(
      `Playbook report failed QC: ${qc.notes.join("; ")}`,
      qc.notes,
    );
  }

  const pdfObjectPath = await renderAndStorePlaybookPdf({
    report: reportData,
    submissionId: params.submissionId,
    orderId: params.orderId,
    ownerFacts: params.facts,
    countryName: params.countryName,
  });

  // Remove any previous failed report placeholder for this order
  await db
    .delete(generatedReportsTable)
    .where(
      and(
        eq(generatedReportsTable.orderId, params.orderId),
        eq(generatedReportsTable.status, "failed"),
      ),
    );

  const [created] = await db
    .insert(generatedReportsTable)
    .values({
      submissionId: params.submissionId,
      orderId: params.orderId,
      userId: params.userId,
      version: 1,
      status: "ready",
      reportData,
      pdfObjectPath,
      qcPassed: true,
      qcNotes: [],
      generatedAt: new Date(),
    })
    .returning();

  const dashboardUrl = getDashboardUrl();
  await sendTransactionalNotification({
    userId: params.userId,
    recipientEmail: params.recipientEmail,
    templateName: "pdf_ready",
    subject: `Your RydeSell Playbook PDF Is Ready — ${reportData.vehicleTitle}`,
    bodyPreview: `Your personalized private-sale Playbook PDF for ${reportData.vehicleTitle} (Order #${params.orderId}) has passed quality checks and is ready to download in your dashboard: ${dashboardUrl}`,
    ctaLabel: "Download Playbook in Dashboard",
    ctaUrl: dashboardUrl,
    isTestMode: params.isTestMode,
    orderId: params.orderId,
  });

  logger.info({ reportId: created.id, qcPassed: true }, "Fulfilled RydeSell Playbook PDF");
  return created.id;
}

export function generateTestEventId(orderId: number): string {
  return `evt_dev_test_${orderId}_${crypto.randomBytes(6).toString("hex")}`;
}

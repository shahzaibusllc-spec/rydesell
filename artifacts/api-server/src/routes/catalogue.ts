import { Router, type IRouter } from "express";
import { asc, eq } from "drizzle-orm";
import {
  db,
  productsTable,
  countryProfilesTable,
  promoCodesTable,
  productEntitlementsTable,
  orderItemsTable,
  analyticsEventsTable,
} from "@workspace/db";
import { resolveActor, type ActorRequest } from "../lib/auth";
import { calculateUpgradeQuote } from "../lib/pricingEngine";
import { isStripeConfigured } from "../lib/payments";

const router: IRouter = Router();

router.get("/catalogue", async (_req, res): Promise<void> => {
  const [products, countries] = await Promise.all([
    db
      .select()
      .from(productsTable)
      .where(eq(productsTable.active, true))
      .orderBy(asc(productsTable.sortOrder)),
    db
      .select()
      .from(countryProfilesTable)
      .where(eq(countryProfilesTable.enabled, true))
      .orderBy(asc(countryProfilesTable.code)),
  ]);

  res.json({
    products,
    countries,
    paymentMode: isStripeConfigured() ? "stripe_live" : "dev_test",
  });
});

router.post("/catalogue/quote", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const { submissionId, productSlug, promoCode } = req.body ?? {};
  if (!productSlug || typeof productSlug !== "string") {
    res.status(400).json({ error: "productSlug is required" });
    return;
  }

  const [product] = await db
    .select()
    .from(productsTable)
    .where(eq(productsTable.slug, productSlug))
    .limit(1);

  if (!product || !product.active) {
    res.status(404).json({ error: "Product not found" });
    return;
  }

  const ownedEntitlements: { productSlug: string; paidCents: number }[] = [];
  if (submissionId) {
    const ents = await db
      .select({
        productSlug: productEntitlementsTable.productSlug,
        orderId: productEntitlementsTable.orderId,
      })
      .from(productEntitlementsTable)
      .where(eq(productEntitlementsTable.submissionId, Number(submissionId)));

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
  }

  let promo = null;
  if (promoCode && typeof promoCode === "string" && promoCode.trim()) {
    const [foundPromo] = await db
      .select()
      .from(promoCodesTable)
      .where(eq(promoCodesTable.code, promoCode.trim().toUpperCase()))
      .limit(1);

    if (
      foundPromo &&
      foundPromo.active &&
      (!foundPromo.expiresAt || foundPromo.expiresAt > new Date()) &&
      (!foundPromo.maxRedemptions ||
        foundPromo.currentRedemptions < foundPromo.maxRedemptions)
    ) {
      promo = foundPromo;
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

  res.json({ quote, promoApplied: promo ? promo.code : null });
});

router.post("/analytics/event", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const { eventName, submissionId, countryCode, metadata } = req.body ?? {};
  if (!eventName || typeof eventName !== "string") {
    res.status(400).json({ error: "eventName is required" });
    return;
  }

  await db.insert(analyticsEventsTable).values({
    eventName: eventName.slice(0, 64),
    userId: req.actorId ?? null,
    submissionId: submissionId ? Number(submissionId) : null,
    countryCode: typeof countryCode === "string" ? countryCode : "US",
    isTestMode: !isStripeConfigured(),
    metadata: typeof metadata === "object" && metadata ? metadata : {},
  });

  res.status(201).json({ ok: true });
});

export default router;

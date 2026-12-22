export interface ProductPricingItem {
  id: number;
  slug: string;
  name: string;
  priceCents: number;
  includedSlugs: string[];
  upgradeCreditEligible: boolean;
}

export interface OwnedEntitlement {
  productSlug: string;
  paidCents: number;
}

export interface PromoDiscount {
  id: number;
  code: string;
  discountType: string; // percent | fixed_cents
  discountValue: number;
}

export interface PricingQuote {
  productId: number;
  productSlug: string;
  productName: string;
  alreadyOwned: boolean;
  subtotalCents: number;
  creditAppliedCents: number;
  discountCents: number;
  totalCents: number;
  creditedSlugs: string[];
}

/**
 * Computes purchase-aware upgrade pricing so customers never pay twice for
 * deliverables they already purchased on the same vehicle submission.
 */
export function calculateUpgradeQuote(
  targetProduct: ProductPricingItem,
  ownedEntitlements: OwnedEntitlement[],
  promo?: PromoDiscount | null,
): PricingQuote {
  const ownedMap = new Map<string, number>();
  for (const item of ownedEntitlements) {
    const prev = ownedMap.get(item.productSlug) ?? 0;
    if (item.paidCents > prev) {
      ownedMap.set(item.productSlug, item.paidCents);
    }
  }

  const alreadyOwned = ownedMap.has(targetProduct.slug);
  if (alreadyOwned) {
    return {
      productId: targetProduct.id,
      productSlug: targetProduct.slug,
      productName: targetProduct.name,
      alreadyOwned: true,
      subtotalCents: targetProduct.priceCents,
      creditAppliedCents: targetProduct.priceCents,
      discountCents: 0,
      totalCents: 0,
      creditedSlugs: [targetProduct.slug],
    };
  }

  let creditAppliedCents = 0;
  const creditedSlugs: string[] = [];

  for (const includedSlug of targetProduct.includedSlugs) {
    if (includedSlug === targetProduct.slug) continue;
    const paid = ownedMap.get(includedSlug);
    if (paid && paid > 0) {
      creditAppliedCents += paid;
      creditedSlugs.push(includedSlug);
    }
  }

  // Cap credit so it never exceeds the target product price
  creditAppliedCents = Math.min(creditAppliedCents, targetProduct.priceCents);
  const afterCredit = Math.max(0, targetProduct.priceCents - creditAppliedCents);

  let discountCents = 0;
  if (promo && afterCredit > 0) {
    if (promo.discountType === "percent") {
      discountCents = Math.round((afterCredit * Math.min(100, Math.max(0, promo.discountValue))) / 100);
    } else if (promo.discountType === "fixed_cents") {
      discountCents = Math.min(afterCredit, Math.max(0, promo.discountValue));
    }
  }

  const totalCents = Math.max(0, afterCredit - discountCents);

  return {
    productId: targetProduct.id,
    productSlug: targetProduct.slug,
    productName: targetProduct.name,
    alreadyOwned: false,
    subtotalCents: targetProduct.priceCents,
    creditAppliedCents,
    discountCents,
    totalCents,
    creditedSlugs,
  };
}

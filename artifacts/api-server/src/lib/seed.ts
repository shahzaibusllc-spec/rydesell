import { eq } from "drizzle-orm";
import { db, productsTable, countryProfilesTable, promoCodesTable } from "@workspace/db";
import { logger } from "./logger";

const COMPLETE_SELLING_KIT_V1 = {
  tagline: "Playbook PDF + Listing Generator + human review",
  description:
    "Includes the RydeSell Playbook PDF, Listing Generator, human-reviewed listing & photo presentation advice, and one dedicated revision.",
  includedSlugs: ["rydsell-playbook", "listing-generator", "complete-selling-kit"],
  features: [
    "RydeSell Playbook PDF + Listing Generator",
    "Human-reviewed listing & photo presentation advice",
    "Personalized negotiation playbook",
    "Includes 1 dedicated revision",
  ],
};

const SELLER_CONCIERGE_V1 = {
  tagline: "Complete Selling Kit + 14-day private-sale coaching",
  description:
    "Everything in the Complete Selling Kit plus a personalized strategy consultation, 14-day buyer-response coaching, offer comparisons, and viewing/handover preparation.",
  includedSlugs: [
    "rydsell-playbook",
    "listing-generator",
    "complete-selling-kit",
    "seller-concierge",
  ],
  features: [
    "Everything in the Complete Selling Kit",
    "1-on-1 personalized consultation",
    "14-day buyer-response & offer coaching",
    "Viewing, negotiation & handover guidance",
  ],
};

const INITIAL_PRODUCTS = [
  {
    slug: "rydsell-playbook",
    name: "RydeSell Playbook",
    badge: "Start Here",
    tagline: "Personalized 12-section PDF selling strategy",
    description:
      "A bespoke, editorial PDF playbook tailored to your exact vehicle, mileage, service history, and selling timeline.",
    priceCents: 500,
    currency: "USD",
    includedSlugs: ["rydsell-playbook"],
    features: [
      "Owner-verified vehicle profile & summary",
      "Preparation, photography & viewing checklists",
      "Buyer screening & low-offer response scripts",
      "Negotiation plan & sale handover checklist",
    ],
    sortOrder: 1,
    active: true,
    upgradeCreditEligible: true,
  },
  {
    slug: "listing-generator",
    name: "Listing Generator",
    badge: "Popular Upgrade",
    tagline: "Ready-to-paste copy for every marketplace",
    description:
      "High-converting marketplace headlines, full and short descriptions, social captions, buyer FAQ, and optimal photo sequence.",
    priceCents: 1900,
    currency: "USD",
    includedSlugs: ["listing-generator"],
    features: [
      "Professional headline & full description",
      "Short marketplace & social media captions",
      "Feature highlights & buyer FAQ",
      "Optimal photo sequence for maximum clicks",
    ],
    sortOrder: 2,
    active: true,
    upgradeCreditEligible: true,
  },
  {
    slug: "pricing-intelligence",
    name: "Pricing Intelligence Report",
    badge: "Market Data",
    tagline: "Comparable asking-price breakdown & negotiation range",
    description:
      "Source-linked comparable vehicle analysis adjusting for mileage, year, trim, and condition — never fabricated.",
    priceCents: 2900,
    currency: "USD",
    includedSlugs: ["pricing-intelligence"],
    features: [
      "Verified source-linked comparable listings",
      "Mileage, trim & condition adjustments",
      "Suggested asking-price range & floor plan",
      "Honest coverage disclosure if data is limited",
    ],
    sortOrder: 3,
    active: false,
    upgradeCreditEligible: true,
  },
  {
    slug: "complete-selling-kit",
    name: "Complete Selling Kit",
    badge: "Best Value",
    tagline: COMPLETE_SELLING_KIT_V1.tagline,
    description: COMPLETE_SELLING_KIT_V1.description,
    priceCents: 7900,
    currency: "USD",
    includedSlugs: COMPLETE_SELLING_KIT_V1.includedSlugs,
    features: COMPLETE_SELLING_KIT_V1.features,
    sortOrder: 4,
    active: true,
    upgradeCreditEligible: true,
  },
  {
    slug: "seller-concierge",
    name: "Seller Concierge",
    badge: "White Glove",
    tagline: SELLER_CONCIERGE_V1.tagline,
    description: SELLER_CONCIERGE_V1.description,
    priceCents: 19900,
    currency: "USD",
    includedSlugs: SELLER_CONCIERGE_V1.includedSlugs,
    features: SELLER_CONCIERGE_V1.features,
    sortOrder: 5,
    active: true,
    upgradeCreditEligible: false,
  },
];

const INITIAL_COUNTRIES = [
  {
    code: "US",
    name: "United States",
    currency: "USD",
    currencySymbol: "$",
    distanceUnit: "miles",
    dateFormat: "MM/DD/YYYY",
    terminology: { trunk: "trunk", hood: "hood", tires: "tires", title: "title / pink slip" },
    marketplaces: ["AutoTrader", "Cars.com", "Facebook Marketplace", "Craigslist", "Bring a Trailer"],
    disclaimerText:
      "RydeSell provides educational private-sale preparation and seller-controlled content only. RydeSell is not a licensed dealer, broker, mechanic, or certified vehicle appraiser, and does not guarantee any sale or sale price. Always verify state DMV title transfer and bill-of-sale requirements in your jurisdiction.",
    enabled: true,
  },
  {
    code: "UK",
    name: "United Kingdom",
    currency: "GBP",
    currencySymbol: "£",
    distanceUnit: "miles",
    dateFormat: "DD/MM/YYYY",
    terminology: { trunk: "boot", hood: "bonnet", tires: "tyres", title: "V5C logbook" },
    marketplaces: ["Auto Trader UK", "PistonHeads", "Gumtree", "Motors.co.uk", "Facebook Marketplace"],
    disclaimerText:
      "RydeSell provides private-sale preparation and educational guidance only. RydeSell is not a motor dealer, vehicle inspector, or certified valuer, and guarantees no sale outcome. Always complete DVLA V5C keeper transfer procedures and verify cleared Faster Payments before releasing keys.",
    enabled: true,
  },
  {
    code: "CA",
    name: "Canada",
    currency: "CAD",
    currencySymbol: "CA$",
    distanceUnit: "km",
    dateFormat: "YYYY-MM-DD",
    terminology: { trunk: "trunk", hood: "hood", tires: "tires", title: "ownership / UVIP" },
    marketplaces: ["AutoTrader.ca", "Kijiji Autos", "Facebook Marketplace", "CarGurus.ca"],
    disclaimerText:
      "RydeSell provides seller-controlled preparation tools and educational guidance only. RydeSell is not a registered dealer, mechanical inspector, or certified appraiser. Verify provincial transfer rules (such as Ontario UVIP or safety certificates) with your local transport authority.",
    enabled: true,
  },
  {
    code: "AU",
    name: "Australia",
    currency: "AUD",
    currencySymbol: "A$",
    distanceUnit: "km",
    dateFormat: "DD/MM/YYYY",
    terminology: { trunk: "boot", hood: "bonnet", tires: "tyres", title: "registration / RWC" },
    marketplaces: ["Carsales.com.au", "Gumtree Cars", "Drive.com.au", "Facebook Marketplace"],
    disclaimerText:
      "RydeSell provides private-sale preparation and educational guidance only. RydeSell is not a licensed motor car trader, mechanic, or certified valuer. Confirm state roadworthy certificate (RWC / pink slip) and registration transfer rules in your state or territory.",
    enabled: true,
  },
];

export async function ensureSeedData(): Promise<void> {
  try {
    for (const product of INITIAL_PRODUCTS) {
      await db
        .insert(productsTable)
        .values(product)
        .onConflictDoNothing({ target: productsTable.slug });
    }

    // Idempotent v1 launch & RydeSell brand updates on existing DB rows (never overwrites priceCents)
    await db
      .update(productsTable)
      .set({ name: "RydeSell Playbook", updatedAt: new Date() })
      .where(eq(productsTable.slug, "rydsell-playbook"));

    await db
      .update(productsTable)
      .set({ active: false, updatedAt: new Date() })
      .where(eq(productsTable.slug, "pricing-intelligence"));

    await db
      .update(productsTable)
      .set({
        tagline: COMPLETE_SELLING_KIT_V1.tagline,
        description: COMPLETE_SELLING_KIT_V1.description,
        includedSlugs: COMPLETE_SELLING_KIT_V1.includedSlugs,
        features: COMPLETE_SELLING_KIT_V1.features,
        updatedAt: new Date(),
      })
      .where(eq(productsTable.slug, "complete-selling-kit"));

    await db
      .update(productsTable)
      .set({
        tagline: SELLER_CONCIERGE_V1.tagline,
        description: SELLER_CONCIERGE_V1.description,
        includedSlugs: SELLER_CONCIERGE_V1.includedSlugs,
        features: SELLER_CONCIERGE_V1.features,
        updatedAt: new Date(),
      })
      .where(eq(productsTable.slug, "seller-concierge"));

    for (const country of INITIAL_COUNTRIES) {
      await db
        .insert(countryProfilesTable)
        .values(country)
        .onConflictDoNothing({ target: countryProfilesTable.code });

      await db
        .update(countryProfilesTable)
        .set({ disclaimerText: country.disclaimerText })
        .where(eq(countryProfilesTable.code, country.code));
    }

    await db
      .insert(promoCodesTable)
      .values({
        code: "RYDSELL20",
        discountType: "percent",
        discountValue: 20,
        active: true,
        maxRedemptions: 1000,
      })
      .onConflictDoNothing({ target: promoCodesTable.code });

    logger.info("RydeSell seed data verified (v1 catalogue synced)");
  } catch (err) {
    logger.error({ err }, "Failed to verify RydeSell seed data");
  }
}

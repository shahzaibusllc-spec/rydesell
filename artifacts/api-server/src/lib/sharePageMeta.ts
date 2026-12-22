import { and, asc, eq } from "drizzle-orm";
import {
  db,
  sharePagesTable,
  generatedListingsTable,
  vehiclesTable,
  vehicleSubmissionsTable,
  countryProfilesTable,
  extractedVehicleFactsTable,
} from "@workspace/db";

const SENSITIVE_FIELD_RE =
  /vin|plate|licen[cs]e|reg(istration)?\s*(num|no|#)|email|phone|mobile|tel|address|street|zip|postal|owner.?name/i;
const EMAIL_IN_VALUE_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_IN_VALUE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/;
const VIN_IN_VALUE_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/i;

function scrubPublicText(text: string): string {
  if (!text) return text;
  return text
    .replace(/\b[A-HJ-NPR-Z0-9]{17}\b/gi, "[VIN withheld]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[contact withheld]")
    .replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/g, "[contact withheld]");
}

export interface PublicSharePayload {
  slug: string;
  sharePageId: number;
  submissionId: number;
  title: string;
  description: string;
  shortDescription: string;
  featureBullets: string[];
  buyerFaq: { q: string; a: string }[];
  priceCents: number | null;
  currency: string;
  currencySymbol: string;
  countryCode: string;
  countryName: string;
  city: string | null;
  disclaimerText: string;
  vehicle: {
    year: number | null;
    make: string | null;
    model: string | null;
    trim: string | null;
    mileage: number | null;
    mileageUnit: string;
    transmission: string | null;
    fuelType: string | null;
    exteriorColor: string | null;
    interiorColor: string | null;
  };
  keyFacts: { fieldLabel: string; extractedValue: string }[];
  photos: { url: string; category: string }[];
}

export function sanitizeCityOnly(rawCity?: string | null): string | null {
  if (!rawCity || typeof rawCity !== "string") return null;
  let cleaned = rawCity.trim();
  if (!cleaned) return null;
  // If someone entered "123 Main St, Austin, TX", strip street-number prefix segment
  if (/^\d+\s+/.test(cleaned) && cleaned.includes(",")) {
    const parts = cleaned
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    cleaned = parts.slice(1).join(", ");
  } else if (/^\d+\s+\S+\s+(st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|way|ct|court)\b/i.test(cleaned)) {
    return null;
  }
  // Remove 5-digit ZIP / UK-CA postal codes if appended
  cleaned = cleaned
    .replace(/\b\d{5}(?:-\d{4})?\b/g, "")
    .replace(/\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/gi, "")
    .replace(/,\s*$/g, "")
    .trim();
  return cleaned || null;
}

export function isSafePublicFact(fact: {
  fieldName: string;
  fieldLabel: string;
  extractedValue: string;
  trustState: string;
}): boolean {
  if (fact.trustState !== "customer_confirmed") return false;
  if (SENSITIVE_FIELD_RE.test(fact.fieldName) || SENSITIVE_FIELD_RE.test(fact.fieldLabel)) {
    return false;
  }
  const val = fact.extractedValue || "";
  if (EMAIL_IN_VALUE_RE.test(val) || PHONE_IN_VALUE_RE.test(val) || VIN_IN_VALUE_RE.test(val)) {
    return false;
  }
  return true;
}

/**
 * Loads the strictly privacy-filtered public payload for a published share page.
 * Returns null if the share page does not exist or is not currently "published".
 */
export async function loadPublicSharePayload(
  slug: string,
): Promise<PublicSharePayload | null> {
  const [sharePage] = await db
    .select()
    .from(sharePagesTable)
    .where(and(eq(sharePagesTable.slug, slug), eq(sharePagesTable.status, "published")))
    .limit(1);

  if (!sharePage) return null;

  const [[listing], [submission], allFacts] = await Promise.all([
    db
      .select()
      .from(generatedListingsTable)
      .where(eq(generatedListingsTable.id, sharePage.listingId))
      .limit(1),
    db
      .select()
      .from(vehicleSubmissionsTable)
      .where(eq(vehicleSubmissionsTable.id, sharePage.submissionId))
      .limit(1),
    db
      .select()
      .from(extractedVehicleFactsTable)
      .where(eq(extractedVehicleFactsTable.submissionId, sharePage.submissionId))
      .orderBy(asc(extractedVehicleFactsTable.id)),
  ]);

  if (!listing || !submission) return null;

  const [vehicle] = await db
    .select()
    .from(vehiclesTable)
    .where(eq(vehiclesTable.id, submission.vehicleId))
    .limit(1);

  const countryCode = vehicle?.countryCode || "US";
  const [country] = await db
    .select()
    .from(countryProfilesTable)
    .where(eq(countryProfilesTable.code, countryCode))
    .limit(1);

  const safeFacts = allFacts
    .filter(isSafePublicFact)
    .map((f) => ({
      fieldLabel: f.fieldLabel,
      extractedValue: f.extractedValue,
    }));

  const publicPhotos = Array.isArray(sharePage.publicPhotos)
    ? sharePage.publicPhotos.map((p) => ({
        url: `/api/public/share-photos/${encodeURIComponent(sharePage.slug)}/${encodeURIComponent(p.fileName)}`,
        category: p.category,
      }))
    : [];

  return {
    slug: sharePage.slug,
    sharePageId: sharePage.id,
    submissionId: sharePage.submissionId,
    title: scrubPublicText(listing.title),
    description: scrubPublicText(listing.longDescription),
    shortDescription: scrubPublicText(listing.shortDescription),
    featureBullets: Array.isArray(listing.featureBullets)
      ? listing.featureBullets.map((b) => scrubPublicText(b))
      : [],
    buyerFaq: Array.isArray(listing.buyerFaq)
      ? listing.buyerFaq.map((item) => ({
          q: scrubPublicText(item.q),
          a: scrubPublicText(item.a),
        }))
      : [],
    priceCents: vehicle?.askingPriceCents ?? null,
    currency: country?.currency ?? vehicle?.currency ?? "USD",
    currencySymbol: country?.currencySymbol ?? "$",
    countryCode,
    countryName: country?.name ?? "United States",
    city: sanitizeCityOnly(vehicle?.city),
    disclaimerText:
      country?.disclaimerText ??
      "Private-party vehicle listing prepared with RydeSell. Buyers should independently inspect the vehicle and verify documentation before purchase.",
    vehicle: {
      year: vehicle?.year ?? null,
      make: vehicle?.make ?? null,
      model: vehicle?.model ?? null,
      trim: vehicle?.trim ?? null,
      mileage: vehicle?.mileage ?? null,
      mileageUnit: vehicle?.mileageUnit ?? country?.distanceUnit ?? "miles",
      transmission: vehicle?.transmission ?? null,
      fuelType: vehicle?.fuelType ?? null,
      exteriorColor: vehicle?.exteriorColor ?? null,
      interiorColor: vehicle?.interiorColor ?? null,
    },
    keyFacts: safeFacts,
    photos: publicPhotos,
  };
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Injects dynamic Open Graph, Twitter Card, title, and noindex/nofollow meta tags
 * into the base HTML document for /car/:slug requests.
 */
export function renderSharePageMetaHtml(
  baseHtml: string,
  data: PublicSharePayload | null,
  origin: string,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");

  // Strip existing title / description / robots / og / twitter tags to prevent duplicates
  let html = baseHtml
    .replace(/<title>[\s\S]*?<\/title>/i, "")
    .replace(/<meta\s+[^>]*name=["'](?:description|robots|twitter:[^"']+)["'][^>]*\/?>/gi, "")
    .replace(/<meta\s+[^>]*property=["']og:[^"']+["'][^>]*\/?>/gi, "");

  if (!data) {
    const fallbackTags = [
      `<title>Listing Unavailable — RydeSell</title>`,
      `<meta name="robots" content="noindex, nofollow" />`,
      `<meta name="description" content="This private vehicle listing is no longer available." />`,
    ].join("\n    ");
    return html.replace(/<\/head>/i, `    ${fallbackTags}\n  </head>`);
  }

  const pricePrefix =
    typeof data.priceCents === "number" && data.priceCents > 0
      ? `${data.currencySymbol}${Math.round(data.priceCents / 100).toLocaleString()} · `
      : "";
  const citySuffix = data.city ? ` · ${data.city}` : "";
  const rawDesc =
    data.shortDescription ||
    data.description.slice(0, 180) ||
    `${pricePrefix}${data.title}${citySuffix}`;
  const fullDesc = `${pricePrefix}${rawDesc}`.slice(0, 200);

  const escapedTitle = escapeHtmlAttr(data.title);
  const escapedDesc = escapeHtmlAttr(fullDesc);
  const shareUrl = `${cleanOrigin}/car/${encodeURIComponent(data.slug)}`;
  const firstPhotoUrl = data.photos[0]?.url
    ? `${cleanOrigin}${data.photos[0].url}`
    : "https://rydesell.cc/og-image.png";

  const metaLines = [
    `<title>${escapedTitle} — RydeSell</title>`,
    `<meta name="robots" content="noindex, nofollow" />`,
    `<meta name="description" content="${escapedDesc}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${escapedTitle}" />`,
    `<meta property="og:description" content="${escapedDesc}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(shareUrl)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(firstPhotoUrl)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapedTitle}" />`,
    `<meta name="twitter:description" content="${escapedDesc}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(firstPhotoUrl)}" />`,
  ].join("\n    ");

  return html.replace(/<\/head>/i, `    ${metaLines}\n  </head>`);
}

import crypto from "node:crypto";
import { isValidRealEmail, normalizeEmail } from "./emailValidation";
import { logger } from "./logger";

export type LeadWebhookSource =
  | "Homepage"
  | "Voice Email Wall"
  | "Intake Preview"
  | "Checkout"
  | "Other";

export type LeadWebhookAccountType = "Guest" | "Signed-in";

export type LeadWebhookCountry = "US" | "UK" | "CA" | "AU" | "Other";

export type LeadWebhookStage =
  | "Email Captured"
  | "Voice Recorded"
  | "Preview Generated"
  | "Paid";

export type LeadWebhookProduct =
  | "None"
  | "RydeSell Playbook ($5)"
  | "Listing Generator ($19)"
  | "Complete Selling Kit ($79)"
  | "Seller Concierge ($199)";

export interface LeadWebhookPayload {
  capturedAt: string;
  email: string;
  source: LeadWebhookSource;
  accountType: LeadWebhookAccountType;
  country: LeadWebhookCountry;
  vehicle: string;
  stageReached: LeadWebhookStage;
  productPurchased: LeadWebhookProduct;
  amountUsd: number;
  notes: string;
}

const ALLOWED_SOURCES = new Set<LeadWebhookSource>([
  "Homepage",
  "Voice Email Wall",
  "Intake Preview",
  "Checkout",
  "Other",
]);

export function isAllowedLeadSource(value: unknown): value is LeadWebhookSource {
  return typeof value === "string" && ALLOWED_SOURCES.has(value as LeadWebhookSource);
}

export function mapCountry(code?: string | null): LeadWebhookCountry {
  const norm = (code ?? "").trim().toUpperCase();
  if (norm === "US") return "US";
  if (norm === "UK" || norm === "GB") return "UK";
  if (norm === "CA") return "CA";
  if (norm === "AU") return "AU";
  return "Other";
}

export function formatVehicle(
  v?: {
    year?: number | null;
    make?: string | null;
    model?: string | null;
    trim?: string | null;
  } | null,
): string {
  if (!v) return "";
  return [v.year ? String(v.year) : "", v.make ?? "", v.model ?? "", v.trim ?? ""]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
}

const PRODUCT_TIER_RANK: Record<string, { rank: number; label: LeadWebhookProduct }> = {
  "rydsell-playbook": { rank: 1, label: "RydeSell Playbook ($5)" },
  "listing-generator": { rank: 2, label: "Listing Generator ($19)" },
  "complete-selling-kit": { rank: 3, label: "Complete Selling Kit ($79)" },
  "seller-concierge": { rank: 4, label: "Seller Concierge ($199)" },
};

export function mapProductPurchased(
  items: Array<string | { productSlug?: string | null }> | null | undefined,
): LeadWebhookProduct {
  if (!Array.isArray(items) || items.length === 0) return "None";
  let bestRank = 0;
  let bestLabel: LeadWebhookProduct = "None";

  for (const item of items) {
    const slug = (typeof item === "string" ? item : item?.productSlug ?? "").trim().toLowerCase();
    const match = PRODUCT_TIER_RANK[slug];
    if (match && match.rank > bestRank) {
      bestRank = match.rank;
      bestLabel = match.label;
    }
  }
  return bestLabel;
}

function maskEmail(email: string): string {
  const atIdx = email.indexOf("@");
  if (atIdx <= 0) return "***";
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

/**
 * Fire-and-forget signed webhook to the external Google Sheet leads sync endpoint.
 * Never throws and must never be awaited by callers.
 */
export function notifyLeadsSheetWebhook(payload: LeadWebhookPayload): void {
  const webhookUrl = (process.env.LEADS_WEBHOOK_URL || "").trim();
  const webhookSecret = (process.env.LEADS_WEBHOOK_SECRET || "").trim();
  if (!webhookUrl || !webhookSecret) {
    return;
  }

  const normalizedEmail = normalizeEmail(payload.email);
  if (!normalizedEmail || !isValidRealEmail(normalizedEmail)) {
    return;
  }

  const normalizedPayload: LeadWebhookPayload = {
    ...payload,
    email: normalizedEmail,
  };

  void (async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const body = JSON.stringify(normalizedPayload);
      const signature =
        "sha256=" +
        crypto.createHmac("sha256", webhookSecret).update(body).digest("hex");

      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${webhookSecret}`,
          "X-Hub-Signature-256": signature,
        },
        body,
        signal: controller.signal,
      });

      if (!response.ok) {
        logger.warn(
          {
            status: response.status,
            email: maskEmail(normalizedPayload.email),
            stageReached: normalizedPayload.stageReached,
          },
          "Leads sheet webhook returned non-2xx status",
        );
      }
    } catch (err) {
      logger.warn(
        {
          err: err instanceof Error ? err.message : String(err),
          email: maskEmail(normalizedPayload.email),
          stageReached: normalizedPayload.stageReached,
        },
        "Leads sheet webhook request failed",
      );
    } finally {
      clearTimeout(timeoutId);
    }
  })().catch(() => {});
}

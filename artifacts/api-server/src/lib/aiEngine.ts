import { openai } from "@workspace/integrations-openai-ai-server";
import { ensureCompatibleFormat, speechToText } from "@workspace/integrations-openai-ai-server/audio";
import {
  db,
  aiGenerationLogsTable,
  type PlaybookReportData,
  type MarketplaceVariant,
} from "@workspace/db";
import { logger } from "./logger";

type MultimodalContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } };

const DEFAULT_TEXT_MODEL = process.env.RYDSELL_AI_MODEL || "gpt-6.1-sol";

export class DeliverableGenerationError extends Error {
  public readonly validationNotes: string[];

  constructor(message: string, validationNotes: string[] = []) {
    super(message);
    this.name = "DeliverableGenerationError";
    this.validationNotes = validationNotes;
  }
}

function estimateCostCents(model: string, promptTokens: number, completionTokens: number): number {
  const isMini = model.includes("luna") || model.includes("mini");
  const inputRatePerMillion = isMini ? 25 : 250; // cents per 1M input tokens
  const outputRatePerMillion = isMini ? 100 : 1000; // cents per 1M output tokens
  return Number(
    (
      (promptTokens / 1_000_000) * inputRatePerMillion +
      (completionTokens / 1_000_000) * outputRatePerMillion
    ).toFixed(4),
  );
}

async function logAiUsage(params: {
  submissionId?: number | null;
  orderId?: number | null;
  jobId?: number | null;
  taskType: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  durationMs: number;
}): Promise<void> {
  const promptTokens = params.promptTokens ?? 0;
  const completionTokens = params.completionTokens ?? 0;
  try {
    await db.insert(aiGenerationLogsTable).values({
      submissionId: params.submissionId ?? null,
      orderId: params.orderId ?? null,
      jobId: params.jobId ?? null,
      taskType: params.taskType,
      provider: "openai",
      model: params.model,
      promptTokens,
      completionTokens,
      estimatedCostUsdCents: estimateCostCents(params.model, promptTokens, completionTokens),
      durationMs: params.durationMs,
    });
  } catch (err) {
    logger.warn({ err }, "Failed to log AI usage");
  }
}

/**
 * Calls chat completions with response_format: { type: "json_object" } when supported,
 * falling back cleanly to strict JSON prompting if the upstream model/proxy rejects response_format.
 */
async function createJsonChatCompletion(params: {
  model: string;
  maxCompletionTokens: number;
  systemPrompt: string;
  userContent: string | MultimodalContentPart[];
}) {
  try {
    return await openai.chat.completions.create({
      model: params.model,
      max_completion_tokens: params.maxCompletionTokens,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: params.systemPrompt },
        { role: "user", content: params.userContent },
      ],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/response_format|json_object|unsupported/i.test(msg)) {
      logger.warn({ model: params.model }, "Model rejected response_format json_object; retrying with strict JSON prompt");
      return await openai.chat.completions.create({
        model: params.model,
        max_completion_tokens: params.maxCompletionTokens,
        messages: [
          { role: "system", content: params.systemPrompt },
          { role: "user", content: params.userContent },
        ],
      });
    }
    throw err;
  }
}

export async function transcribeAudioBuffer(
  rawBuffer: Buffer,
  submissionId: number,
): Promise<string> {
  const start = Date.now();
  try {
    const { buffer, format } = await ensureCompatibleFormat(rawBuffer);
    const transcript = await speechToText(buffer, format);
    await logAiUsage({
      submissionId,
      taskType: "audio_transcription",
      model: "gpt-4o-mini-transcribe",
      promptTokens: Math.round(rawBuffer.length / 100),
      completionTokens: Math.round(transcript.length / 4),
      durationMs: Date.now() - start,
    });
    return transcript.trim();
  } catch (err) {
    logger.error({ err, submissionId }, "Audio transcription failed");
    throw new Error("Could not transcribe audio. Please verify the recording is audible and try again.");
  }
}

export interface ExtractedFactDraft {
  fieldName: string;
  fieldLabel: string;
  extractedValue: string;
  confidence: number;
  source: string;
  trustState: "owner_reported" | "customer_confirmed" | "ai_observed";
}

export interface ExtractionResult {
  vehiclePatch: {
    make?: string;
    model?: string;
    year?: number;
    trim?: string;
    transmission?: string;
    fuelType?: string;
    mileage?: number;
    exteriorColor?: string;
    interiorColor?: string;
    ownerCount?: number;
    serviceHistory?: string;
    accidentHistory?: string;
    mechanicalCondition?: string;
    cosmeticCondition?: string;
    knownDefects?: string;
    askingPriceCents?: number;
    sellingTimeline?: string;
  };
  facts: ExtractedFactDraft[];
  preview: {
    summary: string;
    sampleHeadline: string;
    recommendations: string[];
    followUpQuestions: string[];
    missingPhotoAngles: string[];
  };
  visionAnalyzedCount: number;
}

export interface PhotoVisionInput {
  category: string;
  fileName: string;
  dataUrl: string;
}

function safeJsonParse<T>(raw: string): T | null {
  try {
    const cleaned = raw
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

export async function extractVehicleAndPreview(params: {
  submissionId: number;
  transcript: string;
  existingVehicle: Record<string, unknown>;
  photoCategories: string[];
  photoImages?: PhotoVisionInput[];
  countryName: string;
  currency: string;
  currencySymbol: string;
  distanceUnit: string;
}): Promise<ExtractionResult> {
  const start = Date.now();
  const images = params.photoImages ?? [];
  const hasImages = images.length > 0;

  const buildPrompt = (visionEnabled: boolean) => `You are RydeSell's automotive intake and private-sale strategist.
Analyze the owner's transcript, existing vehicle details${visionEnabled ? `, and the ${images.length} attached vehicle photograph(s)` : ""}.

CRITICAL INTEGRITY RULES:
1. NEVER invent missing vehicle specifications, mileage, accident history, or mechanical facts.
2. Separate facts strictly into trustState:
   - "owner_reported": directly stated by the seller in audio or form text (source: "Voice recording" or "Owner notes").
   - "ai_observed": ${
     visionEnabled
       ? 'observed visually in the attached vehicle photographs (set source to "Uploaded photo (<category>)" e.g. "Uploaded photo (Front exterior)") or cautiously inferred from text (set source to "AI text inference"). Always requires customer confirmation.'
       : 'ONLY cautiously inferred from text (set source to "AI text inference"). No photographs were visually inspected in this run, so NEVER claim to have inspected photos or set source to a photo.'
   }
3. Never claim mechanical certification, guaranteed sale price, or certified appraisal.
4. Use ${params.countryName} terminology and ${params.distanceUnit}. The owner's own vehicle asking price is in ${params.currency} (${params.currencySymbol}). Note: RydeSell's own product tiers are always billed in USD — never convert RydeSell product prices into local currency.

Owner transcript:
"""
${params.transcript || "No voice transcript provided yet."}
"""

Existing vehicle details:
${JSON.stringify(params.existingVehicle)}

Uploaded photo categories:
${JSON.stringify(params.photoCategories)}
${visionEnabled ? `\nAttached photos in order:\n${images.map((img, i) => `${i + 1}. ${img.category} (${img.fileName})`).join("\n")}` : ""}

Return ONLY valid JSON matching this exact structure:
{
  "vehiclePatch": {
    "make": string | null,
    "model": string | null,
    "year": number | null,
    "trim": string | null,
    "transmission": string | null,
    "fuelType": string | null,
    "mileage": number | null,
    "exteriorColor": string | null,
    "interiorColor": string | null,
    "ownerCount": number | null,
    "serviceHistory": string | null,
    "accidentHistory": string | null,
    "mechanicalCondition": string | null,
    "cosmeticCondition": string | null,
    "knownDefects": string | null,
    "askingPriceCents": number | null,
    "sellingTimeline": string | null
  },
  "facts": [
    {
      "fieldName": string,
      "fieldLabel": string,
      "extractedValue": string,
      "confidence": number,
      "source": string,
      "trustState": "owner_reported" | "ai_observed"
    }
  ],
  "preview": {
    "summary": string,
    "sampleHeadline": string,
    "recommendations": [string, string, string],
    "followUpQuestions": [string],
    "missingPhotoAngles": [string]
  }
}`;

  let response;
  let visionAnalyzedCount = 0;

  if (hasImages) {
    try {
      const contentParts: MultimodalContentPart[] = [
        { type: "text", text: buildPrompt(true) },
        ...images.map(
          (img): MultimodalContentPart => ({
            type: "image_url",
            image_url: { url: img.dataUrl, detail: "low" },
          }),
        ),
      ];
      response = await createJsonChatCompletion({
        model: DEFAULT_TEXT_MODEL,
        maxCompletionTokens: 4096,
        systemPrompt:
          "You are a precise automotive private-sale extraction engine with vision support. Output strict valid JSON only with zero markdown fences.",
        userContent: contentParts,
      });
      visionAnalyzedCount = images.length;
    } catch (err) {
      logger.warn(
        { err, submissionId: params.submissionId },
        "Vision extraction failed; retrying text-only extraction without claiming photo analysis",
      );
    }
  }

  if (!response) {
    response = await createJsonChatCompletion({
      model: DEFAULT_TEXT_MODEL,
      maxCompletionTokens: 4096,
      systemPrompt:
        "You are a precise automotive private-sale extraction engine. Output strict valid JSON only with zero markdown fences.",
      userContent: buildPrompt(false),
    });
  }

  await logAiUsage({
    submissionId: params.submissionId,
    taskType: visionAnalyzedCount > 0 ? "vehicle_extraction_preview_vision" : "vehicle_extraction_preview",
    model: DEFAULT_TEXT_MODEL,
    promptTokens: response.usage?.prompt_tokens,
    completionTokens: response.usage?.completion_tokens,
    durationMs: Date.now() - start,
  });

  const content = response.choices[0]?.message?.content ?? "";
  const parsed = safeJsonParse<ExtractionResult>(content);

  // Free preview fallback only (never used for paid deliverables)
  if (!parsed || !parsed.preview) {
    logger.warn({ submissionId: params.submissionId }, "Free preview extraction JSON parse fallback triggered");
    const makeModel = [params.existingVehicle.year, params.existingVehicle.make, params.existingVehicle.model]
      .filter(Boolean)
      .join(" ") || "Your Vehicle";
    return {
      vehiclePatch: {},
      facts: [
        {
          fieldName: "summary_note",
          fieldLabel: "Seller Notes",
          extractedValue: params.transcript || "Owner-provided vehicle details",
          confidence: 0.85,
          source: "Voice / Form Intake",
          trustState: "owner_reported",
        },
      ],
      preview: {
        summary: `RydeSell has organized your reported details for ${makeModel} into a free private-sale preview.`,
        sampleHeadline: `${makeModel} — Private Owner Sale with Transparent History`,
        recommendations: [
          "Lead your listing with verified maintenance milestones and ownership clarity to build instant buyer trust.",
          "Disclose any minor cosmetic blemishes upfront with a dedicated close-up photo to prevent viewing-day renegotiation.",
          "Capture daylight exterior corners, clean cabin shots, and an odometer readout before publishing.",
        ],
        followUpQuestions: [
          "Do you have recent service invoices or inspection receipts you can photograph?",
          "What is your ideal private-sale timeframe?",
        ],
        missingPhotoAngles: ["Odometer", "Service Records", "Front 3/4 Exterior"],
      },
      visionAnalyzedCount,
    };
  }

  const cleanPatch: ExtractionResult["vehiclePatch"] = {};
  const rawPatch = (parsed.vehiclePatch ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(rawPatch)) {
    if (v !== null && v !== undefined && v !== "") {
      (cleanPatch as Record<string, unknown>)[k] = v;
    }
  }

  const sanitizedFacts = Array.isArray(parsed.facts)
    ? parsed.facts.map((f) => {
        if (visionAnalyzedCount === 0 && f.trustState === "ai_observed") {
          return {
            ...f,
            source: /photo|image/i.test(f.source || "") ? "AI text inference" : f.source || "AI text inference",
          };
        }
        return f;
      })
    : [];

  return {
    vehiclePatch: cleanPatch,
    facts: sanitizedFacts,
    preview: {
      summary: parsed.preview.summary || "Your vehicle details have been structured for review.",
      sampleHeadline: parsed.preview.sampleHeadline || "Well-Maintained Private Owner Vehicle",
      recommendations:
        Array.isArray(parsed.preview.recommendations) && parsed.preview.recommendations.length > 0
          ? parsed.preview.recommendations.slice(0, 4)
          : ["Highlight maintenance records and clear ownership history upfront."],
      followUpQuestions: Array.isArray(parsed.preview.followUpQuestions)
        ? parsed.preview.followUpQuestions.slice(0, 4)
        : [],
      missingPhotoAngles: Array.isArray(parsed.preview.missingPhotoAngles)
        ? parsed.preview.missingPhotoAngles.slice(0, 5)
        : [],
    },
    visionAnalyzedCount,
  };
}

/**
 * AI Quality Control Gate — validates every generated Playbook report before delivery.
 */
export function validatePlaybookReport(
  report: PlaybookReportData,
): { passed: boolean; notes: string[] } {
  const notes: string[] = [];
  const serialized = JSON.stringify(report);

  if (!report.vehicleTitle || report.vehicleTitle.trim().length < 3) {
    notes.push("Missing vehicle title");
  }
  if (!report.executiveSummary || report.executiveSummary.trim().length < 40) {
    notes.push("Executive summary too brief");
  }
  if (!report.sampleHeadline || report.sampleHeadline.trim().length < 8) {
    notes.push("Sample listing headline missing");
  }
  if (!Array.isArray(report.preparationChecklist) || report.preparationChecklist.length < 2) {
    notes.push("Preparation checklist incomplete");
  }
  if (!Array.isArray(report.photographyRecommendations) || report.photographyRecommendations.length < 2) {
    notes.push("Photography recommendations incomplete");
  }
  if (!Array.isArray(report.listingWritingGuide) || report.listingWritingGuide.length < 2) {
    notes.push("Listing writing guide incomplete");
  }
  if (!Array.isArray(report.buyerScreeningQuestions) || report.buyerScreeningQuestions.length < 2) {
    notes.push("Buyer screening questions incomplete");
  }
  if (!Array.isArray(report.lowOfferScripts) || report.lowOfferScripts.length < 1) {
    notes.push("Low-offer scripts missing");
  }
  if (!Array.isArray(report.viewingChecklist) || report.viewingChecklist.length < 2) {
    notes.push("Viewing checklist incomplete");
  }
  if (!Array.isArray(report.negotiationStrategy) || report.negotiationStrategy.length < 2) {
    notes.push("Negotiation strategy incomplete");
  }
  if (!Array.isArray(report.handoverChecklist) || report.handoverChecklist.length < 2) {
    notes.push("Handover checklist incomplete");
  }
  if (!Array.isArray(report.nextStepPlan) || report.nextStepPlan.length < 2) {
    notes.push("Next-step plan incomplete");
  }
  if (!report.disclaimer || report.disclaimer.trim().length < 30) {
    notes.push("Country-specific legal disclaimer missing");
  }
  if (/\[INSERT|TODO|PLACEHOLDER|LOREM IPSUM/i.test(serialized)) {
    notes.push("Detected placeholder text in generated content");
  }
  if (/certified appraisal|mechanically certified|guaranteed sale price/i.test(serialized)) {
    notes.push("Detected prohibited certification/guarantee language");
  }

  return {
    passed: notes.length === 0,
    notes,
  };
}

export async function generatePlaybookReportContent(params: {
  submissionId: number;
  orderId: number;
  vehicle: Record<string, unknown>;
  facts: { fieldLabel: string; extractedValue: string; trustState: string }[];
  photoCategories: string[];
  countryName: string;
  currency: string;
  currencySymbol: string;
  distanceUnit: string;
  disclaimerText: string;
  marketplaces: string[];
}): Promise<PlaybookReportData> {
  const vehicleTitle =
    [params.vehicle.year, params.vehicle.make, params.vehicle.model, params.vehicle.trim]
      .filter(Boolean)
      .join(" ") || "Private Sale Vehicle";

  const basePrompt = `Create a complete, personalized "RYDESELL — YOUR CAR SELLING PLAYBOOK" for this private car seller in ${params.countryName}.

Vehicle: ${vehicleTitle}
Owner's Local Market Currency: ${params.currency} (${params.currencySymbol}), Distance Unit: ${params.distanceUnit}
Local Marketplaces: ${params.marketplaces.join(", ")}
Note on RydeSell pricing: If mentioning any RydeSell product or upgrade, RydeSell products are always billed in USD (never convert RydeSell prices into ${params.currency}).
Owner/Confirmed Vehicle Facts:
${JSON.stringify(params.facts, null, 2)}

Uploaded Photo Categories: ${JSON.stringify(params.photoCategories)}

STRICT RULES:
- Base every vehicle claim strictly on the provided facts. Never invent specs, mileage, or accident history.
- Never claim mechanical certification, guaranteed sale price, or certified appraisal.
- Write sharp, practical, editorial-grade advice tailored to THIS specific vehicle and market.
- No placeholder text like [INSERT ...].

Return ONLY valid JSON with this exact shape:
{
  "vehicleTitle": string,
  "executiveSummary": string,
  "sampleHeadline": string,
  "preparationChecklist": [string],
  "photographyRecommendations": [string],
  "listingWritingGuide": [string],
  "buyerScreeningQuestions": [string],
  "lowOfferScripts": [{ "scenario": string, "response": string }],
  "viewingChecklist": [string],
  "negotiationStrategy": [string],
  "handoverChecklist": [string],
  "nextStepPlan": [string],
  "disclaimer": string
}`;

  const MAX_ATTEMPTS = 2;
  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const start = Date.now();
    const attemptPrompt =
      attempt === 1
        ? basePrompt
        : `${basePrompt}\n\nPREVIOUS ATTEMPT FAILED VALIDATION FOR THESE REASONS: ${lastErrors.join("; ")}. Fix every issue and return strictly valid JSON.`;

    const response = await createJsonChatCompletion({
      model: DEFAULT_TEXT_MODEL,
      maxCompletionTokens: 6144,
      systemPrompt:
        "You are RydeSell's senior private-sale automotive strategist. Return strictly valid JSON with no markdown wrappers.",
      userContent: attemptPrompt,
    });

    await logAiUsage({
      submissionId: params.submissionId,
      orderId: params.orderId,
      taskType: attempt === 1 ? "playbook_generation" : "playbook_generation_retry",
      model: DEFAULT_TEXT_MODEL,
      promptTokens: response.usage?.prompt_tokens,
      completionTokens: response.usage?.completion_tokens,
      durationMs: Date.now() - start,
    });

    const parsed = safeJsonParse<PlaybookReportData>(
      response.choices[0]?.message?.content ?? "",
    );

    if (!parsed) {
      lastErrors = ["AI response was not valid JSON"];
      logger.warn({ submissionId: params.submissionId, orderId: params.orderId, attempt }, "Playbook JSON parse failed");
      continue;
    }

    const candidate: PlaybookReportData = {
      ...parsed,
      vehicleTitle: parsed.vehicleTitle || vehicleTitle,
      disclaimer: params.disclaimerText,
    };

    const qc = validatePlaybookReport(candidate);
    if (qc.passed) {
      return candidate;
    }

    lastErrors = qc.notes;
    logger.warn(
      { submissionId: params.submissionId, orderId: params.orderId, attempt, notes: qc.notes },
      "Playbook QC validation failed",
    );
  }

  throw new DeliverableGenerationError(
    `Playbook generation failed quality validation after ${MAX_ATTEMPTS} attempts: ${lastErrors.join("; ")}`,
    lastErrors,
  );
}

export interface GeneratedListingDraft {
  title: string;
  longDescription: string;
  shortDescription: string;
  featureBullets: string[];
  socialCaptions: string[];
  buyerFaq: { q: string; a: string }[];
  photoOrder: string[];
  marketplaceVariants: MarketplaceVariant[];
}

export const DEFAULT_US_MARKETPLACES = [
  "AutoTrader",
  "Cars.com",
  "Facebook Marketplace",
  "Craigslist",
  "Bring a Trailer",
];

export interface MarketplaceSpec {
  marketplace: string;
  tone: string;
  titleCharLimit: number;
  descriptionCharLimit: number;
}

export function getMarketplaceSpec(marketplace: string): MarketplaceSpec {
  const lower = marketplace.toLowerCase();
  if (lower.includes("autotrader") || lower.includes("auto trader") || lower.includes("carsales")) {
    return {
      marketplace,
      tone: "Structured & spec-forward",
      titleCharLimit: 90,
      descriptionCharLimit: 3000,
    };
  }
  if (
    lower.includes("cars.com") ||
    lower.includes("motors.co.uk") ||
    lower.includes("cargurus") ||
    lower.includes("drive.com.au")
  ) {
    return {
      marketplace,
      tone: "Clean, value & condition-forward",
      titleCharLimit: 80,
      descriptionCharLimit: 2000,
    };
  }
  if (lower.includes("facebook")) {
    return {
      marketplace,
      tone: "Conversational & scannable mobile bullets",
      titleCharLimit: 90,
      descriptionCharLimit: 1500,
    };
  }
  if (lower.includes("craigslist") || lower.includes("gumtree") || lower.includes("kijiji")) {
    return {
      marketplace,
      tone: "Straightforward local private-party",
      titleCharLimit: 70,
      descriptionCharLimit: 2000,
    };
  }
  if (lower.includes("bring a trailer") || lower.includes("pistonheads")) {
    return {
      marketplace,
      tone: "Enthusiast-grade, transparent history & maintenance chronology",
      titleCharLimit: 90,
      descriptionCharLimit: 3500,
    };
  }
  return {
    marketplace,
    tone: "Clear, transparent private-party",
    titleCharLimit: 85,
    descriptionCharLimit: 2500,
  };
}

export function validateMarketplaceListing(
  listing: GeneratedListingDraft,
  expectedMarketplaces?: string[],
): { passed: boolean; notes: string[] } {
  const notes: string[] = [];
  const serialized = JSON.stringify(listing);

  if (!listing.title || listing.title.trim().length < 8) {
    notes.push("Listing title missing or too short");
  }
  if (!listing.longDescription || listing.longDescription.trim().length < 60) {
    notes.push("Long description too brief");
  }
  if (!listing.shortDescription || listing.shortDescription.trim().length < 20) {
    notes.push("Short description too brief");
  }
  if (!Array.isArray(listing.featureBullets) || listing.featureBullets.length < 2) {
    notes.push("Feature bullets incomplete");
  }
  if (!Array.isArray(listing.socialCaptions) || listing.socialCaptions.length < 1) {
    notes.push("Social captions missing");
  }
  if (!Array.isArray(listing.buyerFaq) || listing.buyerFaq.length < 1) {
    notes.push("Buyer FAQ missing");
  }
  if (!Array.isArray(listing.marketplaceVariants) || listing.marketplaceVariants.length < 1) {
    notes.push("Marketplace variants missing");
  } else {
    for (const v of listing.marketplaceVariants) {
      if (!v || typeof v.marketplace !== "string" || !v.marketplace.trim()) {
        notes.push("Marketplace variant missing marketplace name");
        continue;
      }
      if (typeof v.title !== "string" || v.title.trim().length < 5) {
        notes.push(`Marketplace variant "${v.marketplace}" title missing or too short`);
      } else if (v.titleCharLimit > 0 && v.title.length > v.titleCharLimit) {
        notes.push(
          `Marketplace variant "${v.marketplace}" title exceeds ${v.titleCharLimit} chars (${v.title.length})`,
        );
      }
      if (typeof v.description !== "string" || v.description.trim().length < 30) {
        notes.push(`Marketplace variant "${v.marketplace}" description too brief`);
      } else if (v.descriptionCharLimit > 0 && v.description.length > v.descriptionCharLimit) {
        notes.push(
          `Marketplace variant "${v.marketplace}" description exceeds ${v.descriptionCharLimit} chars (${v.description.length})`,
        );
      }
    }

    if (expectedMarketplaces && expectedMarketplaces.length > 0) {
      const present = new Set(
        listing.marketplaceVariants.map((v) => String(v.marketplace || "").toLowerCase().trim()),
      );
      for (const expected of expectedMarketplaces) {
        if (!present.has(expected.toLowerCase().trim())) {
          notes.push(`Missing marketplace variant for "${expected}"`);
        }
      }
    }
  }
  if (/\[INSERT|TODO|PLACEHOLDER|LOREM IPSUM/i.test(serialized)) {
    notes.push("Detected placeholder text in listing");
  }
  if (/certified appraisal|mechanically certified|guaranteed sale price/i.test(serialized)) {
    notes.push("Detected prohibited certification/guarantee language");
  }

  return { passed: notes.length === 0, notes };
}

export async function generateMarketplaceListingContent(params: {
  submissionId: number;
  orderId: number;
  vehicle: Record<string, unknown>;
  facts: { fieldLabel: string; extractedValue: string; trustState: string }[];
  photoCategories: string[];
  countryName: string;
  currency: string;
  currencySymbol: string;
  distanceUnit: string;
  marketplaces?: string[];
}): Promise<GeneratedListingDraft> {
  // STRICT FACT-GROUNDING GUARDRAIL: only owner_reported or customer_confirmed facts may enter the prompt.
  const verifiedFacts = params.facts.filter(
    (f) => f.trustState === "owner_reported" || f.trustState === "customer_confirmed",
  );

  const targetMarketplaces =
    Array.isArray(params.marketplaces) && params.marketplaces.length > 0
      ? params.marketplaces
      : DEFAULT_US_MARKETPLACES;

  const marketplaceSpecs = targetMarketplaces.map((m) => getMarketplaceSpec(m));

  const basePrompt = `Generate a high-converting private-sale Listing Generator kit for this vehicle in ${params.countryName}.

STRICT FACT-GROUNDING GUARDRAIL:
- Every factual claim MUST come strictly from the verified owner_reported or customer_confirmed facts below.
- NEVER invent options, packages, mileage, accident history, or mechanical specs.
- NEVER present unconfirmed AI observations (ai_observed) as verified facts.
- NEVER include full 17-character VINs, licence plate numbers, seller email addresses, phone numbers, or exact street addresses in any listing text.
- NEVER claim mechanical certification, certified appraisal, or guaranteed sale price.
- NEVER include placeholder text like [INSERT ...] or TODO.

Verified owner_reported / customer_confirmed facts:
${JSON.stringify(verifiedFacts, null, 2)}

Uploaded photo categories: ${JSON.stringify(params.photoCategories)}
Owner's Local Market Currency: ${params.currency} (${params.currencySymbol}), Distance unit: ${params.distanceUnit}
Note: RydeSell's own product tiers are billed in USD; use ${params.currency} (${params.currencySymbol}) only for the owner's vehicle asking price if stated.

MARKETPLACE VARIANTS REQUIRED (generate exactly one variant per marketplace below, strictly respecting titleCharLimit and descriptionCharLimit):
${JSON.stringify(marketplaceSpecs, null, 2)}

Return ONLY valid JSON matching this exact structure:
{
  "title": string,
  "longDescription": string,
  "shortDescription": string,
  "featureBullets": [string],
  "socialCaptions": [string, string],
  "buyerFaq": [{ "q": string, "a": string }],
  "photoOrder": [string],
  "marketplaceVariants": [
    {
      "marketplace": string,
      "title": string,
      "description": string,
      "tone": string,
      "titleCharLimit": number,
      "descriptionCharLimit": number
    }
  ]
}`;

  const MAX_ATTEMPTS = 2;
  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const start = Date.now();
    const attemptPrompt =
      attempt === 1
        ? basePrompt
        : `${basePrompt}\n\nPREVIOUS ATTEMPT FAILED VALIDATION FOR THESE REASONS: ${lastErrors.join("; ")}. Fix every issue (including strict character limits and exact marketplace names) and return strictly valid JSON.`;

    const response = await createJsonChatCompletion({
      model: DEFAULT_TEXT_MODEL,
      maxCompletionTokens: 6144,
      systemPrompt:
        "You are an automotive copywriter for private car sellers. Return strictly valid JSON only with zero markdown fences.",
      userContent: attemptPrompt,
    });

    await logAiUsage({
      submissionId: params.submissionId,
      orderId: params.orderId,
      taskType: attempt === 1 ? "listing_generation" : "listing_generation_retry",
      model: DEFAULT_TEXT_MODEL,
      promptTokens: response.usage?.prompt_tokens,
      completionTokens: response.usage?.completion_tokens,
      durationMs: Date.now() - start,
    });

    const parsed = safeJsonParse<GeneratedListingDraft>(
      response.choices[0]?.message?.content ?? "",
    );

    if (!parsed) {
      lastErrors = ["AI response was not valid JSON"];
      logger.warn({ submissionId: params.submissionId, orderId: params.orderId, attempt }, "Listing JSON parse failed");
      continue;
    }

    // Normalize marketplaceVariants against canonical limits and trim gently if model slightly exceeded
    const specByLower = new Map(
      marketplaceSpecs.map((s) => [s.marketplace.toLowerCase().trim(), s]),
    );
    const normalizedVariants: MarketplaceVariant[] = Array.isArray(parsed.marketplaceVariants)
      ? parsed.marketplaceVariants.map((v) => {
          const spec =
            specByLower.get(String(v?.marketplace || "").toLowerCase().trim()) ??
            getMarketplaceSpec(String(v?.marketplace || "Marketplace"));
          const rawTitle = typeof v?.title === "string" ? v.title.trim() : "";
          const rawDesc = typeof v?.description === "string" ? v.description.trim() : "";
          return {
            marketplace: spec.marketplace,
            title:
              rawTitle.length > spec.titleCharLimit
                ? rawTitle.slice(0, spec.titleCharLimit).trim()
                : rawTitle,
            description:
              rawDesc.length > spec.descriptionCharLimit
                ? rawDesc.slice(0, spec.descriptionCharLimit).trim()
                : rawDesc,
            tone: typeof v?.tone === "string" && v.tone.trim() ? v.tone.trim() : spec.tone,
            titleCharLimit: spec.titleCharLimit,
            descriptionCharLimit: spec.descriptionCharLimit,
          };
        })
      : [];

    const candidate: GeneratedListingDraft = {
      ...parsed,
      marketplaceVariants: normalizedVariants,
      photoOrder:
        Array.isArray(parsed.photoOrder) && parsed.photoOrder.length > 0
          ? parsed.photoOrder
          : params.photoCategories,
    };

    const qc = validateMarketplaceListing(candidate, targetMarketplaces);
    if (qc.passed) {
      return candidate;
    }

    lastErrors = qc.notes;
    logger.warn(
      { submissionId: params.submissionId, orderId: params.orderId, attempt, notes: qc.notes },
      "Listing QC validation failed",
    );
  }

  throw new DeliverableGenerationError(
    `Listing generation failed quality validation after ${MAX_ATTEMPTS} attempts: ${lastErrors.join("; ")}`,
    lastErrors,
  );
}

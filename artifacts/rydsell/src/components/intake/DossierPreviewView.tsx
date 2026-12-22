import React, { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  FileText,
  Sparkles,
  X,
} from "lucide-react";
import {
  formatMoney,
  formatUsd,
  getPrivateStorageUrl,
  getReportDownloadUrl,
  type ExtractedFact,
  type GeneratedReport,
  type ImageUpload,
  type Product,
  type SubmissionBundle,
} from "@/lib/api";

interface DossierPreviewViewProps {
  bundle: SubmissionBundle;
  vehicleTitle: string;
  leadPhoto: ImageUpload | null;
  localSymbol: string;
  localCurrency: string;
  ownedSlugs: Set<string>;
  latestReport: GeneratedReport | null;
  failedReport: GeneratedReport | null;
  products: Product[];
  checkoutCancelled: boolean;
  onDismissCancelled: () => void;
  editingFactId: number | null;
  editingValue: string;
  onStartEditFact: (factId: number, currentValue: string) => void;
  onChangeEditValue: (val: string) => void;
  onSaveFactEdit: (factId: number) => Promise<void>;
  onCancelFactEdit: () => void;
  onConfirmFact: (factId: number) => Promise<void>;
  onOpenCheckout: (productSlug: string) => void;
  onOpenDashboard: () => void;
}

function getSourcePillLabel(source: string): string {
  const lower = source.toLowerCase();
  if (lower.includes("photo") || lower.includes("image") || lower.includes("vision")) {
    return "Photo";
  }
  return "Voice";
}

function needsVerification(fact: ExtractedFact): boolean {
  if (fact.trustState === "customer_confirmed") return false;
  if (fact.trustState === "ai_observed") return true;
  if (typeof fact.confidence === "number" && fact.confidence < 0.8) return true;
  return false;
}

export function DossierPreviewView({
  bundle,
  vehicleTitle,
  leadPhoto,
  localSymbol,
  localCurrency,
  ownedSlugs,
  latestReport,
  failedReport,
  products,
  checkoutCancelled,
  onDismissCancelled,
  editingFactId,
  editingValue,
  onStartEditFact,
  onChangeEditValue,
  onSaveFactEdit,
  onCancelFactEdit,
  onConfirmFact,
  onOpenCheckout,
  onOpenDashboard,
}: DossierPreviewViewProps) {
  const [showAllFacts, setShowAllFacts] = useState(false);

  const needsCheckFacts = bundle.facts.filter(needsVerification);
  const verifiedFacts = bundle.facts.filter((f) => !needsVerification(f));
  const displayedFacts = showAllFacts ? bundle.facts : needsCheckFacts;

  const playbookOwned = ownedSlugs.has("rydsell-playbook");
  const playbookProduct = products.find((p) => p.slug === "rydsell-playbook");
  const playbookPriceUsd = formatUsd(playbookProduct?.priceCents ?? 500);
  const activeV1Upsells = products.filter(
    (p) => p.active && p.slug !== "rydsell-playbook" && p.slug !== "pricing-intelligence",
  );

  const photoCount = bundle.imageUploads.length;
  const hasVoice = bundle.audioUploads.length > 0;
  const sourceBadgeText = `${photoCount} ${photoCount === 1 ? "Photo" : "Photos"} · ${
    hasVoice ? "Voice/Notes" : "Notes"
  }`;

  const extInterior = [bundle.vehicle?.exteriorColor, bundle.vehicle?.interiorColor]
    .filter(Boolean)
    .join(" / ");

  const titleOwners = bundle.vehicle?.ownerCount
    ? `${bundle.vehicle.ownerCount} ${bundle.vehicle.ownerCount === 1 ? "Owner" : "Owners"}`
    : "Not stated";

  return (
    <div className="space-y-5 pb-36">
      {/* Subtle non-blocking cancelled checkout notice */}
      {checkoutCancelled && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-[#E6E3DC] bg-white px-4 py-3 text-xs font-medium text-[#0B0C0F] shadow-xs"
        >
          <span>Checkout cancelled — your dossier is saved.</span>
          <button
            type="button"
            onClick={onDismissCancelled}
            aria-label="Dismiss notice"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F6F5F2] text-[#5C606B]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 1. Bring a Trailer-inspired Vehicle Dossier Spec Card */}
      <div className="overflow-hidden rounded-[24px] border border-[#E6E3DC] bg-white shadow-xs">
        <div className="relative h-52 w-full bg-[#14161C] sm:h-60">
          <img
            src={
              leadPhoto
                ? getPrivateStorageUrl(leadPhoto.objectPath)
                : "/images/rydsell-hero-car.png"
            }
            alt={vehicleTitle}
            className={`h-full w-full ${leadPhoto ? "object-cover" : "object-contain p-5"}`}
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/55 to-transparent" />
          <div className="absolute left-3.5 top-3.5">
            <span className="rydsell-mono inline-flex items-center rounded-full border border-white/15 bg-[#0B0C0F]/80 px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-white backdrop-blur-md">
              {sourceBadgeText}
            </span>
          </div>
        </div>

        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-1.5">
            {bundle.vehicle?.year && (
              <span className="rydsell-mono rounded-full bg-[#0B0C0F] px-2.5 py-0.5 text-[10px] font-semibold text-white">
                {bundle.vehicle.year}
              </span>
            )}
            {bundle.vehicle?.fuelType && (
              <span className="rounded-full bg-[#EFEDE8] px-2.5 py-0.5 text-[11px] font-semibold text-[#0B0C0F]">
                {bundle.vehicle.fuelType}
              </span>
            )}
            {bundle.vehicle?.countryCode && (
              <span className="rydsell-mono rounded-full bg-[#EFEDE8] px-2.5 py-0.5 text-[10px] font-semibold text-[#5C606B]">
                {bundle.vehicle.countryCode} MARKET
              </span>
            )}
          </div>

          <h1 className="rydsell-display mt-2.5 text-2xl font-bold text-[#0B0C0F] sm:text-3xl">
            {vehicleTitle}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-[#5C606B] sm:text-sm">
            {bundle.submission.previewData?.summary ||
              "Your personalized selling dossier and playbook preview are ready."}
          </p>

          {/* 2x3 JetBrains Mono Spec Grid */}
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[#E6E3DC] pt-4 sm:grid-cols-3">
            <div className="rounded-xl bg-[#F6F5F2] p-3">
              <div className="rydsell-mono text-[10px] uppercase tracking-wider text-[#5C606B]">
                MILEAGE
              </div>
              <div className="rydsell-mono mt-1 text-xs font-semibold text-[#0B0C0F]">
                {bundle.vehicle?.mileage
                  ? `${bundle.vehicle.mileage.toLocaleString()} ${bundle.vehicle.mileageUnit}`
                  : "Not stated"}
              </div>
            </div>

            <div className="rounded-xl bg-[#F6F5F2] p-3">
              <div className="rydsell-mono text-[10px] uppercase tracking-wider text-[#5C606B]">
                TITLE &amp; OWNERS
              </div>
              <div className="rydsell-mono mt-1 text-xs font-semibold text-[#0B0C0F]">
                {titleOwners}
              </div>
            </div>

            <div className="rounded-xl bg-[#F6F5F2] p-3">
              <div className="rydsell-mono text-[10px] uppercase tracking-wider text-[#5C606B]">
                TRANSMISSION
              </div>
              <div className="rydsell-mono mt-1 text-xs font-semibold text-[#0B0C0F]">
                {bundle.vehicle?.transmission || "Not stated"}
              </div>
            </div>

            <div className="rounded-xl bg-[#F6F5F2] p-3">
              <div className="rydsell-mono text-[10px] uppercase tracking-wider text-[#5C606B]">
                EXT / INTERIOR
              </div>
              <div className="rydsell-mono mt-1 truncate text-xs font-semibold text-[#0B0C0F]">
                {extInterior || "Not stated"}
              </div>
            </div>

            <div className="rounded-xl bg-[#F6F5F2] p-3">
              <div className="rydsell-mono text-[10px] uppercase tracking-wider text-[#5C606B]">
                TRIM / SPEC
              </div>
              <div className="rydsell-mono mt-1 truncate text-xs font-semibold text-[#0B0C0F]">
                {bundle.vehicle?.trim || bundle.vehicle?.fuelType || "Standard"}
              </div>
            </div>

            <div className="rounded-xl bg-[#F6F5F2] p-3">
              <div className="rydsell-mono text-[10px] uppercase tracking-wider text-[#5C606B]">
                OWNER TARGET ({localCurrency})
              </div>
              <div className="rydsell-mono mt-1 text-xs font-bold text-[#E85D2A]">
                {bundle.vehicle?.askingPriceCents
                  ? formatMoney(bundle.vehicle.askingPriceCents, localSymbol)
                  : "Flexible"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Free Highlights + Tangible $5 USD Playbook PDF Cover Preview (ABOVE FACT REVIEW) */}
      <div className="rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          {/* Miniature Dark PDF Cover Card */}
          <div className="relative flex w-full shrink-0 flex-col justify-between overflow-hidden rounded-2xl bg-[#0B0C0F] p-4 text-white shadow-lg sm:w-48">
            <div className="absolute inset-x-0 top-0 h-[3px] bg-[#E85D2A]" />
            <div className="flex items-center justify-between">
              <span className="rydsell-mono text-[9px] uppercase tracking-widest text-[#E85D2A]">
                RYDESELL PLAYBOOK
              </span>
              <FileText className="h-3.5 w-3.5 text-white/45" />
            </div>
            <div className="my-4">
              <div className="rydsell-display text-sm font-bold leading-snug text-white">
                {vehicleTitle}
              </div>
              <div className="mt-1 text-[10px] text-white/55">
                Private-Sale Strategy &amp; Scripts
              </div>
            </div>
            <div className="rydsell-mono border-t border-white/10 pt-2.5 text-[10px] font-medium text-white/75">
              12 pages · {playbookPriceUsd}
            </div>
          </div>

          {/* Concise Value Bullets + Direct Action */}
          <div className="flex-1">
            <span className="rydsell-mono text-[10px] font-semibold uppercase tracking-widest text-[#E85D2A]">
              {playbookOwned ? "Playbook Unlocked" : `Full Editorial PDF · ${playbookPriceUsd}`}
            </span>
            <h2 className="rydsell-display mt-1 text-xl font-bold text-[#0B0C0F]">
              {playbookOwned
                ? latestReport
                  ? "Your personalized Playbook PDF is ready"
                  : "Playbook generation needs retry"
                : `Unlock your personalized ${playbookPriceUsd} Playbook`}
            </h2>

            <ul className="mt-3 space-y-2 text-xs text-[#0B0C0F]">
              {[
                "Pricing bands & floor strategy",
                "High-trust listing structure",
                "Photo order & buyer scripts",
              ].map((bullet) => (
                <li key={bullet} className="flex items-center gap-2 font-medium">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#ECFDF3] text-[#15803D]">
                    <Check className="h-2.5 w-2.5" strokeWidth={3} />
                  </span>
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>

            <div className="mt-4">
              {playbookOwned && latestReport ? (
                <div className="flex flex-wrap gap-2.5">
                  <a
                    href={getReportDownloadUrl(latestReport.id)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0B0C0F] px-4 py-2.5 text-xs font-semibold text-white"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download Playbook PDF</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => onOpenCheckout("complete-selling-kit")}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#E6E3DC] bg-[#F6F5F2] px-4 py-2.5 text-xs font-semibold text-[#0B0C0F]"
                  >
                    Upgrade to Complete Kit ($5 USD credited)
                  </button>
                </div>
              ) : playbookOwned && failedReport ? (
                <button
                  type="button"
                  onClick={onOpenDashboard}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#B91C1C] px-4 py-2.5 text-xs font-semibold text-white"
                >
                  Open Dashboard to Retry Generation
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenCheckout("rydsell-playbook")}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#d6501f] sm:w-auto"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Unlock My Playbook — {playbookPriceUsd}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Free Preview Sample Listing Headline & Recommendations */}
        {bundle.submission.previewData && (
          <div className="mt-5 border-t border-[#E6E3DC] pt-5">
            <div className="rounded-2xl border border-[#E6E3DC] bg-[#F6F5F2] p-4">
              <span className="rydsell-mono text-[10px] font-semibold uppercase tracking-widest text-[#E85D2A]">
                Free Preview · Sample Listing Headline
              </span>
              <div className="rydsell-display mt-1.5 text-base font-bold text-[#0B0C0F] sm:text-lg">
                &ldquo;{bundle.submission.previewData.sampleHeadline}&rdquo;
              </div>
            </div>

            {bundle.submission.previewData.recommendations.length > 0 && (
              <div className="mt-4 space-y-2">
                <div className="rydsell-mono text-[10px] font-semibold uppercase tracking-wider text-[#5C606B]">
                  Personalized Preview Recommendations
                </div>
                {bundle.submission.previewData.recommendations.map((rec, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2.5 rounded-xl border border-[#E6E3DC] bg-[#F6F5F2]/70 p-3 text-xs leading-relaxed text-[#0B0C0F]"
                  >
                    <span className="rydsell-mono font-bold text-[#E85D2A]">
                      0{i + 1}
                    </span>
                    <span>{rec}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Collapsed Fact-Review Accordion (ONLY items needing confirmation by default) */}
      <div className="rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="rydsell-display text-lg font-bold text-[#0B0C0F]">
                {needsCheckFacts.length > 0
                  ? `${needsCheckFacts.length} ${
                      needsCheckFacts.length === 1 ? "detail needs" : "details need"
                    } your check`
                  : "All extracted details verified"}
              </h2>
              <span className="rydsell-mono inline-flex items-center rounded-full border border-[#BBF7D0] bg-[#ECFDF3] px-2.5 py-0.5 text-[10px] font-semibold text-[#15803D]">
                {verifiedFacts.length} Verified
              </span>
            </div>
            <p className="mt-1 text-xs text-[#5C606B]">
              AI observations are never presented as verified mechanical facts.
            </p>
          </div>

          {verifiedFacts.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAllFacts((v) => !v)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#E6E3DC] bg-[#F6F5F2] px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0F]"
            >
              <span>
                {showAllFacts
                  ? "Hide verified facts"
                  : `View all ${bundle.facts.length} facts`}
              </span>
              {showAllFacts ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>

        {displayedFacts.length === 0 ? (
          <div className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#ECFDF3] px-4 py-3 text-xs font-medium text-[#15803D]">
            Every vehicle detail is verified. Tap &ldquo;View all {bundle.facts.length} facts&rdquo; if you want to edit anything.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-[#E6E3DC]">
            {displayedFacts.map((fact) => {
              const highConfidence =
                typeof fact.confidence === "number" ? fact.confidence >= 0.8 : true;
              const sourcePill = getSourcePillLabel(fact.source);
              return (
                <div
                  key={fact.id}
                  className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-[#5C606B]">
                        {fact.fieldLabel}
                      </span>

                      {/* Trust Tag */}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          fact.trustState === "customer_confirmed"
                            ? "border-[#BBF7D0] bg-[#ECFDF3] text-[#15803D]"
                            : fact.trustState === "ai_observed"
                              ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                              : "border-[#CBD5E1] bg-[#F1F5F9] text-[#334155]"
                        }`}
                      >
                        {fact.trustState === "customer_confirmed"
                          ? "Customer-confirmed"
                          : fact.trustState === "ai_observed"
                            ? "AI-observed · Confirm"
                            : "Owner-reported"}
                      </span>

                      {/* Confidence Band */}
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#F6F5F2] px-2 py-0.5 text-[10px] font-medium text-[#5C606B]">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            highConfidence ? "bg-[#15803D]" : "bg-[#B45309]"
                          }`}
                        />
                        <span>{highConfidence ? "High" : "Needs check"}</span>
                      </span>

                      {/* Source Pill */}
                      <span className="rydsell-mono rounded-full border border-[#E6E3DC] bg-white px-2 py-0.5 text-[9.5px] font-medium uppercase text-[#5C606B]">
                        {sourcePill}
                      </span>
                    </div>

                    {editingFactId === fact.id ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <input
                          value={editingValue}
                          onChange={(e) => onChangeEditValue(e.target.value)}
                          className="min-h-[38px] flex-1 rounded-lg border border-black/20 px-3 py-1.5 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => void onSaveFactEdit(fact.id)}
                          className="min-h-[38px] rounded-lg bg-[#0B0C0F] px-3.5 py-1.5 text-xs font-semibold text-white"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={onCancelFactEdit}
                          className="min-h-[38px] rounded-lg border border-[#E6E3DC] px-3 py-1.5 text-xs font-semibold text-[#5C606B]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="mt-1 text-sm font-semibold text-[#0B0C0F]">
                        {fact.extractedValue}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {fact.trustState !== "customer_confirmed" && (
                      <button
                        type="button"
                        onClick={() => void onConfirmFact(fact.id)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-full bg-[#0B0C0F] px-3.5 py-1.5 text-xs font-semibold text-white"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Confirm</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onStartEditFact(fact.id, fact.extractedValue)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[#E6E3DC] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0F]"
                    >
                      <Edit3 className="h-3 w-3" />
                      <span>Edit detail</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Post-Purchase Upgrade Options (Active v1 USD products only) */}
      {playbookOwned && activeV1Upsells.length > 0 && (
        <div className="rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6">
          <h3 className="rydsell-display text-lg font-bold text-[#0B0C0F]">
            Upgrade Your Selling Kit (Pay Only the Difference)
          </h3>
          <p className="mt-1 text-xs text-[#5C606B]">
            Your prior USD purchases on this vehicle are automatically credited.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {activeV1Upsells.map((p) => {
              const owned = ownedSlugs.has(p.slug);
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-[#E6E3DC] p-4"
                >
                  <div>
                    <div className="text-sm font-bold text-[#0B0C0F]">{p.name}</div>
                    <div className="text-[11px] text-[#5C606B]">{p.tagline}</div>
                  </div>
                  <button
                    type="button"
                    disabled={owned}
                    onClick={() => onOpenCheckout(p.slug)}
                    className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold ${
                      owned
                        ? "bg-[#ECFDF3] text-[#15803D]"
                        : "bg-[#0B0C0F] text-white"
                    }`}
                  >
                    {owned ? "Owned" : formatUsd(p.priceCents)}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. Sticky Bottom Mobile CTA Bar */}
      <div
        className="fixed inset-x-0 bottom-0 z-50 border-t border-[#E6E3DC] bg-[#F6F5F2]/92 px-4 pt-3 backdrop-blur-md"
        style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto max-w-4xl">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-medium text-[#5C606B]">
              12-page personalized PDF · Instant unlock
            </span>
            <span className="rydsell-mono font-bold text-[#0B0C0F]">
              {playbookPriceUsd}
            </span>
          </div>

          {playbookOwned && latestReport ? (
            <a
              href={getReportDownloadUrl(latestReport.id)}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0B0C0F] px-5 text-sm font-semibold text-white shadow-md"
            >
              <Download className="h-4 w-4" />
              <span>Download Playbook PDF</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={() => onOpenCheckout("rydsell-playbook")}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#E85D2A] px-5 text-sm font-semibold text-white shadow-md transition hover:bg-[#d6501f]"
            >
              <span>Unlock My Playbook — {playbookPriceUsd}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

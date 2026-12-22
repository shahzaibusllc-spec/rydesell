import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  Image as ImageIcon,
  Link2,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  apiFetch,
  getListingPhotosZipUrl,
  getPrivateStorageUrl,
  type GeneratedListing,
  type ImageUpload,
  type MarketplaceVariant,
  type SharePage,
} from "@/lib/api";
import { trackEvent } from "@/lib/analytics";

const MAX_REGENERATIONS = 3;

const DEFAULT_US_MARKETPLACES = [
  "AutoTrader",
  "Cars.com",
  "Facebook Marketplace",
  "Craigslist",
  "Bring a Trailer",
];

interface ListingWriterPanelProps {
  listing: GeneratedListing;
  vehicleTitle: string;
  countryCode: string;
  marketplaces: string[];
  photos: ImageUpload[];
  sharePage?: SharePage | null;
  onListingUpdated: (updated: GeneratedListing) => void;
  onSharePageChanged?: () => void;
}

function orderPhotosForDisplay(photos: ImageUpload[], photoOrder: string[]): ImageUpload[] {
  if (!photoOrder || photoOrder.length === 0) return [...photos];
  const remaining = [...photos];
  const ordered: ImageUpload[] = [];

  for (const target of photoOrder) {
    const norm = target.toLowerCase().trim();
    if (!norm) continue;
    let idx = remaining.findIndex(
      (p) =>
        p.category.toLowerCase().trim() === norm ||
        (p.aiCategory ?? "").toLowerCase().trim() === norm,
    );
    if (idx === -1) {
      idx = remaining.findIndex(
        (p) =>
          p.category.toLowerCase().includes(norm) ||
          norm.includes(p.category.toLowerCase().trim()) ||
          (p.aiCategory ?? "").toLowerCase().includes(norm),
      );
    }
    if (idx >= 0) {
      const [picked] = remaining.splice(idx, 1);
      ordered.push(picked);
    }
  }
  return [...ordered, ...remaining];
}

export function ListingWriterPanel({
  listing,
  vehicleTitle,
  countryCode,
  marketplaces,
  photos,
  sharePage,
  onListingUpdated,
  onSharePageChanged,
}: ListingWriterPanelProps) {
  const effectiveMarketplaces = useMemo(() => {
    if (Array.isArray(marketplaces) && marketplaces.length > 0) return marketplaces;
    if (listing.marketplaceVariants && listing.marketplaceVariants.length > 0) {
      return listing.marketplaceVariants.map((v) => v.marketplace);
    }
    return DEFAULT_US_MARKETPLACES;
  }, [marketplaces, listing.marketplaceVariants]);

  // Editable local state synced from listing prop
  const [title, setTitle] = useState(listing.title);
  const [longDescription, setLongDescription] = useState(listing.longDescription);
  const [shortDescription, setShortDescription] = useState(listing.shortDescription);
  const [featureBullets, setFeatureBullets] = useState<string[]>(listing.featureBullets ?? []);
  const [socialCaptions, setSocialCaptions] = useState<string[]>(listing.socialCaptions ?? []);
  const [buyerFaq, setBuyerFaq] = useState<{ q: string; a: string }[]>(listing.buyerFaq ?? []);
  const [variants, setVariants] = useState<MarketplaceVariant[]>(
    listing.marketplaceVariants ?? [],
  );

  const [activeMarketplace, setActiveMarketplace] = useState<string>(
    effectiveMarketplaces[0] ?? "AutoTrader",
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Share Page controls state
  const [showShareBuilder, setShowShareBuilder] = useState(false);
  const [selectedSharePhotoIds, setSelectedSharePhotoIds] = useState<number[]>(() =>
    photos.map((p) => p.id),
  );
  const [shareConsent, setShareConsent] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedSharePhotoIds(
      sharePage?.selectedPhotoIds?.length
        ? sharePage.selectedPhotoIds
        : photos.map((p) => p.id),
    );
  }, [photos, sharePage?.id]);

  const toggleSharePhoto = (photoId: number) => {
    setSelectedSharePhotoIds((prev) =>
      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId],
    );
  };

  const handlePublishSharePage = async () => {
    if (!shareConsent) {
      setShareError("Please check the consent box before publishing your share page.");
      return;
    }
    setShareBusy(true);
    setShareError(null);
    try {
      await apiFetch(`/listings/${listing.id}/share`, {
        method: "POST",
        body: JSON.stringify({
          selectedPhotoIds: selectedSharePhotoIds,
          consentConfirmed: true,
        }),
      });
      trackEvent("share_page_published", {
        selected_photo_count: selectedSharePhotoIds.length,
        republished: Boolean(sharePage),
      });
      setShowShareBuilder(false);
      setShareConsent(false);
      onSharePageChanged?.();
    } catch (err) {
      setShareError(err instanceof Error ? err.message : "Could not publish share page.");
    } finally {
      setShareBusy(false);
    }
  };

  const handleUnpublishSharePage = async () => {
    if (!sharePage) return;
    setShareBusy(true);
    setShareError(null);
    try {
      await apiFetch(`/share-pages/${sharePage.id}/unpublish`, { method: "PATCH" });
      trackEvent("share_page_unpublished");
      onSharePageChanged?.();
    } catch (err) {
      setShareError(err instanceof Error ? err.message : "Could not unpublish share page.");
    } finally {
      setShareBusy(false);
    }
  };

  const handleDeleteSharePage = async () => {
    if (!sharePage) return;
    setShareBusy(true);
    setShareError(null);
    try {
      await apiFetch(`/share-pages/${sharePage.id}`, { method: "DELETE" });
      setShowShareBuilder(false);
      onSharePageChanged?.();
    } catch (err) {
      setShareError(err instanceof Error ? err.message : "Could not delete share page.");
    } finally {
      setShareBusy(false);
    }
  };

  const basePathPrefix = import.meta.env.BASE_URL.replace(/\/$/, "");
  const shareUrl =
    sharePage && typeof window !== "undefined"
      ? `${window.location.origin}${basePathPrefix}/car/${sharePage.slug}`
      : sharePage
        ? `/car/${sharePage.slug}`
        : "";

  // Sync if listing is regenerated or reloaded externally
  useEffect(() => {
    setTitle(listing.title);
    setLongDescription(listing.longDescription);
    setShortDescription(listing.shortDescription);
    setFeatureBullets(listing.featureBullets ?? []);
    setSocialCaptions(listing.socialCaptions ?? []);
    setBuyerFaq(listing.buyerFaq ?? []);
    setVariants(listing.marketplaceVariants ?? []);
    setDirty(false);
  }, [listing]);

  useEffect(() => {
    if (
      effectiveMarketplaces.length > 0 &&
      !effectiveMarketplaces.includes(activeMarketplace)
    ) {
      setActiveMarketplace(effectiveMarketplaces[0]);
    }
  }, [effectiveMarketplaces, activeMarketplace]);

  const copyText = (key: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const activeVariant = useMemo(() => {
    const found = variants.find(
      (v) => v.marketplace.toLowerCase().trim() === activeMarketplace.toLowerCase().trim(),
    );
    if (found) return found;
    return {
      marketplace: activeMarketplace,
      title,
      description: longDescription,
      tone: "Tailored private-party copy",
      titleCharLimit: 90,
      descriptionCharLimit: 2500,
    };
  }, [variants, activeMarketplace, title, longDescription]);

  const updateActiveVariant = (field: "title" | "description", value: string) => {
    setVariants((prev) => {
      const idx = prev.findIndex(
        (v) => v.marketplace.toLowerCase().trim() === activeMarketplace.toLowerCase().trim(),
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], [field]: value };
        return next;
      }
      return [
        ...prev,
        {
          ...activeVariant,
          [field]: value,
        },
      ];
    });
    setDirty(true);
    setSavedNotice(false);
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(false);
    try {
      const res = await apiFetch<{ listing: GeneratedListing }>(`/listings/${listing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title,
          longDescription,
          shortDescription,
          featureBullets,
          socialCaptions,
          buyerFaq,
          marketplaceVariants: variants,
        }),
      });
      onListingUpdated(res.listing);
      trackEvent("listing_saved", {
        marketplace_count: res.listing.marketplaceVariants?.length ?? 0,
      });
      setDirty(false);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2400);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save edits.");
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    if ((listing.regenerationCount ?? 0) >= MAX_REGENERATIONS) return;
    setRegenerating(true);
    setErrorMsg(null);
    setSavedNotice(false);
    try {
      const res = await apiFetch<{ listing: GeneratedListing }>(
        `/listings/${listing.id}/regenerate`,
        { method: "POST" },
      );
      onListingUpdated(res.listing);
      trackEvent("listing_regenerated", {
        regeneration_count: res.listing.regenerationCount ?? 0,
      });
      setDirty(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Regeneration failed.");
    } finally {
      setRegenerating(false);
    }
  };

  const remainingRegens = Math.max(0, MAX_REGENERATIONS - (listing.regenerationCount ?? 0));
  const orderedPhotos = useMemo(
    () => orderPhotosForDisplay(photos, listing.photoOrder ?? []),
    [photos, listing.photoOrder],
  );

  const CopyButton = ({
    id,
    text,
    label = "Copy",
  }: {
    id: string;
    text: string;
    label?: string;
  }) => {
    const isCopied = copiedKey === id;
    return (
      <button
        type="button"
        onClick={() => copyText(id, text)}
        className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
          isCopied
            ? "bg-[#ECFDF3] text-[#15803D]"
            : "bg-[#F6F5F2] text-[#0B0C0F] hover:bg-[#EFEDE8]"
        }`}
      >
        {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        <span>{isCopied ? "Copied" : label}</span>
      </button>
    );
  };

  return (
    <div className="rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6">
      {/* Header Bar */}
      <div className="flex flex-col justify-between gap-3 border-b border-[#E6E3DC] pb-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rydsell-mono text-[10px] font-bold uppercase tracking-widest text-[#E85D2A]">
              Listing Writer · Order #{listing.orderId} · {countryCode} Market
            </span>
            {dirty && (
              <span className="rounded-full bg-[#FFFBEB] px-2.5 py-0.5 text-[10px] font-semibold text-[#B45309]">
                Unsaved edits
              </span>
            )}
            {savedNotice && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-[10px] font-semibold text-[#15803D]">
                <Check className="h-3 w-3" />
                Saved
              </span>
            )}
          </div>
          <h3 className="rydsell-display mt-1 text-xl font-bold text-[#0B0C0F]">
            {vehicleTitle}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving || !dirty}
            onClick={handleSave}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0B0C0F] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#23252C] disabled:opacity-45"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5 text-[#E85D2A]" />
            )}
            <span>{saving ? "Saving..." : "Save Edits"}</span>
          </button>

          <button
            type="button"
            disabled={regenerating || remainingRegens <= 0}
            onClick={handleRegenerate}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E6E3DC] bg-[#F6F5F2] px-4 py-2 text-xs font-semibold text-[#0B0C0F] transition hover:bg-[#EFEDE8] disabled:opacity-45"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? "animate-spin" : ""}`} />
            <span>
              {regenerating
                ? "Regenerating..."
                : remainingRegens > 0
                  ? `Regenerate (${remainingRegens} left)`
                  : "0/3 left"}
            </span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* ==================== MARKETPLACE TABS ==================== */}
      <section className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-[#E85D2A]" />
            <h4 className="rydsell-display text-sm font-bold text-[#0B0C0F]">
              Marketplace Versions ({countryCode})
            </h4>
          </div>
          <span className="text-[11px] text-[#5C606B]">
            Tailored to each site&apos;s character limits &amp; tone · Verified facts only
          </span>
        </div>

        <div className="rydsell-no-scrollbar mt-3 flex gap-1.5 overflow-x-auto pb-1">
          {effectiveMarketplaces.map((mp) => {
            const isActive = mp === activeMarketplace;
            return (
              <button
                key={mp}
                type="button"
                onClick={() => setActiveMarketplace(mp)}
                className={`min-h-[40px] shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                  isActive
                    ? "bg-[#0B0C0F] text-white"
                    : "bg-[#F6F5F2] text-[#5C606B] hover:bg-[#EFEDE8] hover:text-[#0B0C0F]"
                }`}
              >
                {mp}
              </button>
            );
          })}
        </div>

        <div className="mt-3 rounded-2xl border border-[#E6E3DC] bg-[#FAF9F6] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-[#EFEDE8] px-2.5 py-1 text-[11px] font-semibold text-[#0B0C0F]">
              Tone: {activeVariant.tone}
            </span>
            <CopyButton
              id={`mp-full-${listing.id}-${activeMarketplace}`}
              text={`${activeVariant.title}\n\n${activeVariant.description}`}
              label={`Copy ${activeMarketplace} Ad`}
            />
          </div>

          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#0B0C0F]">
                {activeMarketplace} Title
              </label>
              <div className="flex items-center gap-2">
                <span
                  className={`rydsell-mono text-[11px] ${
                    activeVariant.title.length > activeVariant.titleCharLimit
                      ? "font-bold text-[#B91C1C]"
                      : "text-[#5C606B]"
                  }`}
                >
                  {activeVariant.title.length} / {activeVariant.titleCharLimit} chars
                </span>
                <CopyButton
                  id={`mp-title-${listing.id}-${activeMarketplace}`}
                  text={activeVariant.title}
                />
              </div>
            </div>
            <input
              type="text"
              value={activeVariant.title}
              onChange={(e) => updateActiveVariant("title", e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[#E6E3DC] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
            />
          </div>

          <div className="mt-3.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#0B0C0F]">
                {activeMarketplace} Description
              </label>
              <div className="flex items-center gap-2">
                <span
                  className={`rydsell-mono text-[11px] ${
                    activeVariant.description.length > activeVariant.descriptionCharLimit
                      ? "font-bold text-[#B91C1C]"
                      : "text-[#5C606B]"
                  }`}
                >
                  {activeVariant.description.length} / {activeVariant.descriptionCharLimit} chars
                </span>
                <CopyButton
                  id={`mp-desc-${listing.id}-${activeMarketplace}`}
                  text={activeVariant.description}
                />
              </div>
            </div>
            <textarea
              rows={6}
              value={activeVariant.description}
              onChange={(e) => updateActiveVariant("description", e.target.value)}
              className="w-full rounded-xl border border-[#E6E3DC] bg-white px-3.5 py-3 text-xs leading-relaxed text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* ==================== MASTER LISTING PIECES (EACH WITH COPY BUTTON) ==================== */}
      <section className="mt-6 space-y-4">
        <h4 className="rydsell-display text-sm font-bold text-[#0B0C0F]">
          Master Listing Kit (Edit &amp; Copy Any Piece)
        </h4>

        {/* 1. Headline / Title */}
        <div className="rounded-2xl border border-[#E6E3DC] bg-white p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-[#0B0C0F]">1. Headline / Title</label>
            <CopyButton id={`title-${listing.id}`} text={title} />
          </div>
          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
              setSavedNotice(false);
            }}
            className="min-h-[44px] w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 py-2.5 text-sm font-semibold text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
          />
        </div>

        {/* 2. Full Description */}
        <div className="rounded-2xl border border-[#E6E3DC] bg-white p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-[#0B0C0F]">2. Full Description</label>
            <CopyButton id={`long-${listing.id}`} text={longDescription} />
          </div>
          <textarea
            rows={6}
            value={longDescription}
            onChange={(e) => {
              setLongDescription(e.target.value);
              setDirty(true);
              setSavedNotice(false);
            }}
            className="w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 py-3 text-xs leading-relaxed text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
          />
        </div>

        {/* 3. Short Description */}
        <div className="rounded-2xl border border-[#E6E3DC] bg-white p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-[#0B0C0F]">3. Short Description</label>
            <CopyButton id={`short-${listing.id}`} text={shortDescription} />
          </div>
          <textarea
            rows={3}
            value={shortDescription}
            onChange={(e) => {
              setShortDescription(e.target.value);
              setDirty(true);
              setSavedNotice(false);
            }}
            className="w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 py-2.5 text-xs leading-relaxed text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
          />
        </div>

        {/* 4. Feature Bullets */}
        <div className="rounded-2xl border border-[#E6E3DC] bg-white p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-[#0B0C0F]">
              4. Feature Bullets ({featureBullets.length})
            </label>
            <CopyButton
              id={`bullets-${listing.id}`}
              text={featureBullets.map((b) => `• ${b}`).join("\n")}
              label="Copy Bullets"
            />
          </div>
          <textarea
            rows={Math.max(4, featureBullets.length + 1)}
            value={featureBullets.join("\n")}
            onChange={(e) => {
              setFeatureBullets(e.target.value.split("\n"));
              setDirty(true);
              setSavedNotice(false);
            }}
            placeholder="One bullet per line..."
            className="w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 py-2.5 text-xs leading-relaxed text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
          />
        </div>

        {/* 5. Social Media Captions */}
        <div className="rounded-2xl border border-[#E6E3DC] bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0B0C0F]">
              5. Social Media Captions ({socialCaptions.length})
            </span>
            <CopyButton
              id={`social-all-${listing.id}`}
              text={socialCaptions.join("\n\n---\n\n")}
              label="Copy All Captions"
            />
          </div>
          <div className="space-y-3">
            {socialCaptions.map((caption, idx) => (
              <div key={idx} className="rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="rydsell-mono text-[10px] font-semibold uppercase text-[#5C606B]">
                    Caption #{idx + 1}
                  </span>
                  <CopyButton
                    id={`social-${listing.id}-${idx}`}
                    text={caption}
                  />
                </div>
                <textarea
                  rows={3}
                  value={caption}
                  onChange={(e) => {
                    const next = [...socialCaptions];
                    next[idx] = e.target.value;
                    setSocialCaptions(next);
                    setDirty(true);
                    setSavedNotice(false);
                  }}
                  className="w-full rounded-lg border border-[#E6E3DC] bg-white px-3 py-2 text-xs leading-relaxed text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
                />
              </div>
            ))}
          </div>
        </div>

        {/* 6. Buyer FAQ */}
        <div className="rounded-2xl border border-[#E6E3DC] bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0B0C0F]">
              6. Buyer FAQ ({buyerFaq.length})
            </span>
            <CopyButton
              id={`faq-all-${listing.id}`}
              text={buyerFaq.map((item) => `Q: ${item.q}\nA: ${item.a}`).join("\n\n")}
              label="Copy All FAQ"
            />
          </div>
          <div className="space-y-3">
            {buyerFaq.map((item, idx) => (
              <div key={idx} className="rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="rydsell-mono text-[10px] font-semibold uppercase text-[#5C606B]">
                    Q&amp;A #{idx + 1}
                  </span>
                  <CopyButton
                    id={`faq-${listing.id}-${idx}`}
                    text={`Q: ${item.q}\nA: ${item.a}`}
                  />
                </div>
                <input
                  type="text"
                  value={item.q}
                  onChange={(e) => {
                    const next = [...buyerFaq];
                    next[idx] = { ...next[idx], q: e.target.value };
                    setBuyerFaq(next);
                    setDirty(true);
                    setSavedNotice(false);
                  }}
                  placeholder="Buyer question"
                  className="mb-2 min-h-[38px] w-full rounded-lg border border-[#E6E3DC] bg-white px-3 py-1.5 text-xs font-semibold text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
                />
                <textarea
                  rows={2}
                  value={item.a}
                  onChange={(e) => {
                    const next = [...buyerFaq];
                    next[idx] = { ...next[idx], a: e.target.value };
                    setBuyerFaq(next);
                    setDirty(true);
                    setSavedNotice(false);
                  }}
                  placeholder="Verified seller response"
                  className="w-full rounded-lg border border-[#E6E3DC] bg-white px-3 py-2 text-xs leading-relaxed text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
                />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== RECOMMENDED PHOTO ORDER & ZIP DOWNLOAD ==================== */}
      <section className="mt-6 rounded-2xl border border-[#E6E3DC] bg-[#FAF9F6] p-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-1.5">
              <ImageIcon className="h-4 w-4 text-[#E85D2A]" />
              <h4 className="rydsell-display text-sm font-bold text-[#0B0C0F]">
                Recommended Photo Order
              </h4>
            </div>
            <p className="mt-0.5 text-[11px] text-[#5C606B]">
              Upload photos in this sequence to maximize buyer clicks and trust.
            </p>
          </div>

          {orderedPhotos.length > 0 ? (
            <a
              href={getListingPhotosZipUrl(listing.id)}
              download
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#d6501f]"
            >
              <Download className="h-4 w-4" />
              <span>Download photos in this order</span>
            </a>
          ) : (
            <span className="text-[11px] font-medium text-[#5C606B]">
              Upload photos in intake to enable ZIP download
            </span>
          )}
        </div>

        {orderedPhotos.length > 0 ? (
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
            {orderedPhotos.map((photo, idx) => (
              <div
                key={photo.id}
                className="overflow-hidden rounded-xl border border-[#E6E3DC] bg-white"
              >
                <div className="relative aspect-[4/3] bg-[#EFEDE8]">
                  <img
                    src={getPrivateStorageUrl(photo.objectPath)}
                    alt={`${photo.category} photo #${idx + 1}`}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  <span className="rydsell-mono absolute left-1.5 top-1.5 rounded-md bg-[#0B0C0F]/85 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    #{idx + 1}
                  </span>
                </div>
                <div className="truncate px-2 py-1.5 text-[11px] font-semibold text-[#0B0C0F]">
                  {photo.category || photo.aiCategory || "Photo"}
                </div>
              </div>
            ))}
          </div>
        ) : (
          listing.photoOrder &&
          listing.photoOrder.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {listing.photoOrder.map((cat, idx) => (
                <span
                  key={`${cat}-${idx}`}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E6E3DC] bg-white px-3 py-1 text-[11px] font-semibold text-[#0B0C0F]"
                >
                  <span className="rydsell-mono text-[#E85D2A]">#{idx + 1}</span>
                  <span>{cat}</span>
                </span>
              ))}
            </div>
          )
        )}
      </section>

      {/* ==================== PUBLIC SHARE PAGE CONTROLS ==================== */}
      <section className="mt-6 rounded-2xl border border-[#E6E3DC] bg-white p-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Link2 className="h-4 w-4 text-[#E85D2A]" />
              <h4 className="rydsell-display text-sm font-bold text-[#0B0C0F]">
                Unlisted Public Share Page
              </h4>
              {sharePage && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                    sharePage.status === "published"
                      ? "bg-[#ECFDF3] text-[#15803D]"
                      : sharePage.status === "taken_down"
                        ? "bg-red-100 text-[#B91C1C]"
                        : "bg-[#EFEDE8] text-[#5C606B]"
                  }`}
                >
                  {sharePage.status === "published"
                    ? "Published"
                    : sharePage.status === "taken_down"
                      ? "Taken Down by Admin"
                      : "Unpublished"}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[#5C606B]">
              Share a clean, EXIF-stripped link for Facebook Marketplace, Craigslist, or text messages. Unlisted (`noindex`) by default.
            </p>
          </div>

          {!sharePage && !showShareBuilder && (
            <button
              type="button"
              onClick={() => setShowShareBuilder(true)}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0B0C0F] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#23252C]"
            >
              <Link2 className="h-3.5 w-3.5 text-[#E85D2A]" />
              <span>Create Share Link</span>
            </button>
          )}
        </div>

        {shareError && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{shareError}</span>
          </div>
        )}

        {/* Existing Share Page Controls */}
        {sharePage && (
          <div className="mt-4 rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] p-3.5">
            {sharePage.status === "taken_down" && sharePage.takedownReason && (
              <div className="mb-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                <strong>Takedown reason:</strong> {sharePage.takedownReason}
              </div>
            )}

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                readOnly
                value={shareUrl}
                className="rydsell-mono min-h-[40px] flex-1 rounded-xl border border-[#E6E3DC] bg-white px-3 text-xs text-[#0B0C0F]"
              />
              <div className="flex flex-wrap gap-2">
                <CopyButton
                  id={`share-url-${sharePage.id}`}
                  text={shareUrl}
                  label="Copy Link"
                />
                {sharePage.status === "published" && (
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#0B0C0F] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#23252C]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open Public Page</span>
                  </a>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#E6E3DC] pt-3">
              {sharePage.status === "published" && (
                <button
                  type="button"
                  disabled={shareBusy}
                  onClick={handleUnpublishSharePage}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#E6E3DC] bg-white px-3 py-1.5 text-xs font-semibold text-[#0B0C0F] hover:bg-[#EFEDE8] disabled:opacity-50"
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>Unpublish</span>
                </button>
              )}
              {sharePage.status === "unpublished" && (
                <button
                  type="button"
                  disabled={shareBusy}
                  onClick={() => setShowShareBuilder((v) => !v)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#E85D2A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#d6501f] disabled:opacity-50"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{showShareBuilder ? "Close" : "Republish Share Page"}</span>
                </button>
              )}
              <button
                type="button"
                disabled={shareBusy}
                onClick={handleDeleteSharePage}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#FEF2F2] px-3 py-1.5 text-xs font-semibold text-[#B91C1C] hover:bg-red-100 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        )}

        {/* Photo Picker + Privacy Consent Builder */}
        {showShareBuilder && (
          <div className="mt-4 rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] p-4">
            <div className="flex items-start gap-2 rounded-xl border border-[#BBF7D0] bg-[#ECFDF3] p-3 text-xs text-[#166534]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" />
              <span>
                <strong>Privacy Protection:</strong> All EXIF/GPS metadata is stripped from public copies while originals stay private. Only customer-confirmed facts and city-level location are shown — never your email, phone, full VIN, licence plate, or exact address.
              </span>
            </div>

            {orderedPhotos.length > 0 && (
              <div className="mt-4">
                <div className="mb-2 text-xs font-bold text-[#0B0C0F]">
                  Select photos to include ({selectedSharePhotoIds.length} of {orderedPhotos.length})
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {orderedPhotos.map((photo) => {
                    const checked = selectedSharePhotoIds.includes(photo.id);
                    return (
                      <label
                        key={photo.id}
                        className={`cursor-pointer overflow-hidden rounded-xl border-2 bg-white transition ${
                          checked ? "border-[#E85D2A]" : "border-[#E6E3DC] opacity-65"
                        }`}
                      >
                        <div className="relative aspect-[4/3] bg-[#EFEDE8]">
                          <img
                            src={getPrivateStorageUrl(photo.objectPath)}
                            alt={photo.category}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSharePhoto(photo.id)}
                            className="absolute right-2 top-2 h-4 w-4 accent-[#E85D2A]"
                          />
                        </div>
                        <div className="truncate px-2 py-1 text-[11px] font-semibold text-[#0B0C0F]">
                          {photo.category || "Photo"}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs text-[#0B0C0F]">
              <input
                type="checkbox"
                checked={shareConsent}
                onChange={(e) => {
                  setShareConsent(e.target.checked);
                  if (shareError) setShareError(null);
                }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#E85D2A]"
              />
              <span>
                I confirm I want to publish these selected photos and verified listing details on an unlisted public link.
              </span>
            </label>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={shareBusy || !shareConsent}
                onClick={handlePublishSharePage}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#E85D2A] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#d6501f] disabled:opacity-50"
              >
                {shareBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Link2 className="h-4 w-4" />
                )}
                <span>{shareBusy ? "Publishing..." : "Publish Share Page"}</span>
              </button>
              <button
                type="button"
                disabled={shareBusy}
                onClick={() => setShowShareBuilder(false)}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[#E6E3DC] bg-white px-4 py-2 text-xs font-semibold text-[#5C606B]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

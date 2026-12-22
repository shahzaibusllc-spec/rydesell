import React, { useState } from "react";
import { useRoute, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MapPin,
  Send,
  ShieldCheck,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";

interface PublicShareData {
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

export function PublicSharePage() {
  const [, params] = useRoute("/car/:slug");
  const slug = params?.slug ?? "";

  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [offerAmount, setOfferAmount] = useState("");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState(""); // hidden honeypot
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const { data, isLoading, isError } = useQuery<PublicShareData>({
    queryKey: ["public-car", slug],
    queryFn: () => apiFetch<PublicShareData>(`/public/car/${encodeURIComponent(slug)}`),
    enabled: Boolean(slug),
    retry: false,
  });

  const handleInquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!buyerName.trim()) {
      setSubmitError("Please enter your name.");
      return;
    }
    if (!buyerEmail.trim() && !buyerPhone.trim()) {
      setSubmitError("Please provide an email address or a phone number so the seller can reply.");
      return;
    }
    if (!message.trim()) {
      setSubmitError("Please enter a short message for the seller.");
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch<{ ok: boolean; inquiryId?: number }>(
        `/public/car/${encodeURIComponent(slug)}/inquiries`,
        {
          method: "POST",
          body: JSON.stringify({
            buyerName: buyerName.trim(),
            buyerEmail: buyerEmail.trim() || undefined,
            buyerPhone: buyerPhone.trim() || undefined,
            offerAmount: offerAmount.trim() || undefined,
            message: message.trim(),
            website,
          }),
        },
      );
      trackEvent("buyer_inquiry_submitted", {
        has_offer: Boolean(offerAmount.trim()),
        contact_method: buyerEmail.trim() ? "email" : "phone",
      });
      setSubmitted(true);
      setBuyerName("");
      setBuyerEmail("");
      setBuyerPhone("");
      setOfferAmount("");
      setMessage("");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not send inquiry.");
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#E85D2A]" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center sm:px-6">
        <div className="rounded-[26px] border border-[#E6E3DC] bg-white p-8 shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F6F5F2] text-[#5C606B]">
            <AlertCircle className="h-6 w-6" />
          </div>
          <h1 className="rydsell-display mt-4 text-2xl font-bold text-[#0B0C0F]">
            This listing is no longer available
          </h1>
          <p className="mt-2 text-sm text-[#5C606B]">
            The seller may have unpublished or removed this private vehicle page.
          </p>
          <Link
            href="/"
            className="mt-6 inline-flex min-h-[46px] items-center justify-center rounded-2xl bg-[#0B0C0F] px-6 text-xs font-semibold text-white hover:bg-[#23252C]"
          >
            Explore RydeSell
          </Link>
        </div>
      </main>
    );
  }

  const photos = data.photos ?? [];
  const currentPhoto = photos[activePhotoIdx] ?? photos[0] ?? null;
  const formattedPrice =
    typeof data.priceCents === "number" && data.priceCents > 0
      ? `${data.currencySymbol}${Math.round(data.priceCents / 100).toLocaleString()} ${data.currency}`
      : null;

  const basePathPrefix = import.meta.env.BASE_URL.replace(/\/$/, "");
  const resolvePhotoUrl = (url: string) =>
    url.startsWith("http") ? url : `${basePathPrefix}${url}`;

  return (
    <main className="mx-auto max-w-4xl px-4 pb-20 pt-6 sm:px-6 sm:pt-10">
      {/* Header Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rydsell-mono rounded-full bg-[#0B0C0F] px-3 py-1 text-[10px] font-semibold uppercase tracking-widest text-white">
            Private Owner Listing
          </span>
          {data.city && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E6E3DC] bg-white px-3 py-1 text-xs font-semibold text-[#0B0C0F]">
              <MapPin className="h-3.5 w-3.5 text-[#E85D2A]" />
              <span>{data.city}</span>
            </span>
          )}
        </div>
        <span className="text-[11px] font-medium text-[#5C606B]">
          Prepared with RydeSell
        </span>
      </div>

      {/* Title & Asking Price */}
      <div className="mt-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="rydsell-display text-2xl font-bold tracking-tight text-[#0B0C0F] sm:text-3xl">
            {data.title}
          </h1>
          <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-[#5C606B]">
            {data.vehicle.mileage != null && (
              <span>
                {data.vehicle.mileage.toLocaleString()} {data.vehicle.mileageUnit}
              </span>
            )}
            {data.vehicle.transmission && <span>· {data.vehicle.transmission}</span>}
            {data.vehicle.fuelType && <span>· {data.vehicle.fuelType}</span>}
            {data.vehicle.exteriorColor && <span>· {data.vehicle.exteriorColor}</span>}
          </div>
        </div>
        {formattedPrice && (
          <div className="shrink-0 rounded-2xl border border-[#E6E3DC] bg-white px-4 py-2.5 text-left sm:text-right">
            <div className="rydsell-mono text-[10px] font-semibold uppercase tracking-wider text-[#5C606B]">
              Asking Price
            </div>
            <div className="rydsell-display text-2xl font-bold text-[#0B0C0F]">
              {formattedPrice}
            </div>
          </div>
        )}
      </div>

      {/* Photo Gallery */}
      {currentPhoto && (
        <section className="mt-5 overflow-hidden rounded-[26px] border border-[#E6E3DC] bg-white shadow-xs">
          <div className="relative aspect-[16/10] w-full bg-[#0B0C0F]">
            <img
              src={resolvePhotoUrl(currentPhoto.url)}
              alt={`${data.title} — ${currentPhoto.category}`}
              className="h-full w-full object-contain"
            />
            <span className="rydsell-mono absolute bottom-3 left-3 rounded-full bg-[#0B0C0F]/80 px-3 py-1 text-[11px] font-semibold text-white">
              {activePhotoIdx + 1} / {photos.length} · {currentPhoto.category}
            </span>
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Previous photo"
                  onClick={() =>
                    setActivePhotoIdx((i) => (i - 1 + photos.length) % photos.length)
                  }
                  className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-[#0B0C0F]/75 text-white transition hover:bg-[#0B0C0F]"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  aria-label="Next photo"
                  onClick={() => setActivePhotoIdx((i) => (i + 1) % photos.length)}
                  className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-[#0B0C0F]/75 text-white transition hover:bg-[#0B0C0F]"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            )}
          </div>

          {photos.length > 1 && (
            <div className="rydsell-no-scrollbar flex gap-2 overflow-x-auto p-3">
              {photos.map((photo, idx) => (
                <button
                  key={`${photo.url}-${idx}`}
                  type="button"
                  onClick={() => setActivePhotoIdx(idx)}
                  className={`relative h-16 w-24 shrink-0 overflow-hidden rounded-xl border-2 transition ${
                    idx === activePhotoIdx
                      ? "border-[#E85D2A]"
                      : "border-transparent opacity-70 hover:opacity-100"
                  }`}
                >
                  <img
                    src={resolvePhotoUrl(photo.url)}
                    alt={photo.category}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Main Content Grid */}
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Verified Vehicle Facts (customer_confirmed ONLY) */}
          {data.keyFacts.length > 0 && (
            <section className="rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#15803D]" />
                <h2 className="rydsell-display text-base font-bold text-[#0B0C0F]">
                  Verified Vehicle Facts
                </h2>
              </div>
              <p className="mt-1 text-[11px] text-[#5C606B]">
                Explicitly confirmed by the private owner.
              </p>
              <dl className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {data.keyFacts.map((fact, idx) => (
                  <div
                    key={`${fact.fieldLabel}-${idx}`}
                    className="rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 py-2.5"
                  >
                    <dt className="text-[11px] font-medium text-[#5C606B]">
                      {fact.fieldLabel}
                    </dt>
                    <dd className="mt-0.5 text-xs font-bold text-[#0B0C0F]">
                      {fact.extractedValue}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {/* Description */}
          <section className="rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6">
            <h2 className="rydsell-display text-base font-bold text-[#0B0C0F]">
              About This Vehicle
            </h2>
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[#2C2F36]">
              {data.description}
            </p>

            {data.featureBullets.length > 0 && (
              <div className="mt-5 border-t border-[#E6E3DC] pt-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#5C606B]">
                  Highlights
                </h3>
                <ul className="mt-2.5 space-y-1.5 text-sm text-[#0B0C0F]">
                  {data.featureBullets.map((bullet, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#E85D2A]" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Buyer FAQ */}
          {data.buyerFaq.length > 0 && (
            <section className="rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6">
              <h2 className="rydsell-display text-base font-bold text-[#0B0C0F]">
                Common Buyer Questions
              </h2>
              <div className="mt-3 space-y-3">
                {data.buyerFaq.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] p-3.5"
                  >
                    <div className="text-xs font-bold text-[#0B0C0F]">{item.q}</div>
                    <p className="mt-1 text-xs leading-relaxed text-[#5C606B]">
                      {item.a}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Buyer Inquiry Form */}
        <aside className="lg:col-span-1">
          <div className="sticky top-6 rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs">
            <span className="rydsell-mono text-[10px] font-bold uppercase tracking-widest text-[#E85D2A]">
              Direct Private Inquiry
            </span>
            <h2 className="rydsell-display mt-1 text-lg font-bold text-[#0B0C0F]">
              Message the Seller
            </h2>
            <p className="mt-1 text-xs text-[#5C606B]">
              Ask a question, arrange a viewing, or submit an offer. Your message goes directly to the owner.
            </p>

            {submitted ? (
              <div className="mt-4 rounded-2xl border border-[#BBF7D0] bg-[#ECFDF3] p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-[#15803D]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Inquiry sent!</span>
                </div>
                <p className="mt-1 text-xs text-[#166534]">
                  The seller has been notified and will reach out using the contact details you shared.
                </p>
                <button
                  type="button"
                  onClick={() => setSubmitted(false)}
                  className="mt-3 text-xs font-semibold text-[#0B0C0F] underline underline-offset-4"
                >
                  Send another message
                </button>
              </div>
            ) : (
              <form onSubmit={handleInquirySubmit} noValidate className="mt-4 space-y-3">
                {/* Hidden honeypot field */}
                <div
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: "-9999px",
                    width: "1px",
                    height: "1px",
                    overflow: "hidden",
                  }}
                >
                  <label htmlFor="inquiry-website">Website</label>
                  <input
                    id="inquiry-website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0B0C0F]">
                    Your Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={buyerName}
                    onChange={(e) => setBuyerName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="min-h-[44px] w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 text-sm text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0B0C0F]">
                    Email (or Phone below)
                  </label>
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={buyerEmail}
                    onChange={(e) => setBuyerEmail(e.target.value)}
                    placeholder="buyer@example.com"
                    className="min-h-[44px] w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 text-sm text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0B0C0F]">
                    Phone (optional if email provided)
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={buyerPhone}
                    onChange={(e) => setBuyerPhone(e.target.value)}
                    placeholder="(555) 123-4567"
                    className="min-h-[44px] w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 text-sm text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0B0C0F]">
                    Optional Offer ({data.currencySymbol} {data.currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={offerAmount}
                    onChange={(e) => setOfferAmount(e.target.value)}
                    placeholder="e.g. 18500"
                    className="min-h-[44px] w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 text-sm text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0B0C0F]">
                    Message *
                  </label>
                  <textarea
                    rows={4}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Hi, is this vehicle still available? I'd love to see service records or schedule a viewing."
                    className="w-full rounded-xl border border-[#E6E3DC] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#0B0C0F] focus:border-[#E85D2A] focus:outline-none"
                  />
                </div>

                {submitError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#E85D2A] px-5 text-sm font-semibold text-white transition hover:bg-[#d6501f] disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  <span>{submitting ? "Sending..." : "Send Inquiry"}</span>
                </button>
              </form>
            )}
          </div>
        </aside>
      </div>

      {/* Country Legal Disclaimer */}
      <section className="mt-10 rounded-2xl border border-[#E6E3DC] bg-[#FAF9F6] p-4 text-[11px] leading-relaxed text-[#5C606B]">
        <strong className="font-semibold text-[#0B0C0F]">
          {data.countryName} Private-Sale Notice:
        </strong>{" "}
        {data.disclaimerText}
      </section>
    </main>
  );
}

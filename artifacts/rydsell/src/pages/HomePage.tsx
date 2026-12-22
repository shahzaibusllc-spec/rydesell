import React, { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Lock,
  Mic,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  apiFetch,
  formatUsd,
  type CountryProfile,
  type Product,
} from "@/lib/api";

interface HomePageProps {
  countryCode: string;
  onStartIntake: () => void;
  startingIntake: boolean;
}

const PLAYBOOK_PREVIEW_ITEMS = [
  "01 · Owner-Verified Vehicle Profile",
  "02 · 48-Hour Selling Preparation Checklist",
  "03 · Shot-by-Shot Photography Sequence",
  "04 · High-Trust Listing Headline & Structure",
  "05 · Buyer Screening Questions",
  "06 · Word-for-Word Low-Offer Scripts",
];

const FAQS = [
  {
    q: "Is RydeSell a car marketplace or dealership?",
    a: "No. RydeSell never lists your car publicly, never takes a commission, and never contacts buyers on your behalf. You stay in complete control of your listing, negotiations, and sale.",
  },
  {
    q: "Are my uploaded voice notes and photos kept private?",
    a: "Yes. Every audio clip and photograph is stored in private, access-controlled object storage and never exposed publicly. You can request deletion of your account and files anytime.",
  },
  {
    q: "How do upgrades work if I start with the $5 Playbook?",
    a: "RydeSell uses purchase-aware upgrade pricing: when you upgrade to the Complete Selling Kit or Seller Concierge, your $5 Playbook purchase is automatically credited so you only pay the difference.",
  },
  {
    q: "Does RydeSell invent specs or act as a certified appraiser?",
    a: "Never. Every extracted detail is labeled as owner-reported, customer-confirmed, or AI-observed for your review. RydeSell provides private-sale preparation and strategy, not mechanical certification or appraisals.",
  },
];

export function HomePage({
  countryCode,
  onStartIntake,
  startingIntake,
}: HomePageProps) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const { data: catalogue } = useQuery<{
    products: Product[];
    countries: CountryProfile[];
    paymentMode: string;
  }>({
    queryKey: ["catalogue"],
    queryFn: () => apiFetch("/catalogue"),
  });

  useEffect(() => {
    void apiFetch("/analytics/event", {
      method: "POST",
      body: JSON.stringify({ eventName: "homepage_viewed", countryCode }),
    }).catch(() => {});
  }, [countryCode]);

  const activeCountry = catalogue?.countries.find((c) => c.code === countryCode);
  const products = catalogue?.products ?? [];

  return (
    <main className="mx-auto max-w-6xl px-4 pb-16 pt-5 sm:px-6 sm:pt-10">
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-[28px] bg-white p-6 shadow-[0_20px_60px_-24px_rgba(11,12,15,0.12)] sm:p-10 lg:p-12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full opacity-25 blur-3xl"
          style={{
            background: "radial-gradient(circle, #E85D2A 0%, rgba(232,93,42,0) 70%)",
          }}
        />

        <div className="grid items-center gap-8 lg:grid-cols-12">
          <div className="relative z-10 lg:col-span-6">
            <div className="mb-4 inline-flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0B0C0F] px-3 py-1 text-[11px] font-semibold text-white">
                <Sparkles className="h-3 w-3 text-[#E85D2A]" />
                Voice-First Car Selling AI
              </span>
              <span className="rounded-full bg-[#EFEDE8] px-3 py-1 text-[11px] font-semibold text-[#0B0C0F]">
                Private Sellers Only · $5 USD Playbook
              </span>
            </div>

            <h1 className="rydsell-display text-4xl font-bold leading-[1.03] text-[#0B0C0F] sm:text-5xl lg:text-[56px]">
              Your Car Deserves a Better Sale.
            </h1>

            <p className="mt-4 max-w-lg text-sm leading-relaxed text-[#5C606B] sm:text-base">
              Tell us about your car. Upload a few photos. Get a personalized
              plan to sell it smarter — without dealerships, commissions, or
              giving up control.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={onStartIntake}
                disabled={startingIntake}
                className="inline-flex items-center justify-center gap-2.5 rounded-2xl bg-[#0B0C0F] px-6 py-4 text-sm font-semibold text-white shadow-lg shadow-black/15 transition hover:bg-[#22252E] active:scale-[0.99] disabled:opacity-60"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#E85D2A] text-white">
                  <Mic className="h-3.5 w-3.5" />
                </span>
                <span>
                  {startingIntake ? "Opening Voice Studio..." : "Tell Us About Your Car"}
                </span>
                <ArrowRight className="h-4 w-4 opacity-75" />
              </button>

              <a
                href="#how-it-works"
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#EFEDE8] px-6 py-4 text-sm font-semibold text-[#0B0C0F] transition hover:bg-[#E5E2DB]"
              >
                <span>How It Works</span>
              </a>
            </div>

            <div className="mt-7 grid grid-cols-3 gap-3 border-t border-black/[0.06] pt-5">
              <div>
                <div className="rydsell-display text-xl font-bold text-[#0B0C0F] sm:text-2xl">
                  60 sec
                </div>
                <div className="text-[11px] text-[#5C606B]">Natural voice intake</div>
              </div>
              <div>
                <div className="rydsell-display text-xl font-bold text-[#0B0C0F] sm:text-2xl">
                  12-part
                </div>
                <div className="text-[11px] text-[#5C606B]">Personalized PDF</div>
              </div>
              <div>
                <div className="rydsell-display text-xl font-bold text-[#0B0C0F] sm:text-2xl">
                  100%
                </div>
                <div className="text-[11px] text-[#5C606B]">Private &amp; owner-led</div>
              </div>
            </div>
          </div>

          <div className="relative lg:col-span-6">
            <div className="relative overflow-hidden rounded-[24px] bg-[#F3F2EE] p-5 sm:p-7">
              <div
                aria-hidden="true"
                className="rydsell-display pointer-events-none select-none text-[52px] font-bold leading-[0.88] tracking-tighter text-white sm:text-[74px]"
              >
                SELL
                <br />
                SMARTER
              </div>
              <img
                src="/images/rydsell-hero-car.png"
                alt="Pearl white sports coupe studio profile"
                className="relative z-10 -mt-8 w-full object-contain drop-shadow-[0_18px_22px_rgba(11,12,15,0.2)] sm:-mt-12"
              />
              <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-white p-3 shadow-xs">
                <div>
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#5C606B]">
                    Extracted
                  </div>
                  <div className="rydsell-display text-xs font-bold sm:text-sm">
                    Voice + Photos
                  </div>
                </div>
                <div className="border-x border-black/[0.06] px-2">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#5C606B]">
                    Market
                  </div>
                  <div className="rydsell-display text-xs font-bold sm:text-sm">
                    {activeCountry?.name ?? "Global"}
                  </div>
                </div>
                <div className="pl-1">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#5C606B]">
                    Playbook
                  </div>
                  <div className="rydsell-display text-xs font-bold text-[#E85D2A] sm:text-sm">
                    $5 USD PDF
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Voice-First Demo Banner */}
      <section className="mt-6 rounded-[24px] bg-[#0B0C0F] p-6 text-white sm:p-8">
        <div className="flex flex-col justify-between gap-5 md:flex-row md:items-center">
          <div className="max-w-xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-white/90">
              <span className="h-2 w-2 rounded-full bg-[#E85D2A]" />
              Signature Voice Intake
            </div>
            <h2 className="rydsell-display mt-3 text-2xl font-bold sm:text-3xl">
              Just speak naturally about your car.
            </h2>
            <p className="mt-2 text-sm text-white/65">
              Skip rigid 40-field forms. Record a voice note on your phone —
              RydeSell transcribes it, extracts structured facts with clear trust
              tags, and never invents details.
            </p>
          </div>
          <button
            type="button"
            onClick={onStartIntake}
            disabled={startingIntake}
            className="inline-flex shrink-0 items-center justify-center gap-2.5 rounded-2xl bg-[#E85D2A] px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-[#d6501f]"
          >
            <Mic className="h-4 w-4" />
            <span>Open Voice Studio</span>
          </button>
        </div>
      </section>

      {/* 3-Step Explanation */}
      <section id="how-it-works" className="mt-12">
        <span className="text-xs font-semibold uppercase tracking-widest text-[#E85D2A]">
          How RydeSell Works
        </span>
        <h2 className="rydsell-display mt-1 text-2xl font-bold sm:text-3xl">
          From voice note to private-sale playbook in minutes.
        </h2>

        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {[
            {
              num: "01",
              title: "Speak naturally",
              body: "Record a quick voice note covering your car's year, mileage, service records, condition, and target price. Pause, resume, or upload audio.",
              icon: Mic,
            },
            {
              num: "02",
              title: "Add private photos",
              body: "Upload exterior, cabin, or service-record shots straight from your phone into private storage. RydeSell advises on lead shots and missing angles.",
              icon: Camera,
            },
            {
              num: "03",
              title: "Unlock your $5 USD Playbook",
              body: "Review and confirm every extracted fact in your free preview, then download your branded editorial PDF selling strategy.",
              icon: FileText,
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.num}
                className="flex flex-col justify-between rounded-[22px] bg-white p-6 shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="rydsell-mono text-xs font-semibold text-[#5C606B]">
                      STEP {item.num}
                    </span>
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#0B0C0F]">
                      <Icon className="h-4 w-4" />
                    </div>
                  </div>
                  <h3 className="rydsell-display mt-4 text-xl font-bold">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#5C606B]">
                    {item.body}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Sample PDF Preview */}
      <section className="mt-12 rounded-[26px] bg-white p-6 shadow-xs sm:p-8">
        <div className="grid items-center gap-8 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <div className="overflow-hidden rounded-[20px] bg-[#0B0C0F] p-5 text-white shadow-xl">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <div>
                  <div className="rydsell-display text-xs font-bold uppercase tracking-widest text-[#E85D2A]">
                    RYDESELL
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-white/60">
                    Your Car Selling Playbook
                  </div>
                </div>
                <span className="rydsell-mono rounded-full bg-white/10 px-2.5 py-0.5 text-[10px]">
                  PERSONALIZED PDF
                </span>
              </div>
              <img
                src="/images/rydsell-hero-car.png"
                alt="Sample playbook cover"
                className="my-4 h-32 w-full object-contain"
              />
              <div className="rydsell-display text-lg font-bold">
                Tailored to Your Exact Vehicle
              </div>
              <div className="mt-1 text-xs text-white/60">
                Owner-Verified Facts · Scripts · Checklists
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <span className="text-xs font-semibold uppercase tracking-widest text-[#E85D2A]">
              Inside the $5 USD Playbook
            </span>
            <h2 className="rydsell-display mt-1 text-2xl font-bold sm:text-3xl">
              Built around your car, mileage, condition, and timeline.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#5C606B]">
              Every section adapts to what you tell RydeSell — including how to
              present maintenance records, disclose minor flaws without losing
              leverage, and reply to lowball messages.
            </p>
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              {PLAYBOOK_PREVIEW_ITEMS.map((sec) => (
                <div
                  key={sec}
                  className="flex items-center gap-2 rounded-xl bg-[#F6F5F2] px-3 py-2 text-xs font-medium text-[#0B0C0F]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0B0C0F]" />
                  <span className="truncate">{sec}</span>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={onStartIntake}
              disabled={startingIntake}
              className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-[#0B0C0F] px-5 py-3 text-xs font-semibold text-white hover:bg-[#22252E]"
            >
              <span>Generate My Free Preview</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Live Database-Backed Pricing Catalogue */}
      <section className="mt-12">
        <div className="max-w-2xl">
          <span className="text-xs font-semibold uppercase tracking-widest text-[#E85D2A]">
            Transparent Pricing
          </span>
          <h2 className="rydsell-display mt-1 text-2xl font-bold sm:text-3xl">
            Start for $5 USD. Upgrade only if you need more.
          </h2>
          <p className="mt-2 text-sm text-[#5C606B]">
            All RydeSell products are priced in USD. Upgrades automatically credit
            what you have already paid for included deliverables.
          </p>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((prod) => {
            const isEntry = prod.slug === "rydsell-playbook";
            const isBundle = prod.slug === "complete-selling-kit";
            return (
              <div
                key={prod.id}
                className={`flex flex-col justify-between rounded-[22px] p-5 ${
                  isEntry
                    ? "bg-[#0B0C0F] text-white shadow-xl"
                    : "bg-white text-[#0B0C0F] shadow-xs"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                        isEntry
                          ? "bg-[#E85D2A] text-white"
                          : isBundle
                            ? "bg-[#0B0C0F] text-white"
                            : "bg-[#EFEDE8] text-[#0B0C0F]"
                      }`}
                    >
                      {prod.badge || "Product"}
                    </span>
                    <span className="rydsell-display text-2xl font-bold">
                      {formatUsd(prod.priceCents)}
                    </span>
                  </div>
                  <h3 className="rydsell-display mt-3 text-lg font-bold">
                    {prod.name}
                  </h3>
                  <p
                    className={`mt-1 text-xs ${
                      isEntry ? "text-white/65" : "text-[#5C606B]"
                    }`}
                  >
                    {prod.tagline}
                  </p>
                  <ul className="mt-4 space-y-2">
                    {prod.features.map((feat) => (
                      <li
                        key={feat}
                        className={`flex items-start gap-2 text-xs ${
                          isEntry ? "text-white/85" : "text-[#0B0C0F]/85"
                        }`}
                      >
                        <Check
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            isEntry ? "text-[#E85D2A]" : "text-[#0B0C0F]"
                          }`}
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={onStartIntake}
                  disabled={startingIntake}
                  className={`mt-5 w-full rounded-xl py-2.5 text-xs font-semibold transition ${
                    isEntry
                      ? "bg-white text-[#0B0C0F] hover:bg-white/90"
                      : "bg-[#EFEDE8] text-[#0B0C0F] hover:bg-[#E2DFD7]"
                  }`}
                >
                  {isEntry ? "Start Free Preview" : "Available After Preview"}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Trust & Privacy */}
      <section className="mt-12 grid gap-4 rounded-[24px] bg-[#EFEDE8] p-6 sm:grid-cols-3">
        <div className="flex items-start gap-3">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0B0C0F]" />
          <div>
            <div className="text-sm font-bold">Private File Storage</div>
            <p className="mt-1 text-xs text-[#5C606B]">
              Voice clips and car photos stay private with access control and
              owner-requested deletion.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0B0C0F]" />
          <div>
            <div className="text-sm font-bold">Zero Fabricated Claims</div>
            <p className="mt-1 text-xs text-[#5C606B]">
              Owner-reported facts, confirmed details, and AI observations are
              clearly separated.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#0B0C0F]" />
          <div>
            <div className="text-sm font-bold">Owner-Controlled Sale</div>
            <p className="mt-1 text-xs text-[#5C606B]">
              Not a broker or marketplace. You keep 100% control and 100% of
              your sale proceeds.
            </p>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="mt-12">
        <h2 className="rydsell-display text-2xl font-bold">
          Frequently Asked Questions
        </h2>
        <div className="mt-4 space-y-2.5">
          {FAQS.map((item, idx) => {
            const open = openFaq === idx;
            return (
              <div
                key={item.q}
                className="overflow-hidden rounded-2xl bg-white shadow-xs"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(open ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold"
                >
                  <span>{item.q}</span>
                  {open ? (
                    <ChevronUp className="h-4 w-4 shrink-0 text-[#5C606B]" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-[#5C606B]" />
                  )}
                </button>
                {open && (
                  <div className="border-t border-black/[0.05] px-5 py-3.5 text-xs leading-relaxed text-[#5C606B]">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Country-specific service notice; legal links are in the shared app footer. */}
      <section className="mt-14 border-t border-black/[0.08] pt-6 text-xs text-[#5C606B]">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <span className="rydsell-display font-bold text-[#0B0C0F]">
              RydeSell
            </span>{" "}
            — Your personal car-selling assistant.
          </div>
          <div>
            {activeCountry?.name ?? "United States"} · Private-Sale Preparation Only
          </div>
        </div>
        {activeCountry?.disclaimerText && (
          <p className="mt-3 text-[11px] leading-relaxed text-[#5C606B]/85">
            {activeCountry.disclaimerText}
          </p>
        )}
      </section>
    </main>
  );
}

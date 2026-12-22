import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Show } from "@clerk/react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Loader2,
  MessageSquare,
  Mic,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  apiFetch,
  formatUsd,
  getReportDownloadUrl,
  type CountryProfile,
  type MeResponse,
  type Product,
} from "@/lib/api";
import { ListingWriterPanel } from "@/components/ListingWriterPanel";
import { trackEventOnce } from "@/lib/analytics";
import {
  getTrackingState,
  subscribeTracking,
  trackPurchase,
} from "@/lib/tracking";

const PROGRESS_STEPS = [
  { key: "draft", label: "Submitted" },
  { key: "ai_processing", label: "Analyzing" },
  { key: "preview_ready", label: "Preview" },
  { key: "payment_confirmed", label: "Paid" },
  { key: "report_generating", label: "Writing" },
  { key: "report_ready", label: "Ready" },
  { key: "human_review", label: "Review" },
];

const MAX_POLLS = 60;
const POLL_INTERVAL_MS = 2500;

function statusIndex(status: string): number {
  const idx = PROGRESS_STEPS.findIndex((s) => s.key === status);
  return idx >= 0 ? idx : 0;
}

interface DashboardPageProps {
  onStartIntake: () => void;
  startingIntake: boolean;
}

export function DashboardPage({
  onStartIntake,
  startingIntake,
}: DashboardPageProps) {
  const queryClient = useQueryClient();
  const [revisionOrderId, setRevisionOrderId] = useState<number | null>(null);
  const [revisionText, setRevisionText] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletionNotice, setDeletionNotice] = useState<string | null>(null);
  const [retryingOrderId, setRetryingOrderId] = useState<number | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [trackingReady, setTrackingReady] = useState(getTrackingState());

  // Read ?order={id}&status=processing on mount
  const initialQuery = useMemo(() => {
    if (typeof window === "undefined") {
      return { orderId: null as number | null, status: null as string | null };
    }
    const params = new URLSearchParams(window.location.search);
    const orderParam = params.get("order");
    const statusParam = params.get("status");
    const parsedOrder = orderParam ? Number(orderParam) : NaN;
    return {
      orderId: !Number.isNaN(parsedOrder) && parsedOrder > 0 ? parsedOrder : null,
      status: statusParam,
    };
  }, []);

  const [pollCount, setPollCount] = useState(0);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const pollCountRef = useRef(0);

  const { data: me, isLoading, refetch: refetchMe } = useQuery<MeResponse>({
    queryKey: ["me"],
    queryFn: () => apiFetch<MeResponse>("/me"),
  });

  useEffect(() => {
    return subscribeTracking(() => setTrackingReady(getTrackingState()));
  }, []);

  const { data: catalogue } = useQuery<{
    products: Product[];
    countries: CountryProfile[];
    paymentMode: string;
  }>({
    queryKey: ["catalogue"],
    queryFn: () => apiFetch("/catalogue"),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!me) return;
    if (!initialQuery.orderId) return;
    const order = me.orders.find((item) => item.id === initialQuery.orderId);
    if (!order || order.paymentProvider !== "stripe" || order.isTestMode) return;
    if (!["paid", "fulfilling", "delivered", "human_review"].includes(order.status)) return;
    trackEventOnce("purchase_completed", `order:${order.id}`, {
      value_usd: order.totalCents / 100,
      currency: "USD",
      product_count: order.items?.length ?? 0,
      order_status: order.status,
    });
    trackPurchase({
      orderId: order.id,
      valueUsd: order.totalCents / 100,
      currency: "USD",
      isTestMode: order.isTestMode,
      status: order.status,
    });
  }, [
    me?.orders,
    initialQuery.orderId,
    trackingReady.ready,
    trackingReady.consent,
    trackingReady.consentRequired,
  ]);

  const targetedOrder = useMemo(() => {
    if (!me) return null;
    if (initialQuery.orderId) {
      return me.orders.find((o) => o.id === initialQuery.orderId) ?? null;
    }
    return (
      me.orders.find((o) => o.status === "paid" || o.status === "fulfilling") ??
      me.orders.find((o) => o.status === "fulfillment_failed") ??
      me.orders[0] ??
      null
    );
  }, [me, initialQuery.orderId]);

  const hasActiveProcessingOrder = useMemo(() => {
    if (!me) return false;
    const anyOrderInFlight = me.orders.some(
      (o) => o.status === "paid" || o.status === "fulfilling",
    );
    if (anyOrderInFlight) return true;

    if (initialQuery.status === "processing" && initialQuery.orderId) {
      const target = me.orders.find((o) => o.id === initialQuery.orderId);
      if (!target) return true;
      return (
        target.status !== "delivered" &&
        target.status !== "human_review" &&
        target.status !== "fulfillment_failed" &&
        target.status !== "refunded"
      );
    }
    return false;
  }, [me, initialQuery.orderId, initialQuery.status]);

  // Auto-poll GET /me every 2500ms while processing (capped at 60 polls / 2.5 min)
  useEffect(() => {
    if (!hasActiveProcessingOrder) {
      return;
    }
    if (pollCountRef.current >= MAX_POLLS) {
      return;
    }

    const timer = window.setInterval(() => {
      if (pollCountRef.current >= MAX_POLLS) {
        window.clearInterval(timer);
        return;
      }
      pollCountRef.current += 1;
      setPollCount(pollCountRef.current);
      void refetchMe();
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [hasActiveProcessingOrder, refetchMe]);

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    try {
      pollCountRef.current = 0;
      setPollCount(0);
      await refetchMe();
    } finally {
      setManualRefreshing(false);
    }
  };

  const retryOrderFulfillment = async (orderId: number) => {
    setRetryingOrderId(orderId);
    setRetryError(null);
    try {
      const res = await apiFetch<{ ok: boolean; failureReason?: string }>(
        `/orders/${orderId}/retry-fulfillment`,
        { method: "POST" },
      );
      if (!res.ok && res.failureReason) {
        setRetryError(`Order #${orderId}: ${res.failureReason}`);
      }
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetryingOrderId(null);
    }
  };

  const submitRevision = async (orderId: number) => {
    if (!revisionText.trim()) return;
    await apiFetch(`/orders/${orderId}/revisions`, {
      method: "POST",
      body: JSON.stringify({ requestText: revisionText.trim() }),
    });
    setRevisionOrderId(null);
    setRevisionText("");
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  };

  const requestDeletion = async () => {
    const res = await apiFetch<{ message: string }>("/account/request-deletion", {
      method: "POST",
    });
    setDeletionNotice(res.message);
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  };

  const copyText = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  if (isLoading || !me) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#E85D2A]" />
      </div>
    );
  }

  const vehiclesById = new Map(me.vehicles.map((v) => [v.id, v]));

  // Active v1 USD upsell products only (never Pricing Intelligence)
  const activeV1Upsells = (catalogue?.products ?? []).filter(
    (p) =>
      p.active &&
      p.slug !== "rydsell-playbook" &&
      p.slug !== "pricing-intelligence",
  );

  // Determine featured post-payment card state (03a Processing, 03b Ready, or Failed)
  const featuredOrder = targetedOrder;
  const featuredReport = featuredOrder
    ? me.reports.find(
        (r) =>
          (r.orderId === featuredOrder.id || r.submissionId === featuredOrder.submissionId) &&
          r.status === "ready" &&
          r.pdfObjectPath,
      ) ?? null
    : null;
  const featuredListing = featuredOrder
    ? me.listings.find(
        (l) =>
          (l.orderId === featuredOrder.id || l.submissionId === featuredOrder.submissionId) &&
          l.status === "ready",
      ) ?? null
    : null;
  const featuredSubmission = featuredOrder
    ? me.submissions.find((s) => s.id === featuredOrder.submissionId) ?? null
    : null;
  const featuredVehicle = featuredOrder
    ? vehiclesById.get(featuredOrder.vehicleId) ?? null
    : null;
  const featuredVehicleTitle =
    [
      featuredVehicle?.year,
      featuredVehicle?.make,
      featuredVehicle?.model,
      featuredVehicle?.trim,
    ]
      .filter(Boolean)
      .join(" ") || (featuredOrder ? `Order #${featuredOrder.id}` : "Your Playbook");

  const showProcessingTracker =
    hasActiveProcessingOrder ||
    (featuredOrder !== null &&
      (featuredOrder.status === "paid" || featuredOrder.status === "fulfilling"));

  const showFailedRecovery =
    !showProcessingTracker && featuredOrder?.status === "fulfillment_failed";

  const showReadyHero =
    !showProcessingTracker &&
    !showFailedRecovery &&
    featuredOrder !== null &&
    (featuredOrder.status === "delivered" || featuredOrder.status === "human_review") &&
    featuredReport !== null;

  const readyCopyText = featuredListing
    ? `${featuredListing.title}\n\n${featuredListing.longDescription}`
    : featuredSubmission?.previewData?.sampleHeadline || null;

  return (
    <main className="mx-auto max-w-5xl px-4 pb-20 pt-6 sm:px-6 sm:pt-10">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <span className="rydsell-mono text-[11px] uppercase tracking-widest text-[#E85D2A]">
            Customer Dashboard
          </span>
          <h1 className="rydsell-display mt-1 text-3xl font-bold">
            Your Vehicles &amp; Playbooks
          </h1>
        </div>

        <button
          type="button"
          onClick={onStartIntake}
          disabled={startingIntake}
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl bg-[#0B0C0F] px-5 py-3 text-xs font-semibold text-white hover:bg-[#23252C]"
        >
          <Plus className="h-4 w-4 text-[#E85D2A]" />
          <span>Add Another Vehicle</span>
        </button>
      </div>

      {/* ======================== SCREEN 03a: POST-PAYMENT FULFILLMENT TRACKER ======================== */}
      {showProcessingTracker && (
        <section
          aria-label="Order fulfillment in progress"
          className="mt-6 rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="rydsell-mono text-[10px] font-semibold uppercase tracking-widest text-[#E85D2A]">
                {featuredOrder
                  ? `Order #${featuredOrder.id} · ${featuredVehicleTitle}`
                  : "Order Confirmed"}
              </span>
              <h2 className="rydsell-display mt-1 text-xl font-bold text-[#0B0C0F]">
                Preparing your personalized playbook
              </h2>
            </div>

            {pollCount >= MAX_POLLS && (
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={manualRefreshing}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E6E3DC] bg-[#F6F5F2] px-3.5 py-2 text-xs font-semibold text-[#0B0C0F]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${manualRefreshing ? "animate-spin" : ""}`}
                />
                <span>Refresh status</span>
              </button>
            )}
          </div>

          <div className="sr-only" aria-live="polite" aria-atomic="true">
            Payment confirmed. Writing your playbook.
          </div>

          <div className="flow-list">
            <div className="flow-spine" aria-hidden="true" />

            {/* Step 1: Payment confirmed */}
            <div className="flow-row">
              <div className="flow-node flow-node-done" aria-hidden="true">
                <Check className="h-3.5 w-3.5 text-[#15803D]" strokeWidth={2.5} />
              </div>
              <span className="flow-label flow-label-done">Payment confirmed</span>
              <span className="flow-right rydsell-mono">
                {featuredOrder ? formatUsd(featuredOrder.totalCents) : "$5 USD"}
              </span>
            </div>

            {/* Step 2: Writing your playbook (Active artistic light-mode card) */}
            <div className="flow-row flow-row-active">
              <div className="flow-active-head">
                <div className="flow-node flow-node-active" aria-hidden="true">
                  <span className="ring-halo" />
                  <span className="ring-core" />
                </div>
                <div className="flow-active-text">
                  <span className="flow-label-active">Writing your playbook</span>
                  <span className="flow-sub">
                    Composing pricing bands, listing structure &amp; buyer scripts
                  </span>
                </div>
              </div>
              <div className="shimmer-track shimmer-track-light" aria-hidden="true">
                <div className="shimmer-beam shimmer-beam-light" />
              </div>
            </div>

            {/* Step 3: PDF ready */}
            <div className="flow-row">
              <div className="flow-node flow-node-next" aria-hidden="true">
                03
              </div>
              <span className="flow-label flow-label-next">PDF ready</span>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#E6E3DC] pt-3.5 text-xs text-[#5C606B]">
            <span>We&apos;ll update this card automatically as soon as your PDF passes quality checks.</span>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={manualRefreshing}
              className="ml-3 shrink-0 font-semibold text-[#0B0C0F] underline decoration-[#E6E3DC] underline-offset-4"
            >
              {manualRefreshing ? "Checking..." : "Refresh status"}
            </button>
          </div>
        </section>
      )}

      {/* ======================== ERROR RECOVERY STATE (fulfillment_failed) ======================== */}
      {showFailedRecovery && featuredOrder && (
        <section
          aria-label="Generation failed"
          className="mt-6 rounded-[24px] border border-[#FECACA] bg-[#FEF2F2] p-5 sm:p-6"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" />
            <div className="min-w-0 flex-1">
              <span className="rydsell-mono text-[10px] font-semibold uppercase tracking-wider text-[#B91C1C]">
                Order #{featuredOrder.id} · {featuredVehicleTitle}
              </span>
              <h2 className="rydsell-display mt-1 text-xl font-bold text-[#B91C1C]">
                Generation failed — Retry
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#7F1D1D]">
                No generic fallback PDF was delivered. Your payment is safe — tap below to re-run generation now.
              </p>

              {retryError && (
                <div className="mt-3 rounded-xl border border-[#FECACA] bg-white/80 px-3 py-2 text-xs font-medium text-[#B91C1C]">
                  {retryError}
                </div>
              )}

              <button
                type="button"
                disabled={retryingOrderId === featuredOrder.id}
                onClick={() => retryOrderFulfillment(featuredOrder.id)}
                className="mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#B91C1C] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#991B1B] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-4 w-4 ${
                    retryingOrderId === featuredOrder.id ? "animate-spin" : ""
                  }`}
                />
                <span>
                  {retryingOrderId === featuredOrder.id
                    ? "Retrying Generation..."
                    : "Retry Generation"}
                </span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* ======================== SCREEN 03b: READY STATE HERO ======================== */}
      {showReadyHero && featuredOrder && featuredReport && (
        <section
          aria-label="Playbook ready"
          className="mt-6 rounded-[24px] border border-[#E6E3DC] bg-white p-5 shadow-xs sm:p-6"
        >
          {/* Compact 3-pill green completion header (readable on mobile) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {["Payment confirmed", "Playbook written", "PDF ready"].map((pill) => (
              <span
                key={pill}
                className="inline-flex items-center gap-1 rounded-full border border-[#BBF7D0] bg-[#ECFDF3] px-2.5 py-1 text-[11px] font-semibold text-[#15803D]"
              >
                <Check className="h-3 w-3" strokeWidth={2.5} />
                <span>{pill}</span>
              </span>
            ))}
          </div>

          <div className="mt-3.5">
            <span className="rydsell-mono text-[10px] font-semibold uppercase tracking-widest text-[#E85D2A]">
              Order #{featuredOrder.id} · {formatUsd(featuredOrder.totalCents)}
            </span>
            <h2 className="rydsell-display mt-1 text-2xl font-bold text-[#0B0C0F]">
              {featuredVehicleTitle}
            </h2>
            <p className="mt-1 text-xs text-[#5C606B]">
              Your personalized 12-section private-sale playbook passed quality checks and is ready to download.
            </p>
          </div>

          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <a
              href={getReportDownloadUrl(featuredReport.id)}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[#0B0C0F] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#23252C]"
            >
              <Download className="h-4 w-4 text-[#E85D2A]" />
              <span>Download Playbook PDF</span>
            </a>

            {readyCopyText && (
              <button
                type="button"
                onClick={() => copyText(`hero-copy-${featuredOrder.id}`, readyCopyText)}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-[#E6E3DC] bg-[#F6F5F2] px-5 py-3 text-sm font-semibold text-[#0B0C0F] transition hover:bg-[#EFEDE8]"
              >
                <Copy className="h-4 w-4" />
                <span>
                  {copiedId === `hero-copy-${featuredOrder.id}`
                    ? "Copied"
                    : "Copy Listing Text"}
                </span>
              </button>
            )}
          </div>

          {/* Optional Active v1 USD Upgrades Strip (never Pricing Intelligence) */}
          {activeV1Upsells.length > 0 && (
            <div className="mt-5 border-t border-[#E6E3DC] pt-4">
              <div className="rydsell-mono text-[10px] font-semibold uppercase tracking-wider text-[#5C606B]">
                Optional Upgrades (USD · Prior $5 USD Playbook Credited on Kits)
              </div>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                {activeV1Upsells.map((product) => {
                  const isKit =
                    product.slug === "complete-selling-kit" ||
                    product.slug === "seller-concierge";
                  return (
                    <Link
                      key={product.id}
                      href={`/intake/${featuredOrder.submissionId}?step=preview`}
                      className="flex flex-col justify-between rounded-2xl border border-[#E6E3DC] bg-[#F6F5F2]/70 p-3.5 transition hover:border-[#0B0C0F]/30"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#0B0C0F]">
                            {product.name}
                          </span>
                          <span className="rydsell-mono text-xs font-bold text-[#0B0C0F]">
                            {formatUsd(product.priceCents)}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-snug text-[#5C606B]">
                          {product.tagline}
                        </p>
                      </div>
                      {isKit && (
                        <span className="mt-2 inline-block text-[10px] font-semibold text-[#15803D]">
                          $5 USD credited on upgrade
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Sign-in Sync Banner for Guest Sessions */}
      <Show when="signed-out">
        <div className="mt-5 flex flex-col justify-between gap-3 rounded-2xl border border-[#E6E3DC] bg-white p-4 sm:flex-row sm:items-center">
          <div>
            <div className="text-sm font-bold">
              Save your vehicles &amp; PDFs permanently
            </div>
            <p className="text-xs text-[#5C606B]">
              Sign in with your email to access your playbooks from any device.
              Your current session work transfers automatically.
            </p>
          </div>
          <Link
            href="/sign-in"
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-[#0B0C0F] px-4 py-2.5 text-xs font-semibold text-white"
          >
            Sign In / Create Account
          </Link>
        </div>
      </Show>

      {/* Vehicle Submissions & Mobile-Visible 7-Step Progress */}
      <section className="mt-6">
        <h2 className="rydsell-display text-lg font-bold">
          Vehicle Intakes ({me.submissions.length})
        </h2>

        {me.submissions.length === 0 ? (
          <div className="mt-3 rounded-[24px] border border-[#E6E3DC] bg-white p-8 text-center shadow-xs">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F6F5F2]">
              <Mic className="h-5 w-5 text-[#E85D2A]" />
            </div>
            <h3 className="rydsell-display mt-3 text-lg font-bold">
              No vehicles started yet
            </h3>
            <p className="mt-1 text-xs text-[#5C606B]">
              Record a 60-second voice note to get your free personalized
              selling preview.
            </p>
            <button
              type="button"
              onClick={onStartIntake}
              className="mt-4 inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#0B0C0F] px-5 py-3 text-xs font-semibold text-white"
            >
              <span>Tell Us About Your Car</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-4">
            {me.submissions.map((sub) => {
              const v = vehiclesById.get(sub.vehicleId);
              const title =
                [v?.year, v?.make, v?.model, v?.trim].filter(Boolean).join(" ") ||
                `Vehicle Draft #${sub.id}`;
              const currentStepIdx = statusIndex(sub.status);
              const subReadyReport = me.reports.find(
                (r) => r.submissionId === sub.id && r.status === "ready" && r.pdfObjectPath,
              );
              const subFailedOrder = me.orders.find(
                (o) => o.submissionId === sub.id && o.status === "fulfillment_failed",
              );

              return (
                <div
                  key={sub.id}
                  className="rounded-[22px] border border-[#E6E3DC] bg-white p-5 shadow-xs"
                >
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rydsell-display text-lg font-bold">
                          {title}
                        </span>
                        <span className="rounded-full bg-[#EFEDE8] px-2.5 py-0.5 text-[10px] font-semibold uppercase">
                          {sub.status.replace("_", " ")}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#5C606B]">
                        {v?.mileage
                          ? `${v.mileage.toLocaleString()} ${v.mileageUnit}`
                          : "Intake in progress"}{" "}
                        · {v?.countryCode || "US"} Market
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {subReadyReport && (
                        <a
                          href={getReportDownloadUrl(subReadyReport.id)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#E85D2A] px-4 py-2 text-xs font-semibold text-white"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Download Playbook PDF</span>
                        </a>
                      )}
                      {subFailedOrder && (
                        <button
                          type="button"
                          disabled={retryingOrderId === subFailedOrder.id}
                          onClick={() => retryOrderFulfillment(subFailedOrder.id)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              retryingOrderId === subFailedOrder.id ? "animate-spin" : ""
                            }`}
                          />
                          <span>Generation failed — Retry</span>
                        </button>
                      )}
                      <Link
                        href={`/intake/${sub.id}`}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0B0C0F] px-4 py-2 text-xs font-semibold text-white"
                      >
                        <span>
                          {sub.previewData ? "Open Preview & Upgrades" : "Resume Intake"}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>

                  {/* Mobile-Visible 7-Step Progress Indicator (never hides labels on mobile) */}
                  <div className="rydsell-no-scrollbar mt-4 flex gap-1.5 overflow-x-auto pb-1 sm:grid sm:grid-cols-7">
                    {PROGRESS_STEPS.map((st, idx) => {
                      const done = idx <= currentStepIdx;
                      const current = idx === currentStepIdx;
                      return (
                        <div
                          key={st.key}
                          className="flex min-w-[66px] shrink-0 flex-col gap-1 sm:min-w-0"
                        >
                          <div
                            className={`h-1.5 rounded-full ${
                              current
                                ? "bg-[#E85D2A]"
                                : done
                                  ? "bg-[#0B0C0F]"
                                  : "bg-black/10"
                            }`}
                          />
                          <span
                            className={`truncate text-[10px] font-medium ${
                              current
                                ? "font-semibold text-[#E85D2A]"
                                : done
                                  ? "text-[#0B0C0F]"
                                  : "text-[#5C606B]/70"
                            }`}
                          >
                            {st.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Generated Marketplace Listings — Full Listing Writer */}
      {me.listings.length > 0 && (
        <section className="mt-8">
          <h2 className="rydsell-display text-lg font-bold">
            Listing Writer ({me.listings.length})
          </h2>
          <div className="mt-3 space-y-5">
            {me.listings.map((listing) => {
              if (listing.status === "failed") {
                return (
                  <div
                    key={listing.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-[#FECACA] bg-[#FEF2F2] p-5"
                  >
                    <div>
                      <div className="text-xs font-bold text-[#B91C1C]">
                        Generation failed — Retry (Order #{listing.orderId})
                      </div>
                      <p className="mt-1 text-xs text-[#7F1D1D]">
                        No generic listing was delivered. Your payment is safe — tap below to re-run generation now.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={retryingOrderId === listing.orderId}
                      onClick={() => retryOrderFulfillment(listing.orderId)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          retryingOrderId === listing.orderId ? "animate-spin" : ""
                        }`}
                      />
                      <span>Retry Generation</span>
                    </button>
                  </div>
                );
              }

              const sub = me.submissions.find((s) => s.id === listing.submissionId);
              const veh = sub ? vehiclesById.get(sub.vehicleId) : undefined;
              const vehTitle =
                [veh?.year, veh?.make, veh?.model, veh?.trim].filter(Boolean).join(" ") ||
                listing.title;
              const countryCode = veh?.countryCode || "US";
              const countryProfile =
                me.countryProfiles?.find((c) => c.code === countryCode) ??
                catalogue?.countries.find((c) => c.code === countryCode);
              const subPhotos = (me.images ?? []).filter(
                (img) => img.submissionId === listing.submissionId,
              );
              const listingSharePage =
                (me.sharePages ?? []).find((sp) => sp.listingId === listing.id) ?? null;

              return (
                <ListingWriterPanel
                  key={listing.id}
                  listing={listing}
                  vehicleTitle={vehTitle}
                  countryCode={countryCode}
                  marketplaces={countryProfile?.marketplaces ?? []}
                  photos={subPhotos}
                  sharePage={listingSharePage}
                  onSharePageChanged={() => {
                    void queryClient.invalidateQueries({ queryKey: ["me"] });
                  }}
                  onListingUpdated={(updated) => {
                    queryClient.setQueryData<MeResponse>(["me"], (prev) => {
                      if (!prev) return prev;
                      return {
                        ...prev,
                        listings: prev.listings.map((item) =>
                          item.id === updated.id ? updated : item,
                        ),
                      };
                    });
                  }}
                />
              );
            })}
          </div>
        </section>
      )}

      {/* Buyer Inquiries Inbox */}
      {me.buyerInquiries && me.buyerInquiries.length > 0 && (
        <section className="mt-8">
          <h2 className="rydsell-display text-lg font-bold">
            Buyer Inquiries ({me.buyerInquiries.length})
          </h2>
          <div className="mt-3 space-y-3">
            {me.buyerInquiries.map((inq) => (
              <div
                key={inq.id}
                className="rounded-[20px] border border-[#E6E3DC] bg-white p-5 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#0B0C0F]">
                        {inq.buyerName}
                      </span>
                      {inq.offerAmountCents != null && inq.offerAmountCents > 0 && (
                        <span className="rydsell-mono rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-[11px] font-bold text-[#15803D]">
                          Offer: {inq.offerCurrency}{" "}
                          {Math.round(inq.offerAmountCents / 100).toLocaleString()}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-3 text-xs text-[#5C606B]">
                      {inq.buyerEmail && (
                        <a
                          href={`mailto:${inq.buyerEmail}`}
                          className="font-semibold text-[#0B0C0F] underline decoration-[#E6E3DC] underline-offset-2"
                        >
                          {inq.buyerEmail}
                        </a>
                      )}
                      {inq.buyerPhone && (
                        <a
                          href={`tel:${inq.buyerPhone}`}
                          className="font-semibold text-[#0B0C0F] underline decoration-[#E6E3DC] underline-offset-2"
                        >
                          {inq.buyerPhone}
                        </a>
                      )}
                    </div>
                  </div>
                  <span className="rydsell-mono text-[11px] text-[#5C606B]">
                    {new Date(inq.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="mt-3 whitespace-pre-line rounded-xl bg-[#FAF9F6] p-3 text-xs leading-relaxed text-[#0B0C0F]">
                  {inq.message}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Orders, Payment History & Revision Requests */}
      {me.orders.length > 0 && (
        <section className="mt-8">
          <h2 className="rydsell-display text-lg font-bold">
            Orders &amp; Payment History (All prices in USD)
          </h2>
          {retryError && !showFailedRecovery && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#B91C1C]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{retryError}</span>
            </div>
          )}
          <div className="mt-3 space-y-3">
            {me.orders.map((ord) => (
              <div
                key={ord.id}
                className={`rounded-[20px] border p-5 shadow-xs ${
                  ord.status === "fulfillment_failed"
                    ? "border-[#FECACA] bg-[#FEF2F2]"
                    : "border-[#E6E3DC] bg-white"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rydsell-mono text-xs font-bold">
                        ORDER #{ord.id}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                          ord.status === "fulfillment_failed"
                            ? "bg-red-100 text-[#B91C1C]"
                            : ord.status === "fulfilling" || ord.status === "paid"
                              ? "bg-[#FFFBEB] text-[#B45309]"
                              : "bg-[#ECFDF3] text-[#15803D]"
                        }`}
                      >
                        {ord.status.replace("_", " ")}
                      </span>
                      {ord.isTestMode && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                          Test Mode
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-[#5C606B]">
                      {ord.items?.map((i) => i.productName).join(", ") || "RydeSell Order"}
                      {ord.creditAppliedCents > 0 &&
                        ` · Upgrade credit: -${formatUsd(ord.creditAppliedCents)}`}
                    </div>
                    {ord.status === "fulfillment_failed" && (
                      <div className="mt-1.5 text-xs font-medium text-[#B91C1C]">
                        No generic fallback PDF was delivered. Your payment is safe — tap Retry Generation now.
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rydsell-display text-lg font-bold">
                      {formatUsd(ord.totalCents)}
                    </span>
                    {ord.status === "fulfillment_failed" && (
                      <button
                        type="button"
                        disabled={retryingOrderId === ord.id}
                        onClick={() => retryOrderFulfillment(ord.id)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            retryingOrderId === ord.id ? "animate-spin" : ""
                          }`}
                        />
                        <span>Retry Generation</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setRevisionOrderId(revisionOrderId === ord.id ? null : ord.id)
                      }
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[#F6F5F2] px-3 py-2 text-xs font-semibold text-[#0B0C0F]"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>Request Revision</span>
                    </button>
                  </div>
                </div>

                {revisionOrderId === ord.id && (
                  <div className="mt-4 flex flex-col gap-2 border-t border-black/[0.06] pt-4 sm:flex-row">
                    <input
                      value={revisionText}
                      onChange={(e) => setRevisionText(e.target.value)}
                      placeholder="Describe what you'd like adjusted in your playbook or listing..."
                      className="min-h-[42px] flex-1 rounded-xl border border-black/15 px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => submitRevision(ord.id)}
                      className="min-h-[42px] rounded-xl bg-[#0B0C0F] px-4 py-2 text-xs font-semibold text-white"
                    >
                      Submit Revision
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Active Concierge Cases */}
      {me.conciergeCases.length > 0 && (
        <section className="mt-8 rounded-[22px] bg-[#0B0C0F] p-5 text-white">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E85D2A]">
            <CheckCircle2 className="h-4 w-4" />
            <span>Seller Concierge Active</span>
          </div>
          {me.conciergeCases.map((c) => (
            <div key={c.id} className="mt-2 text-xs text-white/80">
              Order #{c.orderId} · {c.consultationNotes}
            </div>
          ))}
        </section>
      )}

      {/* Privacy & Data Deletion Control */}
      <section className="mt-10 rounded-[22px] border border-[#E6E3DC] bg-white p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold">
              <FileText className="h-4 w-4" />
              <span>Privacy &amp; File Deletion</span>
            </div>
            <p className="mt-1 text-xs text-[#5C606B]">
              Request permanent deletion of your account, raw voice recordings,
              and private vehicle photos (subject to lawful order retention).
            </p>
          </div>
          <button
            type="button"
            onClick={requestDeletion}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#B91C1C] hover:bg-red-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Request Data Deletion</span>
          </button>
        </div>
        {(deletionNotice || me.user?.deletionRequestedAt) && (
          <p className="mt-3 text-xs font-medium text-[#15803D]">
            {deletionNotice || "Data deletion request recorded."}
          </p>
        )}
      </section>
    </main>
  );
}

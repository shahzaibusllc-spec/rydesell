import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
} from "lucide-react";
import {
  apiFetch,
  formatUsd,
  getReportDownloadUrl,
  type GeneratedReport,
  type OrderRecord,
  type Product,
} from "@/lib/api";

interface AdminOverview {
  emailMode: "aws_ses" | "dev_log";
  metrics: {
    livePaidOrders: number;
    testPaidOrders: number;
    totalLiveRevenueCents: number;
    totalTestRevenueCents: number;
    avgOrderValueCents: number;
    totalAiCostUsdCents: number;
    avgAiCostPerOrderCents: number;
    humanReviewQueueCount: number;
    openRevisionsCount: number;
    eventCounts: Record<string, number>;
  };
  orders: OrderRecord[];
  reports: GeneratedReport[];
  revisions: {
    id: number;
    orderId: number;
    requestText: string;
    status: string;
    staffResponse: string | null;
    createdAt: string;
  }[];
  conciergeCases: {
    id: number;
    orderId: number;
    status: string;
    consultationNotes: string | null;
  }[];
  products: Product[];
  promoCodes: {
    id: number;
    code: string;
    discountType: string;
    discountValue: number;
    active: boolean;
    currentRedemptions: number;
  }[];
  auditLogs: {
    id: number;
    staffUserId: string;
    action: string;
    targetType: string;
    targetId: string;
    createdAt: string;
  }[];
  recentLeads: {
    id: string;
    email: string;
    isGuest: boolean;
    createdAt: string;
  }[];
  sharePages?: {
    id: number;
    slug: string;
    listingId: number;
    submissionId: number;
    status: string;
    listingTitle: string;
    vehicleSummary: string | null;
    ownerEmail: string | null;
    photoCount: number;
    inquiryCount: number;
    takedownReason: string | null;
    takenDownBy: string | null;
    takenDownAt: string | null;
    createdAt: string;
  }[];
}

export function AdminPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"orders" | "reports" | "revisions" | "catalogue" | "sharePages">("orders");
  const [takedownReasons, setTakedownReasons] = useState<Record<number, string>>({});
  const [takingDownId, setTakingDownId] = useState<number | null>(null);
  const [editingReport, setEditingReport] = useState<GeneratedReport | null>(null);
  const [summaryDraft, setSummaryDraft] = useState("");
  const [headlineDraft, setHeadlineDraft] = useState("");
  const [savingReport, setSavingReport] = useState(false);

  const [newPromoCode, setNewPromoCode] = useState("");
  const [newPromoPercent, setNewPromoPercent] = useState("15");
  const [actionError, setActionError] = useState<string | null>(null);
  const [retryingOrderId, setRetryingOrderId] = useState<number | null>(null);

  const { data, isLoading, error } = useQuery<AdminOverview>({
    queryKey: ["admin-overview"],
    queryFn: () => apiFetch<AdminOverview>("/admin/overview"),
  });

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#E85D2A]" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <Shield className="mx-auto h-10 w-10 text-[#5C606B]" />
        <h1 className="rydsell-display mt-3 text-2xl font-bold">
          Staff Authorization Required
        </h1>
        <p className="mt-2 text-sm text-[#5C606B]">
          Sign in with an authorized RydeSell staff account to access internal
          order operations, report editing, and analytics.
        </p>
      </div>
    );
  }

  const updateOrderStatus = async (orderId: number, status: string) => {
    setActionError(null);
    try {
      await apiFetch(`/admin/orders/${orderId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to update order status");
    }
  };

  const retryOrderFulfillment = async (orderId: number) => {
    setActionError(null);
    setRetryingOrderId(orderId);
    try {
      const res = await apiFetch<{ ok: boolean; failureReason?: string }>(
        `/admin/orders/${orderId}/retry-fulfillment`,
        { method: "POST" },
      );
      if (!res.ok && res.failureReason) {
        setActionError(`Order #${orderId} retry failed: ${res.failureReason}`);
      }
      await queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetryingOrderId(null);
    }
  };

  const saveAndRegenerateReport = async () => {
    if (!editingReport) return;
    setSavingReport(true);
    try {
      await apiFetch(`/admin/reports/${editingReport.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          reportData: {
            executiveSummary: summaryDraft,
            sampleHeadline: headlineDraft,
          },
        }),
      });
      setEditingReport(null);
      await queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    } finally {
      setSavingReport(false);
    }
  };

  const createPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPromoCode.trim()) return;
    await apiFetch("/admin/promo-codes", {
      method: "POST",
      body: JSON.stringify({
        code: newPromoCode.trim(),
        discountType: "percent",
        discountValue: Number(newPromoPercent) || 10,
      }),
    });
    setNewPromoCode("");
    await queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
  };

  const handleTakedownSharePage = async (sharePageId: number) => {
    const reason = (takedownReasons[sharePageId] || "").trim();
    if (!reason) {
      setActionError("Please enter a takedown reason first.");
      return;
    }
    setTakingDownId(sharePageId);
    setActionError(null);
    try {
      await apiFetch(`/admin/share-pages/${sharePageId}/takedown`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setTakedownReasons((prev) => ({ ...prev, [sharePageId]: "" }));
      await queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Takedown failed");
    } finally {
      setTakingDownId(null);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="rydsell-mono text-[11px] uppercase tracking-widest text-[#E85D2A]">
            Internal Operations · Admin &amp; Concierge
          </span>
          <h1 className="rydsell-display mt-1 text-3xl font-bold">
            RydeSell Operations Console
          </h1>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
            data.emailMode === "aws_ses"
              ? "bg-emerald-100 text-emerald-800"
              : "bg-[#EFEDE8] text-[#5C606B]"
          }`}
        >
          Email: {data.emailMode === "aws_ses" ? "Amazon SES" : "dev_log"}
        </span>
      </div>

      {/* Metrics Strip (Separating Live Commercial vs Dev/Test Activity) */}
      {actionError && (
        <div className="mt-4 flex items-center gap-2 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl bg-white p-4 shadow-xs">
          <div className="text-[11px] font-medium text-[#5C606B]">
            Live Commercial Revenue
          </div>
          <div className="rydsell-display mt-1 text-2xl font-bold">
            {formatUsd(data.metrics.totalLiveRevenueCents)}
          </div>
          <div className="text-[11px] text-[#5C606B]">
            {data.metrics.livePaidOrders} live orders
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-xs">
          <div className="text-[11px] font-medium text-[#5C606B]">
            Test Mode Orders (Excluded)
          </div>
          <div className="rydsell-display mt-1 text-2xl font-bold text-amber-700">
            {formatUsd(data.metrics.totalTestRevenueCents)}
          </div>
          <div className="text-[11px] text-[#5C606B]">
            {data.metrics.testPaidOrders} dev/test orders
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-xs">
          <div className="text-[11px] font-medium text-[#5C606B]">
            Estimated AI Cost
          </div>
          <div className="rydsell-display mt-1 text-2xl font-bold">
            ${(data.metrics.totalAiCostUsdCents / 100).toFixed(4)}
          </div>
          <div className="text-[11px] text-[#5C606B]">
            Avg ${(data.metrics.avgAiCostPerOrderCents / 100).toFixed(4)} / order
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-xs">
          <div className="text-[11px] font-medium text-[#5C606B]">
            Review &amp; Revisions Queue
          </div>
          <div className="rydsell-display mt-1 text-2xl font-bold text-[#E85D2A]">
            {data.metrics.humanReviewQueueCount + data.metrics.openRevisionsCount}
          </div>
          <div className="text-[11px] text-[#5C606B]">
            {data.metrics.humanReviewQueueCount} reviews · {data.metrics.openRevisionsCount} revisions
          </div>
        </div>
      </div>

      {/* Recent Captured Leads (Read-Only) */}
      {data.recentLeads && data.recentLeads.length > 0 && (
        <section className="mt-6 rounded-2xl bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="rydsell-display text-base font-bold">
              Recent Leads ({data.recentLeads.length})
            </h2>
            <span className="text-[11px] text-[#5C606B]">
              Captured via intake email wall &amp; sign-ups
            </span>
          </div>
          <div className="mt-3 divide-y divide-black/[0.05]">
            {data.recentLeads.slice(0, 10).map((lead) => (
              <div
                key={lead.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[#0B0C0F]">{lead.email}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      lead.isGuest
                        ? "bg-[#EFEDE8] text-[#5C606B]"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {lead.isGuest ? "Guest" : "Signed-in"}
                  </span>
                </div>
                <span className="rydsell-mono text-[11px] text-[#5C606B]">
                  {new Date(lead.createdAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Tabs */}
      <div className="mt-6 flex flex-wrap gap-2">
        {(
          [
            ["orders", "Orders & Queue"],
            ["reports", "Reports & PDF Editor"],
            ["revisions", "Revisions & Concierge"],
            ["catalogue", "Products & Promos"],
            ["sharePages", `Share Pages (${data.sharePages?.length ?? 0})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
              tab === id
                ? "bg-[#0B0C0F] text-white"
                : "bg-white text-[#5C606B] hover:text-[#0B0C0F]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Share Pages Tab */}
      {tab === "sharePages" && (
        <div className="mt-5 space-y-3">
          {!data.sharePages || data.sharePages.length === 0 ? (
            <div className="rounded-2xl bg-white p-6 text-xs text-[#5C606B]">
              No public share pages created yet.
            </div>
          ) : (
            data.sharePages.map((sp) => (
              <div
                key={sp.id}
                className="rounded-2xl bg-white p-5 shadow-xs"
              >
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rydsell-mono text-xs font-bold text-[#0B0C0F]">
                        /car/{sp.slug}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                          sp.status === "published"
                            ? "bg-emerald-100 text-emerald-800"
                            : sp.status === "taken_down"
                              ? "bg-red-100 text-red-800"
                              : "bg-[#EFEDE8] text-[#5C606B]"
                        }`}
                      >
                        {sp.status.replace("_", " ")}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-bold text-[#0B0C0F]">
                      {sp.listingTitle}
                    </div>
                    <div className="mt-1 text-xs text-[#5C606B]">
                      {sp.ownerEmail || "Guest owner"} · {sp.photoCount} photos ·{" "}
                      {sp.inquiryCount} inquiries · Created{" "}
                      {new Date(sp.createdAt).toLocaleDateString()}
                    </div>
                    {sp.takedownReason && (
                      <div className="mt-1.5 text-xs font-medium text-red-700">
                        Taken down: {sp.takedownReason}
                      </div>
                    )}
                  </div>

                  {sp.status !== "taken_down" && sp.status !== "deleted" && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        value={takedownReasons[sp.id] ?? ""}
                        onChange={(e) =>
                          setTakedownReasons((prev) => ({
                            ...prev,
                            [sp.id]: e.target.value,
                          }))
                        }
                        placeholder="Takedown reason..."
                        className="min-h-[38px] rounded-xl border border-black/15 px-3 text-xs"
                      />
                      <button
                        type="button"
                        disabled={takingDownId === sp.id}
                        onClick={() => handleTakedownSharePage(sp.id)}
                        className="inline-flex min-h-[38px] shrink-0 items-center justify-center rounded-xl bg-red-600 px-3.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {takingDownId === sp.id ? "Taking Down..." : "Take Down"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Orders Tab */}
      {tab === "orders" && (
        <div className="mt-5 space-y-3">
          {data.orders.length === 0 ? (
            <div className="rounded-2xl bg-white p-6 text-xs text-[#5C606B]">
              No orders recorded yet.
            </div>
          ) : (
            data.orders.map((ord) => (
              <div
                key={ord.id}
                className="flex flex-col justify-between gap-3 rounded-2xl bg-white p-5 shadow-xs sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rydsell-mono text-xs font-bold">
                      ORDER #{ord.id}
                    </span>
                    <span className="rounded-full bg-[#EFEDE8] px-2.5 py-0.5 text-[10px] font-semibold uppercase">
                      {ord.status.replace("_", " ")}
                    </span>
                    {ord.isTestMode && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                        Test
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-[#5C606B]">
                    {ord.items?.map((i) => i.productName).join(", ")} ·{" "}
                    {formatUsd(ord.totalCents)}
                  </div>
                  {ord.fulfillmentNotes && (
                    <div className="mt-1 text-[11px] text-[#5C606B]">
                      {ord.fulfillmentNotes}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {ord.status === "fulfillment_failed" && (
                    <button
                      type="button"
                      disabled={retryingOrderId === ord.id}
                      onClick={() => retryOrderFulfillment(ord.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          retryingOrderId === ord.id ? "animate-spin" : ""
                        }`}
                      />
                      <span>Retry AI</span>
                    </button>
                  )}
                  <select
                    value={ord.status}
                    onChange={(e) => updateOrderStatus(ord.id, e.target.value)}
                    className="rounded-xl bg-[#F6F5F2] px-3 py-2 text-xs font-semibold"
                  >
                    <option value="pending_payment">Pending Payment</option>
                    <option value="paid">Paid</option>
                    <option value="fulfilling">Fulfilling</option>
                    <option value="fulfillment_failed">Fulfillment Failed</option>
                    <option value="human_review">Human Review</option>
                    <option value="delivered">Delivered</option>
                    <option value="refunded">Refunded</option>
                  </select>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Reports & Manual PDF Editor */}
      {tab === "reports" && (
        <div className="mt-5 space-y-4">
          {editingReport && (
            <div className="rounded-2xl border-2 border-[#0B0C0F] bg-white p-5">
              <div className="text-sm font-bold">
                Editing Report #{editingReport.id} (v{editingReport.version})
              </div>
              <label className="mt-3 block text-xs font-semibold text-[#5C606B]">
                Sample Listing Headline
              </label>
              <input
                value={headlineDraft}
                onChange={(e) => setHeadlineDraft(e.target.value)}
                className="mt-1 w-full rounded-xl border border-black/15 px-3 py-2 text-sm"
              />
              <label className="mt-3 block text-xs font-semibold text-[#5C606B]">
                Executive Summary
              </label>
              <textarea
                rows={4}
                value={summaryDraft}
                onChange={(e) => setSummaryDraft(e.target.value)}
                className="mt-1 w-full rounded-xl border border-black/15 px-3 py-2 text-sm"
              />
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  disabled={savingReport}
                  onClick={saveAndRegenerateReport}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B0C0F] px-4 py-2 text-xs font-semibold text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${savingReport ? "animate-spin" : ""}`} />
                  <span>Save &amp; Regenerate PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingReport(null)}
                  className="rounded-xl bg-[#EFEDE8] px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {data.reports.map((rep) => (
            <div
              key={rep.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-5 shadow-xs"
            >
              <div>
                <div className="text-sm font-bold">
                  {rep.reportData?.vehicleTitle || `Report #${rep.id}`} · v{rep.version}
                </div>
                <div className="mt-0.5 text-xs text-[#5C606B]">
                  Order #{rep.orderId} · Status: {rep.status} · QC{" "}
                  {rep.qcPassed ? "Passed" : "Failed"}
                </div>
                {rep.status === "failed" && rep.qcNotes?.length > 0 && (
                  <div className="mt-1 text-[11px] text-red-700">
                    {rep.qcNotes.join("; ")}
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                {rep.status === "failed" ? (
                  <button
                    type="button"
                    disabled={retryingOrderId === rep.orderId}
                    onClick={() => retryOrderFulfillment(rep.orderId)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        retryingOrderId === rep.orderId ? "animate-spin" : ""
                      }`}
                    />
                    <span>Retry Generation</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingReport(rep);
                        setSummaryDraft(rep.reportData?.executiveSummary ?? "");
                        setHeadlineDraft(rep.reportData?.sampleHeadline ?? "");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#EFEDE8] px-3.5 py-2 text-xs font-semibold"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Edit &amp; Regenerate</span>
                    </button>
                    {rep.pdfObjectPath && (
                      <a
                        href={getReportDownloadUrl(rep.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B0C0F] px-3.5 py-2 text-xs font-semibold text-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>PDF</span>
                      </a>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Revisions & Concierge */}
      {tab === "revisions" && (
        <div className="mt-5 space-y-3">
          {data.revisions.length === 0 ? (
            <div className="rounded-2xl bg-white p-6 text-xs text-[#5C606B]">
              No customer revision requests yet.
            </div>
          ) : (
            data.revisions.map((rev) => (
              <div
                key={rev.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-5 shadow-xs"
              >
                <div>
                  <div className="text-xs font-bold">
                    Order #{rev.orderId} · {rev.status.toUpperCase()}
                  </div>
                  <p className="mt-1 text-sm">{rev.requestText}</p>
                </div>
                {rev.status !== "completed" && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/admin/revisions/${rev.id}`, {
                        method: "PATCH",
                        body: JSON.stringify({
                          status: "completed",
                          staffResponse: "Updated and regenerated in your dashboard.",
                        }),
                      });
                      await queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Mark Resolved</span>
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Catalogue & Promo Codes */}
      {tab === "catalogue" && (
        <div className="mt-5 grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            <h2 className="rydsell-display text-lg font-bold">
              Configurable Product Catalogue
            </h2>
            {data.products.map((prod) => (
              <div
                key={prod.id}
                className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-xs"
              >
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <span>{prod.name}</span>
                    {!prod.active && (
                      <span className="rounded-full bg-[#EFEDE8] px-2 py-0.5 text-[10px] font-semibold text-[#5C606B]">
                        Hidden (Inactive)
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#5C606B]">{prod.tagline}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rydsell-display text-base font-bold">
                    {formatUsd(prod.priceCents)}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextDollars = window.prompt(
                        `New USD price for ${prod.name}:`,
                        String(prod.priceCents / 100),
                      );
                      if (!nextDollars) return;
                      const cents = Math.round(Number(nextDollars) * 100);
                      if (Number.isNaN(cents) || cents < 0) return;
                      await apiFetch(`/admin/products/${prod.id}`, {
                        method: "PATCH",
                        body: JSON.stringify({ priceCents: cents }),
                      });
                      await queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
                      await queryClient.invalidateQueries({ queryKey: ["catalogue"] });
                    }}
                    className="rounded-xl bg-[#EFEDE8] px-3 py-1.5 text-xs font-semibold"
                  >
                    Edit Price
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-4 lg:col-span-5">
            <h2 className="rydsell-display text-lg font-bold">Promo Codes</h2>
            <form
              onSubmit={createPromo}
              className="flex gap-2 rounded-2xl bg-white p-4 shadow-xs"
            >
              <input
                value={newPromoCode}
                onChange={(e) => setNewPromoCode(e.target.value)}
                placeholder="CODE (e.g. SPRING25)"
                className="flex-1 rounded-xl border border-black/15 px-3 py-2 text-xs uppercase"
              />
              <input
                type="number"
                value={newPromoPercent}
                onChange={(e) => setNewPromoPercent(e.target.value)}
                className="w-16 rounded-xl border border-black/15 px-2 py-2 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-xl bg-[#0B0C0F] px-3 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add %</span>
              </button>
            </form>

            <div className="space-y-2">
              {data.promoCodes.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl bg-white px-4 py-3 text-xs shadow-xs"
                >
                  <span className="rydsell-mono font-bold">{p.code}</span>
                  <span className="text-[#5C606B]">
                    {p.discountValue}% off · {p.currentRedemptions} used
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

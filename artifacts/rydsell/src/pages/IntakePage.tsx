import React, { useEffect, useRef, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Download,
  Loader2,
  Lock,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Star,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  ApiError,
  apiFetch,
  formatUsd,
  getPrivateStorageUrl,
  getReportDownloadUrl,
  type CountryProfile,
  type PricingQuote,
  type Product,
  type SubmissionBundle,
} from "@/lib/api";
import {
  ProcessingStageView,
  type IntakePipelineStage,
} from "@/components/intake/ProcessingStageView";
import { DossierPreviewView } from "@/components/intake/DossierPreviewView";
import { VoiceEmailWall } from "@/components/intake/VoiceEmailWall";
import { trackEvent } from "@/lib/analytics";
import { trackInitiateCheckout } from "@/lib/tracking";

type IntakeStep = "voice" | "photos" | "scan" | "preview";

const GUIDANCE_CHIPS: { id: string; label: string; keywords: RegExp }[] = [
  {
    id: "ymmt",
    label: "Year / Make / Model",
    keywords: /\b(19|20)\d{2}\b|\b(toyota|honda|bmw|ford|porsche|audi|mercedes|tesla|lexus|subaru|mazda|chevy|chevrolet|nissan|volkswagen|vw|jeep|volvo|hyundai|kia|acura|infiniti|dodge|ram|gmc)\b/i,
  },
  {
    id: "mileage",
    label: "Mileage & Title",
    keywords: /\b(mile|miles|km|kilomet|odometer|title|owner|owners|clean title|salvage|lien)\b/i,
  },
  {
    id: "service",
    label: "Service History",
    keywords: /\b(service|dealer|maintenance|oil|brake|brakes|tire|tyre|record|records|receipt|warranty|timing)\b/i,
  },
  {
    id: "flaws",
    label: "Known Flaws",
    keywords: /\b(scratch|scuff|dent|chip|ding|crack|wear|flaw|issue|defect|rust|blemish|paint|bumper)\b/i,
  },
  {
    id: "photos",
    label: "Photo Walkaround",
    keywords: /\b(photo|photos|picture|interior|exterior|wheel|rim|cabin|dash|trunk|boot)\b/i,
  },
];

const PHOTO_CATEGORIES = [
  "Front exterior",
  "Rear exterior",
  "Left side",
  "Right side",
  "Interior",
  "Dashboard",
  "Odometer",
  "Seats",
  "Tyres",
  "Engine bay",
  "Service records",
  "Visible damage",
  "Additional photographs",
];

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ""));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

interface IntakePageProps {
  onDarkStageChange: (dark: boolean) => void;
}

export function IntakePage({ onDarkStageChange }: IntakePageProps) {
  const [, params] = useRoute("/intake/:id");
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const submissionId = Number(params?.id);

  const [step, setStep] = useState<IntakeStep>("voice");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Voice recording state
  const [recStatus, setRecStatus] = useState<"idle" | "recording" | "paused" | "recorded">("idle");
  const [elapsed, setElapsed] = useState<number>(0);
  const [waveBars, setWaveBars] = useState<number[]>(() =>
    Array.from({ length: 30 }, (_, i) => {
      const centerDist = Math.abs(i - 14.5) / 14.5;
      return Math.round(14 + (1 - centerDist) * 16 + Math.sin(i * 0.6) * 4);
    }),
  );
  const [language, setLanguage] = useState("English (US)");
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [manualNote, setManualNote] = useState("");
  const [showNotesBox, setShowNotesBox] = useState(false);
  const [manualCheckedChips, setManualCheckedChips] = useState<Record<string, boolean>>({});
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [micPermissionHint, setMicPermissionHint] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioElemRef = useRef<HTMLAudioElement | null>(null);
  const audioFileRef = useRef<HTMLInputElement | null>(null);
  const notesTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Photo upload state
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Real-stage processing state (no fake percentage timer)
  const [pipelineStage, setPipelineStage] = useState<IntakePipelineStage>("uploading");

  // Stripe cancel redirect notice
  const [checkoutCancelled, setCheckoutCancelled] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("cancelled") === "1";
  });

  // Fact editing state
  const [editingFactId, setEditingFactId] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState("");

  // Checkout / Upsell modal state
  const [checkoutProductSlug, setCheckoutProductSlug] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const [activeQuote, setActiveQuote] = useState<PricingQuote | null>(null);
  const [promoApplied, setPromoApplied] = useState<string | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [pendingTestOrderId, setPendingTestOrderId] = useState<number | null>(null);
  const [checkoutCompleteOrderId, setCheckoutCompleteOrderId] = useState<number | null>(null);

  const { data: catalogue } = useQuery<{
    products: Product[];
    countries: CountryProfile[];
    paymentMode: string;
  }>({
    queryKey: ["catalogue"],
    queryFn: () => apiFetch("/catalogue"),
  });

  const { data: bundle, isLoading } = useQuery<SubmissionBundle>({
    queryKey: ["submission", submissionId],
    queryFn: () => apiFetch<SubmissionBundle>(`/submissions/${submissionId}`),
    enabled: !Number.isNaN(submissionId) && submissionId > 0,
  });

  const { data: emailStatus, isLoading: emailStatusLoading } = useQuery<{
    voiceUnlocked: boolean;
    email: string | null;
  }>({
    queryKey: ["intake-email-status"],
    queryFn: () => apiFetch("/intake/email-status"),
    staleTime: 30_000,
  });

  const [localUnlockedEmail, setLocalUnlockedEmail] = useState<string | null>(null);
  const [forceEmailWall, setForceEmailWall] = useState(false);

  const resolvedVoiceEmail = localUnlockedEmail ?? emailStatus?.email ?? null;
  const voiceUnlocked =
    !forceEmailWall && (Boolean(localUnlockedEmail) || Boolean(emailStatus?.voiceUnlocked));

  // Jump straight to preview if already processed on initial load or ?step=preview
  const initializedRef = useRef(false);
  useEffect(() => {
    if (bundle && !initializedRef.current) {
      initializedRef.current = true;
      setLanguage(bundle.submission.language || "English (US)");
      const searchParams = new URLSearchParams(window.location.search);
      const requestedStep = searchParams.get("step");
      const cancelled = searchParams.get("cancelled") === "1";
      if (cancelled) {
        setCheckoutCancelled(true);
      }
      if (bundle.submission.previewData || (requestedStep === "preview" && bundle.submission.previewData)) {
        setStep("preview");
      }
    }
  }, [bundle]);

  useEffect(() => {
    onDarkStageChange(step === "voice" || step === "scan");
    return () => onDarkStageChange(false);
  }, [step, onDarkStageChange]);

  // Recording timer & live waveform animation
  useEffect(() => {
    if (recStatus !== "recording") {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }

    const start = Date.now() - elapsed * 1000;
    const timer = window.setInterval(() => {
      const next = (Date.now() - start) / 1000;
      setElapsed(next);
      if (next >= 300) {
        stopRecording();
      }
    }, 100);

    const drawWave = () => {
      if (analyserRef.current) {
        const data = new Uint8Array(analyserRef.current.frequencyBinCount);
        analyserRef.current.getByteFrequencyData(data);
        setWaveBars(
          Array.from({ length: 30 }, (_, idx) => {
            const val = data[Math.floor((idx / 30) * data.length)] ?? 0;
            return Math.max(12, Math.min(100, Math.round((val / 255) * 100)));
          }),
        );
      } else {
        const t = Date.now() / 180;
        setWaveBars(
          Array.from({ length: 30 }, (_, idx) =>
            Math.max(12, Math.min(92, Math.round(40 + Math.sin(t + idx * 0.45) * 28))),
          ),
        );
      }
      rafRef.current = requestAnimationFrame(drawWave);
    };
    rafRef.current = requestAnimationFrame(drawWave);

    return () => {
      window.clearInterval(timer);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [recStatus]);

  const startRecording = async () => {
    setErrorMsg(null);
    setMicPermissionHint(null);

    if (recStatus === "paused" && mediaRecorderRef.current?.state === "paused") {
      mediaRecorderRef.current.resume();
      setRecStatus("recording");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/mp4")
          ? "audio/mp4"
          : "";

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        setRecordedBlob(blob);
        if (recordedUrl) URL.revokeObjectURL(recordedUrl);
        setRecordedUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((tr) => tr.stop());
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setElapsed(0);
      setRecStatus("recording");
    } catch {
      setMicPermissionHint(
        "Microphone permission was unavailable in this browser window. You can upload an audio file or type your vehicle notes below.",
      );
    }
  };

  const pauseRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.pause();
    }
    setRecStatus("paused");
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    setRecStatus("recorded");
  };

  const resetRecording = () => {
    stopRecording();
    setRecordedBlob(null);
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedUrl(null);
    setElapsed(0);
    setRecStatus("idle");
    setIsPlaying(false);
  };

  const togglePlayback = () => {
    if (!recordedUrl) return;
    if (!audioElemRef.current || audioElemRef.current.src !== recordedUrl) {
      audioElemRef.current = new Audio(recordedUrl);
      audioElemRef.current.onended = () => setIsPlaying(false);
    }
    if (isPlaying) {
      audioElemRef.current.pause();
      setIsPlaying(false);
    } else {
      audioElemRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const handleExistingAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRecordedBlob(file);
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedUrl(URL.createObjectURL(file));
    setRecStatus("recorded");
    setErrorMsg(null);
  };

  const saveVoiceAndContinue = async () => {
    setErrorMsg(null);
    const hasExistingAudio = (bundle?.audioUploads?.length ?? 0) > 0;
    if (!recordedBlob && !manualNote.trim() && !hasExistingAudio) {
      setErrorMsg("Please record a voice note, upload an audio file, or add a brief note about your car.");
      return;
    }

    if (recordedBlob || manualNote.trim()) {
      setUploadingAudio(true);
      try {
        const audioBase64 = recordedBlob ? await blobToBase64(recordedBlob) : undefined;
        const audioResult = await apiFetch<{
          audioUpload: { transcriptText: string | null; status: string };
        }>(`/submissions/${submissionId}/audio`, {
          method: "POST",
          body: JSON.stringify({
            audioBase64,
            fileName: recordedBlob instanceof File ? recordedBlob.name : "voice-note.webm",
            mimeType: recordedBlob?.type || "audio/webm",
            durationSec: elapsed > 0 ? Number(elapsed.toFixed(1)) : null,
            manualTranscript: manualNote.trim() || undefined,
          }),
        });
        trackEvent("voice_note_uploaded", {
          input_type: recordedBlob ? "recording" : "typed_note",
          transcribed: Boolean(audioResult.audioUpload.transcriptText),
        });
        await apiFetch(`/submissions/${submissionId}/vehicle`, {
          method: "PATCH",
          body: JSON.stringify({ language }),
        });
        await queryClient.invalidateQueries({ queryKey: ["submission", submissionId] });
        setRecordedBlob(null);
        setManualNote("");
      } catch (err) {
        if (err instanceof ApiError && err.status === 403 && err.code === "EMAIL_REQUIRED") {
          setLocalUnlockedEmail(null);
          setForceEmailWall(true);
          void queryClient.invalidateQueries({ queryKey: ["intake-email-status"] });
          setErrorMsg(err.message);
          setUploadingAudio(false);
          return;
        }
        if (err instanceof ApiError && err.status === 429) {
          setErrorMsg(err.message);
          setUploadingAudio(false);
          return;
        }
        setErrorMsg(err instanceof Error ? err.message : "Failed to save audio");
        setUploadingAudio(false);
        return;
      }
      setUploadingAudio(false);
    }

    setStep("photos");
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploadingPhotos(true);
    setErrorMsg(null);
    let successfulUploads = 0;

    try {
      for (const file of files) {
        // Step 1: Request presigned App Storage URL
        const { uploadURL, objectPath } = await apiFetch<{
          uploadURL: string;
          objectPath: string;
        }>("/storage/uploads/request-url", {
          method: "POST",
          body: JSON.stringify({
            name: file.name,
            size: file.size,
            contentType: file.type || "image/jpeg",
          }),
        });

        // Step 2: Upload bytes directly to private App Storage
        const putRes = await fetch(uploadURL, {
          method: "PUT",
          headers: { "Content-Type": file.type || "image/jpeg" },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Upload failed for ${file.name}`);
        }

        // Step 3: Register photo metadata in PostgreSQL
        await apiFetch(`/submissions/${submissionId}/photos`, {
          method: "POST",
          body: JSON.stringify({
            objectPath,
            fileName: file.name,
            mimeType: file.type || "image/jpeg",
            fileSizeBytes: file.size,
            category: "Additional photographs",
          }),
        });
        successfulUploads += 1;
      }

      await queryClient.invalidateQueries({ queryKey: ["submission", submissionId] });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Photo upload failed");
    } finally {
      if (successfulUploads > 0) {
        trackEvent("vehicle_photos_uploaded", { photo_count: successfulUploads });
      }
      setUploadingPhotos(false);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  };

  const runAiExtraction = async () => {
    setErrorMsg(null);
    setStep("scan");
    setPipelineStage("uploading");

    try {
      await apiFetch(`/submissions/${submissionId}/vehicle`, {
        method: "PATCH",
        body: JSON.stringify({ privacyConsent: true, language }),
      });

      const hasPendingAudio = (bundle?.audioUploads ?? []).some(
        (a) => !a.transcriptText || a.status !== "transcribed",
      );
      const hasPhotos = (bundle?.imageUploads?.length ?? 0) > 0;

      if (hasPendingAudio) {
        setPipelineStage("transcribing");
      } else if (hasPhotos) {
        setPipelineStage("reading_photos");
      } else {
        setPipelineStage("building_dossier");
      }

      await apiFetch(`/submissions/${submissionId}/process`, {
        method: "POST",
        body: JSON.stringify({ force: !bundle?.submission.previewData }),
      });

      setPipelineStage("building_dossier");
      await queryClient.invalidateQueries({ queryKey: ["submission", submissionId] });
      trackEvent("vehicle_preview_generated", {
        photo_count: bundle?.imageUploads?.length ?? 0,
        has_voice_note: (bundle?.audioUploads?.length ?? 0) > 0,
      });
      setStep("preview");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "AI analysis failed");
      setStep("photos");
    }
  };

  const confirmFact = async (factId: number) => {
    await apiFetch(`/submissions/${submissionId}/facts/${factId}`, {
      method: "PATCH",
      body: JSON.stringify({ confirm: true }),
    });
    await queryClient.invalidateQueries({ queryKey: ["submission", submissionId] });
  };

  const saveFactEdit = async (factId: number) => {
    if (!editingValue.trim()) return;
    await apiFetch(`/submissions/${submissionId}/facts/${factId}`, {
      method: "PATCH",
      body: JSON.stringify({ extractedValue: editingValue.trim(), confirm: true }),
    });
    setEditingFactId(null);
    await queryClient.invalidateQueries({ queryKey: ["submission", submissionId] });
  };

  const openCheckoutModal = async (productSlug: string) => {
    setCheckoutProductSlug(productSlug);
    setPendingTestOrderId(null);
    setCheckoutCompleteOrderId(null);
    setPromoApplied(null);
    setPromoInput("");
    setErrorMsg(null);

    try {
      const res = await apiFetch<{ quote: PricingQuote; promoApplied: string | null }>(
        "/catalogue/quote",
        {
          method: "POST",
          body: JSON.stringify({ submissionId, productSlug }),
        },
      );
      setActiveQuote(res.quote);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not calculate quote");
    }
  };

  const applyPromoCode = async () => {
    if (!checkoutProductSlug || !promoInput.trim()) return;
    setErrorMsg(null);
    try {
      const res = await apiFetch<{ quote: PricingQuote; promoApplied: string | null }>(
        "/catalogue/quote",
        {
          method: "POST",
          body: JSON.stringify({
            submissionId,
            productSlug: checkoutProductSlug,
            promoCode: promoInput.trim(),
          }),
        },
      );
      setActiveQuote(res.quote);
      setPromoApplied(res.promoApplied);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Invalid promo code");
    }
  };

  const startCheckout = async () => {
    if (!checkoutProductSlug) return;
    setCheckoutBusy(true);
    setErrorMsg(null);
    try {
      trackInitiateCheckout({
        valueUsd: (activeQuote?.totalCents ?? 0) / 100,
        productSlug: checkoutProductSlug,
      });
      const res = await apiFetch<{
        orderId: number;
        provider: string;
        isTestMode: boolean;
        checkoutUrl: string | null;
      }>("/checkout/create", {
        method: "POST",
        body: JSON.stringify({
          submissionId,
          productSlug: checkoutProductSlug,
          promoCode: promoApplied || undefined,
        }),
      });
      trackEvent("checkout_started", {
        product_slug: checkoutProductSlug,
        value_usd: (activeQuote?.totalCents ?? 0) / 100,
        payment_provider: res.provider,
        test_mode: res.isTestMode,
      });

      if (res.checkoutUrl) {
        window.location.href = res.checkoutUrl;
        return;
      }

      setPendingTestOrderId(res.orderId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Checkout failed");
    } finally {
      setCheckoutBusy(false);
    }
  };

  const confirmDevTestPayment = async () => {
    if (!pendingTestOrderId) return;
    setCheckoutBusy(true);
    setErrorMsg(null);
    try {
      await apiFetch(`/checkout/dev-confirm/${pendingTestOrderId}`, {
        method: "POST",
        body: JSON.stringify({ idempotencyKey: `ui_${pendingTestOrderId}` }),
      });
      await queryClient.invalidateQueries({ queryKey: ["submission", submissionId] });
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      setCheckoutCompleteOrderId(pendingTestOrderId);
      setPendingTestOrderId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Payment confirmation failed");
    } finally {
      setCheckoutBusy(false);
    }
  };

  if (isLoading || !bundle) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#E85D2A]" />
      </div>
    );
  }

  const activeCountry = catalogue?.countries.find(
    (c) => c.code === (bundle.vehicle?.countryCode || "US"),
  );
  const localSymbol = activeCountry?.currencySymbol ?? "$";
  const localCurrency = activeCountry?.currency ?? "USD";
  const ownedSlugs = new Set(bundle.entitlements.map((e) => e.productSlug));
  const latestReport = bundle.reports.find((r) => r.status === "ready" && r.pdfObjectPath) ?? null;
  const failedReport = bundle.reports.find((r) => r.status === "failed") ?? null;
  const leadPhoto =
    bundle.imageUploads.find((p) => p.isLead) ?? bundle.imageUploads[0] ?? null;
  const vehicleTitle =
    [bundle.vehicle?.year, bundle.vehicle?.make, bundle.vehicle?.model, bundle.vehicle?.trim]
      .filter(Boolean)
      .join(" ") || "Your Vehicle";

  // Combine only REAL transcript text (manualNote + saved transcripts — never fake live transcript)
  const realTranscriptText = [
    manualNote,
    ...bundle.audioUploads.map((a) => a.transcriptText || ""),
  ]
    .join(" ")
    .trim();

  const coveredChipMap: Record<string, boolean> = {};
  for (const chip of GUIDANCE_CHIPS) {
    const manual = manualCheckedChips[chip.id];
    if (typeof manual === "boolean") {
      coveredChipMap[chip.id] = manual;
    } else if (chip.id === "photos" && bundle.imageUploads.length > 0) {
      coveredChipMap[chip.id] = true;
    } else if (realTranscriptText.length > 0 && chip.keywords.test(realTranscriptText)) {
      coveredChipMap[chip.id] = true;
    } else {
      coveredChipMap[chip.id] = false;
    }
  }
  const coveredCount = Object.values(coveredChipMap).filter(Boolean).length;
  const totalAudioDurationSec = bundle.audioUploads.reduce(
    (sum, a) => sum + (a.durationSec ?? 0),
    elapsed > 0 ? elapsed : 0,
  );

  const stepTabs: { id: IntakeStep; label: string }[] = [
    { id: "voice", label: "01 Voice" },
    { id: "photos", label: "02 Photos" },
    { id: "scan", label: "03 AI Scan" },
    { id: "preview", label: "04 Preview" },
  ];

  return (
    <div className="mx-auto max-w-4xl px-4 pb-28 pt-4 sm:px-6 sm:pt-8">
      {/* Compact Stepper */}
      <div className="rydsell-no-scrollbar mb-5 flex items-center gap-1.5 overflow-x-auto">
        {stepTabs.map((t) => {
          const active = step === t.id;
          const dark = step === "voice" || step === "scan";
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                if (t.id !== "scan") setStep(t.id);
              }}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                active
                  ? dark
                    ? "bg-white text-[#0B0C0F]"
                    : "bg-[#0B0C0F] text-white"
                  : dark
                    ? "bg-white/10 text-white/65"
                    : "bg-black/[0.05] text-[#5C606B]"
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="mb-4 flex items-center gap-2 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-500">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <AnimatePresence mode="wait">
        {/* ======================== STEP 01: VOICE STUDIO ======================== */}
        {step === "voice" && (
          <motion.section
            key="voice"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="rydsell-mono text-[11px] uppercase tracking-widest text-[#E85D2A]">
                  Step 01 · Voice-First Car Intake
                </span>
                <h1 className="rydsell-display mt-1 text-2xl font-bold text-white sm:text-3xl">
                  Tell us about your car.
                </h1>
              </div>

              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                aria-label="Recording language"
                className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white focus:outline-none"
              >
                <option value="English (US)" className="text-black">English (US)</option>
                <option value="English (UK)" className="text-black">English (UK)</option>
                <option value="Español" className="text-black">Español</option>
                <option value="Français" className="text-black">Français</option>
                <option value="Deutsch" className="text-black">Deutsch</option>
              </select>
            </div>

            <p className="mt-2 text-sm text-white/60">
              Don&apos;t worry about remembering everything. Just speak naturally
              — or upload an existing audio clip.
            </p>

            {emailStatusLoading && !voiceUnlocked ? (
              <div className="mt-5 flex min-h-[220px] items-center justify-center rounded-[28px] border border-white/10 bg-[#14161C] p-6">
                <Loader2 className="h-5 w-5 animate-spin text-[#E85D2A]" />
              </div>
            ) : !voiceUnlocked ? (
              <VoiceEmailWall
                initialEmail={resolvedVoiceEmail ?? ""}
                onUnlocked={(savedEmail) => {
                  setLocalUnlockedEmail(savedEmail);
                  setForceEmailWall(false);
                  setErrorMsg(null);
                  void queryClient.invalidateQueries({ queryKey: ["intake-email-status"] });
                  void queryClient.invalidateQueries({ queryKey: ["me"] });
                }}
              />
            ) : (
              <>
            {/* Studio Console */}
            <div className="mt-5 rounded-[28px] border border-white/10 bg-[#14161C] p-5 shadow-2xl sm:p-8">
              <div className="flex items-center justify-between text-xs">
                <div className="inline-flex items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      recStatus === "recording"
                        ? "animate-pulse bg-[#E85D2A] shadow-[0_0_10px_#E85D2A]"
                        : recStatus === "recorded"
                          ? "bg-emerald-400"
                          : "bg-[#E85D2A]/60"
                    }`}
                  />
                  <span className="font-medium text-white/85">
                    {recStatus === "idle" && "Studio ready · Tap mic to speak"}
                    {recStatus === "recording" && "Recording live audio"}
                    {recStatus === "paused" && "Recording paused"}
                    {recStatus === "recorded" && "Audio ready to continue"}
                  </span>
                </div>
                <span className="rydsell-mono text-sm font-semibold text-white">
                  {formatTimer(elapsed)}
                </span>
              </div>

              {/* 30-bar #E85D2A Waveform */}
              <div className="my-7 flex h-24 items-center justify-center gap-[4px] sm:gap-[5px]">
                {waveBars.map((h, i) => {
                  const active = recStatus === "recording" || isPlaying;
                  const distFromCenter = Math.abs(i - 14.5) / 14.5;
                  const idleOpacity = Math.max(0.2, 0.52 - distFromCenter * 0.34);
                  return (
                    <div
                      key={i}
                      className="w-1.5 rounded-full transition-all duration-100 sm:w-2"
                      style={{
                        height: `${active ? h : 14 + Math.round((1 - distFromCenter) * 20) + (i % 3) * 3}%`,
                        backgroundColor: "#E85D2A",
                        opacity: active ? Math.max(0.45, 1 - distFromCenter * 0.3) : idleOpacity,
                      }}
                    />
                  );
                })}
              </div>

              {/* Primary Studio Controls (>= 48px tap targets) */}
              <div className="flex flex-col items-center gap-4">
                <input
                  ref={audioFileRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleExistingAudioUpload}
                  className="hidden"
                />

                {recStatus === "idle" && (
                  <div className="flex items-center justify-center gap-4">
                    <button
                      type="button"
                      onClick={() => audioFileRef.current?.click()}
                      aria-label="Upload existing audio file"
                      title="Upload existing audio"
                      className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-white/85 transition hover:bg-white/12"
                    >
                      <Upload className="h-5 w-5" />
                    </button>

                    <button
                      type="button"
                      onClick={startRecording}
                      aria-label="Start recording"
                      className="relative flex h-20 w-20 items-center justify-center rounded-full bg-[#E85D2A] text-white shadow-[0_0_40px_rgba(232,93,42,0.45)] transition hover:scale-105 active:scale-95"
                    >
                      <span className="rydsell-pulse-ring absolute inset-0 rounded-full border-2 border-[#E85D2A]" />
                      <Mic className="h-8 w-8" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowNotesBox(true);
                        window.setTimeout(() => notesTextareaRef.current?.focus(), 60);
                      }}
                      className="inline-flex min-h-[48px] items-center rounded-full border border-white/15 bg-white/[0.06] px-4 text-xs font-semibold text-white/85 transition hover:bg-white/12"
                    >
                      Type notes instead
                    </button>
                  </div>
                )}

                {(recStatus === "recording" || recStatus === "paused") && (
                  <div className="flex w-full max-w-sm items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={recStatus === "recording" ? pauseRecording : startRecording}
                      aria-label={recStatus === "recording" ? "Pause recording" : "Resume recording"}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition hover:bg-white/15"
                    >
                      {recStatus === "recording" ? (
                        <Pause className="h-5 w-5" />
                      ) : (
                        <Play className="ml-0.5 h-5 w-5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={stopRecording}
                      className="inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-full bg-[#E85D2A] px-5 text-sm font-semibold text-white shadow-[0_8px_28px_rgba(232,93,42,0.38)] transition hover:bg-[#d6501f]"
                    >
                      <Square className="h-4 w-4 fill-current" />
                      <span>Stop &amp; Continue</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => audioFileRef.current?.click()}
                      aria-label="Upload existing audio file"
                      title="Upload existing audio"
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition hover:bg-white/15"
                    >
                      <Upload className="h-5 w-5" />
                    </button>
                  </div>
                )}

                {recStatus === "recorded" && (
                  <div className="flex w-full max-w-sm items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={resetRecording}
                      aria-label="Delete and re-record"
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white"
                    >
                      <RotateCcw className="h-5 w-5" />
                    </button>

                    <button
                      type="button"
                      onClick={togglePlayback}
                      aria-label={isPlaying ? "Pause playback" : "Play recording"}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-[#0B0C0F] shadow-lg"
                    >
                      {isPlaying ? (
                        <Pause className="h-5 w-5 fill-current" />
                      ) : (
                        <Play className="ml-0.5 h-5 w-5 fill-current" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={saveVoiceAndContinue}
                      disabled={uploadingAudio}
                      className="inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-full bg-[#E85D2A] px-5 text-sm font-semibold text-white shadow-[0_8px_28px_rgba(232,93,42,0.38)] disabled:opacity-50"
                    >
                      {uploadingAudio ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <span>Continue to Photos</span>
                          <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                    </button>
                  </div>
                )}

                {micPermissionHint && (
                  <p className="max-w-md text-center text-xs text-amber-300">
                    {micPermissionHint}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-white/50">
                  <span>Max 5 min · Private storage</span>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowNotesBox(true);
                      window.setTimeout(() => notesTextareaRef.current?.focus(), 60);
                    }}
                    className="underline decoration-white/30 underline-offset-4 hover:text-white"
                  >
                    Type notes instead
                  </button>
                </div>
              </div>
            </div>

            {/* Interactive Guidance Checklist */}
            <div className="mt-5 rounded-2xl border border-white/10 bg-[#14161C]/80 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white/80">
                  Helpful topics to cover (tap to check off)
                </span>
                <span className="rydsell-mono text-xs font-semibold text-[#E85D2A]">
                  {coveredCount} of 5 covered
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {GUIDANCE_CHIPS.map((chip) => {
                  const checked = Boolean(coveredChipMap[chip.id]);
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() =>
                        setManualCheckedChips((prev) => ({
                          ...prev,
                          [chip.id]: !checked,
                        }))
                      }
                      aria-pressed={checked}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                        checked
                          ? "border-[#E85D2A]/55 bg-[#E85D2A]/16 text-white"
                          : "border-white/12 bg-white/[0.04] text-white/70 hover:bg-white/[0.08]"
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5 text-[#E85D2A]" strokeWidth={2.5} />}
                      <span>{chip.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Written Note / Quick Dictation Fallback */}
            <div
              className={`mt-4 rounded-2xl border bg-white/[0.04] p-4 transition ${
                showNotesBox ? "border-[#E85D2A]/50" : "border-white/10"
              }`}
            >
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-white/55">
                Type notes instead (or add extra vehicle details)
              </label>
              <textarea
                ref={notesTextareaRef}
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                rows={3}
                placeholder="Example: 2021 BMW M340i, 31,000 miles, 1 owner, full dealer service history, clean title, small scuff on rear bumper, hoping for $44,500 within 3 weeks."
                className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white placeholder:text-white/30 focus:border-[#E85D2A]/60 focus:outline-none"
              />
            </div>

            {/* Saved Recordings */}
            {bundle.audioUploads.length > 0 && (
              <div className="mt-4 space-y-2">
                {bundle.audioUploads.map((aud) => (
                  <div
                    key={aud.id}
                    className="rounded-2xl border border-emerald-400/20 bg-emerald-400/10 p-3.5 text-xs text-emerald-100"
                  >
                    <div className="font-semibold">
                      Saved voice clip · {aud.fileName}
                    </div>
                    {aud.transcriptText && (
                      <p className="mt-1 text-white/80">{aud.transcriptText}</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="mt-7 flex justify-end">
              <button
                type="button"
                onClick={saveVoiceAndContinue}
                disabled={uploadingAudio}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-white px-6 py-4 text-sm font-semibold text-[#0B0C0F] transition hover:bg-white/90 disabled:opacity-50 sm:w-auto"
              >
                {uploadingAudio ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Saving &amp; Transcribing...</span>
                  </>
                ) : (
                  <>
                    <span>Continue to Photos</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
              </>
            )}
          </motion.section>
        )}

        {/* ======================== STEP 02: PHOTO UPLOAD ======================== */}
        {step === "photos" && (
          <motion.section
            key="photos"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
          >
            <span className="rydsell-mono text-[11px] uppercase tracking-widest text-[#E85D2A]">
              Step 02 · Private Photo Upload
            </span>
            <h1 className="rydsell-display mt-1 text-2xl font-bold sm:text-3xl">
              Upload photos of your vehicle.
            </h1>
            <p className="mt-1 text-xs text-[#5C606B]">
              Optional categories, mobile camera ready. Photos stay in private
              storage and are never published.
            </p>

            <div className="mt-5 rounded-[24px] border-2 border-dashed border-black/15 bg-white p-6 text-center">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handlePhotoUpload}
                className="hidden"
              />
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F6F5F2]">
                <Camera className="h-5 w-5" />
              </div>
              <h2 className="rydsell-display mt-3 text-lg font-bold">
                Drop photos or capture with your phone
              </h2>
              <p className="mx-auto mt-1 max-w-md text-xs text-[#5C606B]">
                Exterior angles, interior, odometer, tyres, service records, or
                visible blemishes. No VIN or ownership papers required.
              </p>
              <button
                type="button"
                disabled={uploadingPhotos}
                onClick={() => photoInputRef.current?.click()}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#0B0C0F] px-5 py-2.5 text-xs font-semibold text-white"
              >
                {uploadingPhotos ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span>{uploadingPhotos ? "Uploading privately..." : "Select or Capture Photos"}</span>
              </button>
            </div>

            {bundle.imageUploads.length > 0 && (
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                {bundle.imageUploads.map((photo, idx) => (
                  <div
                    key={photo.id}
                    className="overflow-hidden rounded-[20px] bg-white shadow-xs"
                  >
                    <div className="relative h-44 bg-[#F3F2EE]">
                      <img
                        src={getPrivateStorageUrl(photo.objectPath)}
                        alt={photo.category}
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute left-3 top-3 flex items-center gap-1.5">
                        <span className="rydsell-mono rounded-full bg-[#0B0C0F] px-2.5 py-0.5 text-[10px] font-semibold text-white">
                          #{idx + 1}
                        </span>
                        {photo.isLead && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#E85D2A] px-2.5 py-0.5 text-[10px] font-semibold text-white">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            Lead
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-label="Remove photo"
                        onClick={async () => {
                          await apiFetch(`/submissions/${submissionId}/photos/${photo.id}`, {
                            method: "DELETE",
                          });
                          await queryClient.invalidateQueries({
                            queryKey: ["submission", submissionId],
                          });
                        }}
                        className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-[#0B0C0F]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 p-3.5">
                      <select
                        value={photo.category}
                        onChange={async (e) => {
                          await apiFetch(`/submissions/${submissionId}/photos/${photo.id}`, {
                            method: "PATCH",
                            body: JSON.stringify({ category: e.target.value }),
                          });
                          await queryClient.invalidateQueries({
                            queryKey: ["submission", submissionId],
                          });
                        }}
                        className="rounded-lg bg-[#F6F5F2] px-2.5 py-1.5 text-xs font-semibold"
                      >
                        {PHOTO_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                      {!photo.isLead && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/submissions/${submissionId}/photos/${photo.id}`, {
                              method: "PATCH",
                              body: JSON.stringify({ isLead: true }),
                            });
                            await queryClient.invalidateQueries({
                              queryKey: ["submission", submissionId],
                            });
                          }}
                          className="text-xs font-semibold text-[#5C606B] hover:text-[#0B0C0F]"
                        >
                          Set as lead
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-2xl bg-[#EFEDE8] p-4">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-[#0B0C0F]"
              />
              <span className="text-xs leading-relaxed text-[#0B0C0F]/85">
                I consent to AI processing of my audio and vehicle photographs to
                build my private selling strategy. My files stay private and are
                never used to train AI models.
              </span>
            </label>

            <div className="mt-6 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setStep("voice")}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-[#EFEDE8] px-5 py-3.5 text-xs font-semibold text-[#0B0C0F]"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Back</span>
              </button>

              <button
                type="button"
                disabled={!consentChecked}
                onClick={runAiExtraction}
                className="inline-flex items-center gap-2 rounded-2xl bg-[#0B0C0F] px-6 py-3.5 text-sm font-semibold text-white disabled:opacity-40"
              >
                <Sparkles className="h-4 w-4 text-[#E85D2A]" />
                <span>Run RydeSell AI Analysis</span>
              </button>
            </div>
          </motion.section>
        )}

        {/* ======================== STEP 03: REAL-STAGE PROCESSING (01b) ======================== */}
        {step === "scan" && (
          <motion.div
            key="scan"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <ProcessingStageView
              activeStage={pipelineStage}
              photoCount={bundle.imageUploads.length}
              audioDurationSec={totalAudioDurationSec > 0 ? totalAudioDurationSec : null}
            />
          </motion.div>
        )}

        {/* ======================== STEP 04: CAR DOSSIER & PLAYBOOK REVEAL (02) ======================== */}
        {step === "preview" && (
          <motion.section
            key="preview"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
          >
            <DossierPreviewView
              bundle={bundle}
              vehicleTitle={vehicleTitle}
              leadPhoto={leadPhoto}
              localSymbol={localSymbol}
              localCurrency={localCurrency}
              ownedSlugs={ownedSlugs}
              latestReport={latestReport}
              failedReport={failedReport}
              products={catalogue?.products ?? []}
              checkoutCancelled={checkoutCancelled}
              onDismissCancelled={() => setCheckoutCancelled(false)}
              editingFactId={editingFactId}
              editingValue={editingValue}
              onStartEditFact={(factId, currentValue) => {
                setEditingFactId(factId);
                setEditingValue(currentValue);
              }}
              onChangeEditValue={setEditingValue}
              onSaveFactEdit={saveFactEdit}
              onCancelFactEdit={() => setEditingFactId(null)}
              onConfirmFact={confirmFact}
              onOpenCheckout={openCheckoutModal}
              onOpenDashboard={() => setLocation("/dashboard")}
            />
          </motion.section>
        )}
      </AnimatePresence>

      {/* ======================== CHECKOUT MODAL ======================== */}
      <AnimatePresence>
        {checkoutProductSlug && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 backdrop-blur-xs sm:items-center"
          >
            <motion.div
              initial={{ y: 20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 20, opacity: 0 }}
              className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[28px] bg-white p-6 text-[#0B0C0F] shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <span className="rounded-full bg-[#EFEDE8] px-3 py-1 text-[10px] font-bold uppercase tracking-wider">
                  {catalogue?.paymentMode === "stripe_live"
                    ? "Secure Stripe Checkout"
                    : "Development / Test Checkout Mode"}
                </span>
                <button
                  type="button"
                  onClick={() => setCheckoutProductSlug(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F6F5F2]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {checkoutCompleteOrderId ? (
                <div className="mt-4">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Order #{checkoutCompleteOrderId} Fulfilled</span>
                  </div>
                  <h2 className="rydsell-display mt-3 text-2xl font-bold">
                    Your Personalized Deliverables Are Ready.
                  </h2>
                  <p className="mt-1 text-xs text-[#5C606B]">
                    Your PDF playbook is stored privately and available anytime in
                    your RydeSell dashboard.
                  </p>
                  <div className="mt-5 flex flex-col gap-2.5">
                    {latestReport && (
                      <a
                        href={getReportDownloadUrl(latestReport.id)}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#E85D2A] py-3.5 text-sm font-semibold text-white"
                      >
                        <Download className="h-4 w-4" />
                        <span>Download Playbook PDF</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCheckoutProductSlug(null);
                        setLocation("/dashboard");
                      }}
                      className="w-full rounded-2xl bg-[#0B0C0F] py-3 text-xs font-semibold text-white"
                    >
                      Open Customer Dashboard
                    </button>
                  </div>
                </div>
              ) : pendingTestOrderId ? (
                <div className="mt-4">
                  <h2 className="rydsell-display text-2xl font-bold">
                    Confirm Test Payment
                  </h2>
                  <p className="mt-1 text-xs text-[#5C606B]">
                    Stripe live credentials are not connected yet. Clicking below
                    runs the real server-side idempotent settlement pipeline and
                    generates your real personalized PDF in private App Storage.
                  </p>
                  <button
                    type="button"
                    disabled={checkoutBusy}
                    onClick={confirmDevTestPayment}
                    className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0B0C0F] py-3.5 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {checkoutBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Generating Personalized PDF...</span>
                      </>
                    ) : (
                      <span>Confirm Test Order #{pendingTestOrderId} &amp; Generate PDF</span>
                    )}
                  </button>
                </div>
              ) : (
                activeQuote && (
                  <div className="mt-4">
                    <h2 className="rydsell-display text-2xl font-bold">
                      {activeQuote.productName}
                    </h2>
                    <p className="mt-1 text-xs text-[#5C606B]">{vehicleTitle}</p>

                    <div className="mt-4 space-y-2 rounded-2xl bg-[#F6F5F2] p-4 text-xs">
                      <div className="flex justify-between">
                        <span className="text-[#5C606B]">List price</span>
                        <span className="font-semibold">
                          {formatUsd(activeQuote.subtotalCents)}
                        </span>
                      </div>
                      {activeQuote.creditAppliedCents > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <span>Prior purchase credit</span>
                          <span className="font-semibold">
                            -{formatUsd(activeQuote.creditAppliedCents)}
                          </span>
                        </div>
                      )}
                      {activeQuote.discountCents > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <span>Promo ({promoApplied})</span>
                          <span className="font-semibold">
                            -{formatUsd(activeQuote.discountCents)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between border-t border-black/10 pt-2 text-sm font-bold">
                        <span>Total due (USD)</span>
                        <span className="rydsell-display text-lg">
                          {formatUsd(activeQuote.totalCents)}
                        </span>
                      </div>
                    </div>

                    {/* Promo Code Box */}
                    <div className="mt-3 flex gap-2">
                      <div className="relative flex-1">
                        <Tag className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#5C606B]" />
                        <input
                          value={promoInput}
                          onChange={(e) => setPromoInput(e.target.value)}
                          placeholder="Promo code (try RYDSELL20)"
                          className="w-full rounded-xl border border-black/15 py-2 pl-8 pr-3 text-xs focus:border-[#0B0C0F] focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={applyPromoCode}
                        className="rounded-xl bg-[#EFEDE8] px-4 py-2 text-xs font-semibold"
                      >
                        Apply
                      </button>
                    </div>

                    <div className="mt-3 flex items-center gap-1.5 text-[11px] text-[#5C606B]">
                      <Lock className="h-3.5 w-3.5" />
                      <span>
                        Server-verified order fulfillment. Card details are never
                        stored on RydeSell servers.
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={checkoutBusy || activeQuote.alreadyOwned}
                      onClick={startCheckout}
                      className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0B0C0F] py-3.5 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {checkoutBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <span>
                          Continue to Checkout —{" "}
                          {formatUsd(activeQuote.totalCents)}
                        </span>
                      )}
                    </button>
                  </div>
                )
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

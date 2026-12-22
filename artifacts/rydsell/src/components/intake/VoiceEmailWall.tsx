import React, { useState } from "react";
import { AlertCircle, ArrowRight, Loader2, Lock, Mail, Mic } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { trackLead } from "@/lib/tracking";

interface VoiceEmailWallProps {
  initialEmail?: string;
  onUnlocked: (email: string) => void;
}

const CLIENT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function VoiceEmailWall({ initialEmail = "", onUnlocked }: VoiceEmailWallProps) {
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      setError("Please enter your email address.");
      return;
    }
    if (!CLIENT_EMAIL_RE.test(normalized)) {
      setError("Please enter a valid email address.");
      return;
    }
    if (normalized === "guest-session@rydsell.local" || normalized.endsWith(".local")) {
      setError("Please enter a real email address.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; email: string }>("/intake/email", {
        method: "POST",
        body: JSON.stringify({ email: normalized }),
      });
      if (res.ok && res.email) {
        trackEvent("email_captured", { source: "voice_email_wall" });
        trackLead();
        onUnlocked(res.email);
      } else {
        setError("Could not save your email. Please try again.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your email.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-5 rounded-[28px] border border-white/10 bg-[#14161C] p-6 shadow-2xl sm:p-8">
      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#E85D2A]/15 text-[#E85D2A]">
          <Mic className="h-5 w-5" />
        </div>
        <div>
          <span className="rydsell-mono text-[10px] font-semibold uppercase tracking-widest text-[#E85D2A]">
            Quick Unlock · Private Studio
          </span>
          <h2 className="rydsell-display mt-0.5 text-xl font-bold text-[#FAF9F6]">
            Unlock Voice Recording
          </h2>
        </div>
      </div>

      <p className="mt-3 text-sm leading-relaxed text-white/70">
        Enter your email to unlock voice recording and save your vehicle dossier.
      </p>

      <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-3.5">
        <div>
          <label
            htmlFor="intake-voice-email"
            className="mb-1.5 block text-xs font-semibold text-white/75"
          >
            Email address
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" />
            <input
              id="intake-voice-email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              placeholder="you@example.com"
              disabled={submitting}
              className="min-h-[50px] w-full rounded-2xl border border-white/15 bg-[#0B0C0F] pl-10 pr-4 text-sm text-[#FAF9F6] placeholder:text-white/30 focus:border-[#E85D2A] focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#E85D2A] px-5 text-sm font-semibold text-white shadow-[0_8px_28px_rgba(232,93,42,0.35)] transition hover:bg-[#d6501f] disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Unlocking...</span>
            </>
          ) : (
            <>
              <span>Unlock voice recording</span>
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
      </form>

      <div className="mt-4 flex items-center gap-2 text-[11px] text-white/45">
        <Lock className="h-3.5 w-3.5 shrink-0" />
        <span>
          Used only to save your private RydeSell dossier and send your deliverables.
        </span>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-white/45">
        By continuing, you agree to our{" "}
        <a
          href="/terms"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-white/75 underline underline-offset-2 hover:text-white"
        >
          Terms of Service
        </a>{" "}
        and{" "}
        <a
          href="/privacy"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-white/75 underline underline-offset-2 hover:text-white"
        >
          Privacy Policy
        </a>
        .
      </p>
    </div>
  );
}

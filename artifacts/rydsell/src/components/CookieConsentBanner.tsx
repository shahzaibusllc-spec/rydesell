import { useEffect, useState } from "react";
import {
  closeCookieSettings,
  getTrackingState,
  saveCookieChoice,
  subscribeTracking,
} from "@/lib/tracking";
import { Link } from "wouter";

export function CookieConsentBanner() {
  const [trackingState, setTrackingState] = useState(getTrackingState);

  useEffect(() => {
    return subscribeTracking(() => setTrackingState(getTrackingState()));
  }, []);

  useEffect(() => {
    const openSettings = () =>
      setTrackingState({ ...getTrackingState(), settingsOpen: true });
    window.addEventListener("rydesell:open-cookie-settings", openSettings);
    return () =>
      window.removeEventListener("rydesell:open-cookie-settings", openSettings);
  }, []);

  const hasPixels = Boolean(
    trackingState.config.metaPixelId ||
      trackingState.config.tiktokPixelId ||
      trackingState.config.ga4Id,
  );
  const bannerNeeded =
    trackingState.ready &&
    hasPixels &&
    (trackingState.settingsOpen ||
      (trackingState.consentRequired && trackingState.consent === null));

  if (!bannerNeeded) return null;

  return (
    <aside
      aria-label="Cookie and analytics settings"
      className="fixed inset-x-3 bottom-[88px] z-[60] mx-auto max-w-3xl rounded-2xl border border-[#E6E3DC] bg-[#F6F5F2] p-4 text-[#0B0C0F] shadow-[0_18px_60px_rgba(11,12,15,0.22)] sm:bottom-5 sm:p-5"
      role="dialog"
      aria-modal="false"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-xl">
          <p className="text-sm font-bold">Your cookie settings</p>
          <p className="mt-1 text-xs leading-relaxed text-[#5C606B]">
            RydeSell can use optional analytics and advertising cookies to
            understand visits and campaign results. You can accept or decline
            these optional tools. Read our{" "}
            <Link
              href="/privacy"
              className="font-semibold text-[#E85D2A] underline underline-offset-2"
            >
              Privacy Policy
            </Link>
            .
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {trackingState.settingsOpen && (
            <button
              type="button"
              onClick={closeCookieSettings}
              className="min-h-10 rounded-xl px-3 text-xs font-semibold text-[#5C606B] hover:bg-black/5"
            >
              Close
            </button>
          )}
          <button
            type="button"
            onClick={() => saveCookieChoice("declined")}
            className="min-h-10 rounded-xl border border-black/15 bg-white px-4 text-xs font-semibold hover:bg-[#EFEDE8]"
          >
            Decline
          </button>
          <button
            type="button"
            onClick={() => saveCookieChoice("accepted")}
            className="min-h-10 rounded-xl bg-[#E85D2A] px-4 text-xs font-semibold text-white hover:bg-[#d6501f]"
          >
            Accept
          </button>
        </div>
      </div>
    </aside>
  );
}

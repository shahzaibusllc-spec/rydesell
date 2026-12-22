export type AnalyticsData = Record<string, string | number | boolean>;

declare global {
  interface Window {
    umami?: {
      track(name: string, data?: AnalyticsData): void;
    };
  }
}

const trackedKeys = new Set<string>();

export function trackEvent(name: string, data?: AnalyticsData): void {
  if (typeof window === "undefined") return;

  try {
    window.umami?.track(name, data);
  } catch {
    // Analytics failures must never interrupt the app.
  }
}

export function trackEventOnce(
  name: string,
  dedupeKey: string,
  data?: AnalyticsData,
): void {
  if (typeof window === "undefined" || !window.umami) return;

  const storageKey = `rydesell_analytics_once:${name}:${dedupeKey}`;
  if (trackedKeys.has(storageKey)) return;

  try {
    if (window.localStorage.getItem(storageKey) === "1") {
      trackedKeys.add(storageKey);
      return;
    }
  } catch {
    // Continue with in-memory deduplication if browser storage is unavailable.
  }

  try {
    window.umami.track(name, data);
    trackedKeys.add(storageKey);
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // Keep the event deduplicated for this page session.
    }
  } catch {
    // Analytics failures must never interrupt the app.
  }
}

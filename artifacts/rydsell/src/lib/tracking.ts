import { apiFetch } from "@/lib/api";

export interface TrackingConfig {
  metaPixelId: string | null;
  tiktokPixelId: string | null;
  ga4Id: string | null;
}

export type CookieChoice = "accepted" | "declined" | null;

interface TrackingState {
  config: TrackingConfig;
  ready: boolean;
  consent: CookieChoice;
  consentRequired: boolean;
  settingsOpen: boolean;
}

interface MetaPixelFunction {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[];
  loaded?: boolean;
  version?: string;
  push?: (...args: unknown[]) => void;
}

interface TikTokQueue extends Array<unknown> {
  page?: () => void;
  track?: (event: string, params?: Record<string, unknown>) => void;
  load?: (id: string) => void;
  _i?: Record<string, unknown>;
  _t?: Record<string, number>;
  _o?: Record<string, unknown>;
}

const EMPTY_CONFIG: TrackingConfig = {
  metaPixelId: null,
  tiktokPixelId: null,
  ga4Id: null,
};
const CONSENT_KEY = "rydesell_cookie_consent";
const PURCHASES_KEY = "rydesell_tracked_purchases";
const CANADIAN_TIMEZONES = new Set([
  "America/Toronto",
  "America/Vancouver",
  "America/Edmonton",
  "America/Winnipeg",
  "America/Halifax",
  "America/St_Johns",
  "America/Regina",
  "America/Moncton",
]);
const listeners = new Set<() => void>();
const injectedIds = new Set<string>();
const initializedPixelIds = new Set<string>();
let currentCountryCode: string | undefined;
let initPromise: Promise<void> | null = null;
let lastPageView: string | null = null;

function readConsent(): CookieChoice {
  if (typeof window === "undefined") return null;
  try {
    const choice = window.localStorage.getItem(CONSENT_KEY);
    return choice === "accepted" || choice === "declined" ? choice : null;
  } catch {
    return null;
  }
}

function makeInitialState(): TrackingState {
  return {
    config: EMPTY_CONFIG,
    ready: false,
    consent: readConsent(),
    consentRequired: false,
    settingsOpen: false,
  };
}

let state = makeInitialState();

function publishState(patch: Partial<TrackingState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function getTrackingState(): TrackingState {
  return state;
}

export function subscribeTracking(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function requiresCookieConsent(countryCode?: string): boolean {
  const country = (countryCode ?? "").trim().toUpperCase();
  if (country === "UK" || country === "GB" || country === "CA" || country === "AU") {
    return true;
  }

  if (typeof window === "undefined") return false;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  if (
    timezone === "Europe/London" ||
    timezone.startsWith("Australia/") ||
    CANADIAN_TIMEZONES.has(timezone)
  ) {
    return true;
  }

  const language = window.navigator.language.toLowerCase();
  return ["en-gb", "en-au", "en-ca", "fr-ca"].includes(language);
}

function hasConfiguredPixels(): boolean {
  return Boolean(state.config.metaPixelId || state.config.tiktokPixelId || state.config.ga4Id);
}

function canTrack(): boolean {
  if (!state.ready || !hasConfiguredPixels()) return false;
  if (state.consent === "declined") return false;
  return !state.consentRequired || state.consent === "accepted";
}

function browserWindow(): Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  fbq?: MetaPixelFunction;
  ttq?: TikTokQueue;
  TiktokAnalyticsObject?: string;
} | null {
  return typeof window === "undefined" ? null : (window as never);
}

function injectScript(id: string, src: string): void {
  if (typeof document === "undefined" || injectedIds.has(id)) return;
  if (document.getElementById(id)) {
    injectedIds.add(id);
    return;
  }
  const script = document.createElement("script");
  script.id = id;
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
  injectedIds.add(id);
}

function initializeMetaPixel(pixelId: string): void {
  const win = browserWindow();
  const key = `meta:${pixelId}`;
  if (!win || initializedPixelIds.has(key)) return;
  if (!win.fbq) {
    const fbq: MetaPixelFunction = (...args: unknown[]) => {
      if (fbq.callMethod) fbq.callMethod(...args);
      else (fbq.queue ??= []).push(args);
    };
    fbq.queue = [];
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.push = fbq;
    win.fbq = fbq;
  }
  win.fbq("init", pixelId);
  injectScript(`rydsell-meta-pixel-${pixelId}`, "https://connect.facebook.net/en_US/fbevents.js");
  initializedPixelIds.add(key);
}

function initializeTikTokPixel(pixelId: string): void {
  const win = browserWindow();
  const key = `tiktok:${pixelId}`;
  if (!win || initializedPixelIds.has(key)) return;
  if (!win.ttq) {
    const queue = [] as TikTokQueue;
    queue.page = () => queue.push(["page"]);
    queue.track = (event, params) => queue.push(["track", event, params]);
    queue._i = {};
    queue._t = {};
    queue._o = {};
    queue.load = (id) => {
      queue._i![id] = [];
      queue._t![id] = Date.now();
      queue._o![id] = {};
      injectScript(
        `rydesell-tiktok-pixel-${id}`,
        `https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${encodeURIComponent(id)}&lib=ttq`,
      );
    };
    win.ttq = queue;
    (win as Window & { _ttq?: TikTokQueue; TiktokAnalyticsObject?: string })._ttq = queue;
    win.TiktokAnalyticsObject = "ttq";
  }
  const ttq = win.ttq;
  if (!ttq) return;
  ttq.load?.(pixelId);
  initializedPixelIds.add(key);
}

function initializeGa4(measurementId: string): void {
  const win = browserWindow();
  const key = `ga4:${measurementId}`;
  if (!win || initializedPixelIds.has(key)) return;
  win.dataLayer = win.dataLayer ?? [];
  win.gtag =
    win.gtag ??
    ((...args: unknown[]) => {
      win.dataLayer?.push(args);
    });
  win.gtag("js", new Date());
  win.gtag("config", measurementId, { send_page_view: false });
  injectScript(
    `rydesell-ga4-${measurementId}`,
    `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`,
  );
  initializedPixelIds.add(key);
}

function initializeConfiguredScripts(): void {
  if (!canTrack()) return;
  if (state.config.metaPixelId) initializeMetaPixel(state.config.metaPixelId);
  if (state.config.tiktokPixelId) initializeTikTokPixel(state.config.tiktokPixelId);
  if (state.config.ga4Id) initializeGa4(state.config.ga4Id);
}

export function initializeTracking(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = apiFetch<TrackingConfig>("/config/tracking")
    .then((config) => {
      const safeConfig = {
        metaPixelId: config.metaPixelId?.trim() || null,
        tiktokPixelId: config.tiktokPixelId?.trim() || null,
        ga4Id: config.ga4Id?.trim() || null,
      };
      publishState({
        config: safeConfig,
        ready: true,
        consent: readConsent(),
        consentRequired: requiresCookieConsent(currentCountryCode),
      });
      initializeConfiguredScripts();
    })
    .catch(() => {
      publishState({ config: EMPTY_CONFIG, ready: true });
    });
  return initPromise;
}

export function setTrackingCountryCode(countryCode?: string): void {
  currentCountryCode = countryCode;
  const consentRequired = requiresCookieConsent(countryCode);
  if (state.consentRequired !== consentRequired) {
    publishState({ consentRequired });
  }
  initializeConfiguredScripts();
  if (typeof window !== "undefined") {
    trackPageView(window.location.pathname);
  }
}

export function trackPageView(path?: string): void {
  const route = path || (typeof window === "undefined" ? "/" : window.location.pathname);
  if (!canTrack() || lastPageView === route) return;
  lastPageView = route;

  const win = browserWindow();
  if (!win) return;
  if (state.config.metaPixelId) win.fbq?.("track", "PageView");
  if (state.config.tiktokPixelId) win.ttq?.page?.();
  if (state.config.ga4Id) {
    win.gtag?.("event", "page_view", {
      page_path: route,
      page_location: typeof window === "undefined" ? route : window.location.href,
    });
  }
}

export function trackLead(params?: Record<string, unknown>): void {
  if (!canTrack()) return;
  const win = browserWindow();
  if (!win) return;
  if (state.config.metaPixelId) win.fbq?.("track", "Lead", params);
  if (state.config.tiktokPixelId) win.ttq?.track?.("SubmitForm", params);
  if (state.config.ga4Id) win.gtag?.("event", "generate_lead", params ?? {});
}

export function trackInitiateCheckout(params: {
  valueUsd: number;
  productSlug?: string;
}): void {
  if (!canTrack()) return;
  const eventParams = {
    value: params.valueUsd,
    currency: "USD",
    content_name: params.productSlug,
    content_type: "product",
  };
  const win = browserWindow();
  if (!win) return;
  if (state.config.metaPixelId) win.fbq?.("track", "InitiateCheckout", eventParams);
  if (state.config.tiktokPixelId) win.ttq?.track?.("InitiateCheckout", eventParams);
  if (state.config.ga4Id) {
    win.gtag?.("event", "begin_checkout", {
      currency: "USD",
      value: params.valueUsd,
      items: params.productSlug ? [{ item_id: params.productSlug }] : [],
    });
  }
}

export function trackPurchase(params: {
  orderId: number;
  valueUsd: number;
  currency: "USD";
  isTestMode: boolean;
  status: string;
}): void {
  if (
    params.isTestMode ||
    !["paid", "fulfilling", "delivered", "human_review"].includes(params.status) ||
    !canTrack() ||
    typeof window === "undefined"
  ) {
    return;
  }

  let tracked: number[] = [];
  try {
    tracked = JSON.parse(window.localStorage.getItem(PURCHASES_KEY) || "[]");
  } catch {
    tracked = [];
  }
  if (tracked.includes(params.orderId)) return;

  try {
    window.localStorage.setItem(
      PURCHASES_KEY,
      JSON.stringify([...tracked, params.orderId]),
    );
  } catch {
    // Continue sending the event if browser storage is unavailable.
  }

  const eventParams = {
    value: params.valueUsd,
    currency: params.currency,
    transaction_id: String(params.orderId),
  };
  const win = browserWindow();
  if (!win) return;
  if (state.config.metaPixelId) win.fbq?.("track", "Purchase", eventParams);
  if (state.config.tiktokPixelId) win.ttq?.track?.("CompletePayment", eventParams);
  if (state.config.ga4Id) win.gtag?.("event", "purchase", eventParams);
}

export function saveCookieChoice(choice: Exclude<CookieChoice, null>): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CONSENT_KEY, choice);
    } catch {
      // Keep the choice in memory for this page when browser storage is unavailable.
    }
  }
  publishState({ consent: choice, settingsOpen: false });
  initializeConfiguredScripts();
  if (choice === "accepted" && typeof window !== "undefined") {
    trackPageView(window.location.pathname);
  }
}

export function openCookieSettings(): void {
  publishState({ settingsOpen: true });
}

export function closeCookieSettings(): void {
  publishState({ settingsOpen: false });
}

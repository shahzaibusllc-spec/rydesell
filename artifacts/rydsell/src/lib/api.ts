const API_BASE = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api`;

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      data?.error || `Request failed (${res.status})`,
      res.status,
      typeof data?.code === "string" ? data.code : undefined,
    );
  }
  return data as T;
}

export function getPrivateStorageUrl(objectPath: string): string {
  return `${API_BASE}/storage${objectPath}`;
}

export function getReportDownloadUrl(reportId: number): string {
  return `${API_BASE}/reports/${reportId}/download`;
}

export function getListingPhotosZipUrl(listingId: number): string {
  return `${API_BASE}/listings/${listingId}/photos.zip`;
}

export interface Product {
  id: number;
  slug: string;
  name: string;
  badge: string;
  tagline: string;
  description: string;
  priceCents: number;
  currency: string;
  includedSlugs: string[];
  features: string[];
  sortOrder: number;
  active: boolean;
  upgradeCreditEligible: boolean;
}

export interface CountryProfile {
  code: string;
  name: string;
  currency: string;
  currencySymbol: string;
  distanceUnit: string;
  dateFormat: string;
  marketplaces: string[];
  disclaimerText: string;
  enabled: boolean;
}

export interface Vehicle {
  id: number;
  userId: string;
  countryCode: string;
  city: string | null;
  currency: string;
  make: string | null;
  model: string | null;
  year: number | null;
  trim: string | null;
  transmission: string | null;
  fuelType: string | null;
  mileage: number | null;
  mileageUnit: string;
  exteriorColor: string | null;
  interiorColor: string | null;
  ownerCount: number | null;
  serviceHistory: string | null;
  accidentHistory: string | null;
  mechanicalCondition: string | null;
  cosmeticCondition: string | null;
  knownDefects: string | null;
  askingPriceCents: number | null;
  sellingTimeline: string | null;
  additionalInfo: string | null;
}

export interface PreviewData {
  summary: string;
  sampleHeadline: string;
  recommendations: string[];
  followUpQuestions: string[];
  missingPhotoAngles: string[];
  generatedAt: string;
}

export interface VehicleSubmission {
  id: number;
  vehicleId: number;
  userId: string;
  status: string;
  language: string;
  privacyConsentAt: string | null;
  previewData: PreviewData | null;
  freePreviewCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AudioUpload {
  id: number;
  submissionId: number;
  objectPath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  durationSec: number | null;
  transcriptText: string | null;
  status: string;
  createdAt: string;
}

export interface ImageUpload {
  id: number;
  submissionId: number;
  objectPath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  category: string;
  sortOrder: number;
  isLead: boolean;
  aiCategory: string | null;
  aiQualityNote: string | null;
  aiCosmeticNote: string | null;
}

export interface ExtractedFact {
  id: number;
  submissionId: number;
  fieldName: string;
  fieldLabel: string;
  extractedValue: string;
  confidence: number;
  source: string;
  trustState: "owner_reported" | "customer_confirmed" | "ai_observed";
  confirmedAt: string | null;
}

export interface Entitlement {
  id: number;
  submissionId: number;
  productSlug: string;
  orderId: number;
}

export interface OrderRecord {
  id: number;
  userId: string;
  vehicleId: number;
  submissionId: number;
  status: string;
  subtotalCents: number;
  creditAppliedCents: number;
  discountCents: number;
  totalCents: number;
  currency: string;
  paymentProvider: string;
  isTestMode: boolean;
  humanReviewRequired: boolean;
  fulfillmentNotes: string | null;
  createdAt: string;
  items?: {
    id: number;
    productSlug: string;
    productName: string;
    unitPriceCents: number;
    creditCents: number;
    finalPriceCents: number;
  }[];
  vehicle?: Vehicle | null;
}

export interface GeneratedReport {
  id: number;
  submissionId: number;
  orderId: number;
  version: number;
  status: string;
  pdfObjectPath: string | null;
  qcPassed: boolean;
  qcNotes: string[];
  reportData: {
    vehicleTitle: string;
    executiveSummary: string;
    sampleHeadline: string;
    preparationChecklist: string[];
    photographyRecommendations: string[];
    listingWritingGuide: string[];
    buyerScreeningQuestions: string[];
    lowOfferScripts: { scenario: string; response: string }[];
    viewingChecklist: string[];
    negotiationStrategy: string[];
    handoverChecklist: string[];
    nextStepPlan: string[];
    disclaimer: string;
  } | null;
  generatedAt: string | null;
}

export interface MarketplaceVariant {
  marketplace: string;
  title: string;
  description: string;
  tone: string;
  titleCharLimit: number;
  descriptionCharLimit: number;
}

export interface GeneratedListing {
  id: number;
  submissionId: number;
  orderId: number;
  title: string;
  longDescription: string;
  shortDescription: string;
  featureBullets: string[];
  socialCaptions: string[];
  buyerFaq: { q: string; a: string }[];
  photoOrder: string[];
  marketplaceVariants: MarketplaceVariant[];
  regenerationCount: number;
  status: string;
}

export interface PublicSharePhoto {
  photoId: number;
  fileName: string;
  storageKey: string;
  category: string;
}

export interface SharePage {
  id: number;
  slug: string;
  listingId: number;
  submissionId: number;
  userId: string;
  status: string;
  selectedPhotoIds: number[];
  publicPhotos: PublicSharePhoto[];
  consentConfirmedAt: string;
  takedownReason: string | null;
  takenDownBy: string | null;
  takenDownAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BuyerInquiry {
  id: number;
  sharePageId: number;
  submissionId: number;
  sellerUserId: string;
  buyerName: string;
  buyerEmail: string | null;
  buyerPhone: string | null;
  message: string;
  offerAmountCents: number | null;
  offerCurrency: string;
  status: string;
  createdAt: string;
}

export interface PricingComparable {
  id: number;
  submissionId: number;
  sourceUrl: string;
  sourceName: string;
  researchedAt: string;
  askingPriceCents: number;
  currency: string;
  location: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  mileage: number | null;
  conditionNote: string | null;
}

export interface SubmissionBundle {
  submission: VehicleSubmission;
  vehicle: Vehicle | null;
  audioUploads: AudioUpload[];
  imageUploads: ImageUpload[];
  facts: ExtractedFact[];
  entitlements: Entitlement[];
  orders: OrderRecord[];
  reports: GeneratedReport[];
  listings: GeneratedListing[];
  comparables: PricingComparable[];
}

export interface PricingQuote {
  productId: number;
  productSlug: string;
  productName: string;
  alreadyOwned: boolean;
  subtotalCents: number;
  creditAppliedCents: number;
  discountCents: number;
  totalCents: number;
  creditedSlugs: string[];
}

export interface MeResponse {
  user: { id: string; email: string | null; fullName: string | null; isGuest: boolean; deletionRequestedAt: string | null } | null;
  isAuthenticated: boolean;
  voiceUnlocked?: boolean;
  capturedEmail?: string | null;
  roles: string[];
  isStaff: boolean;
  submissions: VehicleSubmission[];
  vehicles: Vehicle[];
  orders: OrderRecord[];
  reports: GeneratedReport[];
  listings: GeneratedListing[];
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
    coachingEndsAt: string | null;
  }[];
  images?: ImageUpload[];
  countryProfiles?: CountryProfile[];
  sharePages?: SharePage[];
  buyerInquiries?: BuyerInquiry[];
}

export function formatMoney(cents: number, symbol = "$"): string {
  const val = cents / 100;
  return `${symbol}${val % 1 === 0 ? val.toFixed(0) : val.toFixed(2)}`;
}

export function formatUsd(cents: number, includeCode = true): string {
  const val = cents / 100;
  const amount = `$${val % 1 === 0 ? val.toFixed(0) : val.toFixed(2)}`;
  return includeCode ? `${amount} USD` : amount;
}

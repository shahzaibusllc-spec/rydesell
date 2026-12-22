import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const usersTable = pgTable("users", {
  id: text("id").primaryKey(), // Clerk userId or guest token
  email: text("email"),
  fullName: text("full_name"),
  isGuest: boolean("is_guest").notNull().default(false),
  deletionRequestedAt: timestamp("deletion_requested_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const userRolesTable = pgTable(
  "user_roles",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("customer"), // customer | support | fulfilment | super_admin
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("user_roles_user_role_idx").on(t.userId, t.role)],
);

export const customerProfilesTable = pgTable("customer_profiles", {
  id: serial("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  countryCode: text("country_code").notNull().default("US"),
  city: text("city"),
  currency: text("currency").notNull().default("USD"),
  preferredLanguage: text("preferred_language").notNull().default("English (US)"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const countryProfilesTable = pgTable("country_profiles", {
  code: text("code").primaryKey(), // US, UK, CA, AU
  name: text("name").notNull(),
  currency: text("currency").notNull(),
  currencySymbol: text("currency_symbol").notNull(),
  distanceUnit: text("distance_unit").notNull(), // miles | km
  dateFormat: text("date_format").notNull(),
  terminology: jsonb("terminology").$type<Record<string, string>>().notNull().default({}),
  marketplaces: jsonb("marketplaces").$type<string[]>().notNull().default([]),
  disclaimerText: text("disclaimer_text").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const vehiclesTable = pgTable(
  "vehicles",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    countryCode: text("country_code").notNull().default("US"),
    city: text("city"),
    currency: text("currency").notNull().default("USD"),
    make: text("make"),
    model: text("model"),
    year: integer("year"),
    trim: text("trim"),
    transmission: text("transmission"),
    fuelType: text("fuel_type"),
    mileage: integer("mileage"),
    mileageUnit: text("mileage_unit").notNull().default("miles"),
    exteriorColor: text("exterior_color"),
    interiorColor: text("interior_color"),
    ownerCount: integer("owner_count"),
    serviceHistory: text("service_history"),
    accidentHistory: text("accident_history"),
    mechanicalCondition: text("mechanical_condition"),
    cosmeticCondition: text("cosmetic_condition"),
    knownDefects: text("known_defects"),
    registrationStatus: text("registration_status"),
    askingPriceCents: integer("asking_price_cents"),
    sellingTimeline: text("selling_timeline"),
    additionalInfo: text("additional_info"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("vehicles_user_idx").on(t.userId)],
);

export const vehicleSubmissionsTable = pgTable(
  "vehicle_submissions",
  {
    id: serial("id").primaryKey(),
    vehicleId: integer("vehicle_id")
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("draft"),
    // draft | submitted | ai_processing | preview_ready | payment_confirmed | report_generating | report_ready | human_review
    language: text("language").notNull().default("English (US)"),
    privacyConsentAt: timestamp("privacy_consent_at"),
    previewData: jsonb("preview_data").$type<{
      summary: string;
      sampleHeadline: string;
      recommendations: string[];
      followUpQuestions: string[];
      missingPhotoAngles: string[];
      generatedAt: string;
    } | null>(),
    freePreviewCount: integer("free_preview_count").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("submissions_user_idx").on(t.userId),
    index("submissions_status_idx").on(t.status),
  ],
);

export const audioUploadsTable = pgTable(
  "audio_uploads",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    objectPath: text("object_path").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    durationSec: doublePrecision("duration_sec"),
    transcriptText: text("transcript_text"),
    status: text("status").notNull().default("uploaded"), // uploaded | transcribed | failed
    retentionExpiresAt: timestamp("retention_expires_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("audio_submission_idx").on(t.submissionId)],
);

export const imageUploadsTable = pgTable(
  "image_uploads",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    objectPath: text("object_path").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    category: text("category").notNull().default("Additional photographs"),
    sortOrder: integer("sort_order").notNull().default(0),
    isLead: boolean("is_lead").notNull().default(false),
    aiCategory: text("ai_category"),
    aiQualityNote: text("ai_quality_note"),
    aiCosmeticNote: text("ai_cosmetic_note"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("images_submission_idx").on(t.submissionId)],
);

export const extractedVehicleFactsTable = pgTable(
  "extracted_vehicle_facts",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    fieldName: text("field_name").notNull(),
    fieldLabel: text("field_label").notNull(),
    extractedValue: text("extracted_value").notNull(),
    confidence: doublePrecision("confidence").notNull().default(0.9),
    source: text("source").notNull().default("Voice recording"),
    trustState: text("trust_state").notNull().default("owner_reported"),
    // owner_reported | customer_confirmed | ai_observed
    confirmedAt: timestamp("confirmed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("facts_submission_idx").on(t.submissionId)],
);

export const aiProcessingJobsTable = pgTable(
  "ai_processing_jobs",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    jobType: text("job_type").notNull(), // intake_extract | playbook_pdf | listing_gen | pricing_research
    idempotencyKey: text("idempotency_key").notNull().unique(),
    status: text("status").notNull().default("queued"), // queued | running | completed | failed
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    modelUsed: text("model_used"),
    errorMessage: text("error_message"),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("jobs_submission_idx").on(t.submissionId)],
);

export const aiGenerationLogsTable = pgTable(
  "ai_generation_logs",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id").references(() => vehicleSubmissionsTable.id, {
      onDelete: "set null",
    }),
    orderId: integer("order_id"),
    jobId: integer("job_id").references(() => aiProcessingJobsTable.id, {
      onDelete: "set null",
    }),
    taskType: text("task_type").notNull(),
    provider: text("provider").notNull().default("openai"),
    model: text("model").notNull(),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    estimatedCostUsdCents: doublePrecision("estimated_cost_usd_cents").notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("ai_logs_submission_idx").on(t.submissionId)],
);

export const productsTable = pgTable("products", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  badge: text("badge").notNull().default(""),
  tagline: text("tagline").notNull(),
  description: text("description").notNull(),
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull().default("USD"),
  includedSlugs: jsonb("included_slugs").$type<string[]>().notNull().default([]),
  features: jsonb("features").$type<string[]>().notNull().default([]),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
  upgradeCreditEligible: boolean("upgrade_credit_eligible").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const promoCodesTable = pgTable("promo_codes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  discountType: text("discount_type").notNull().default("percent"), // percent | fixed_cents
  discountValue: integer("discount_value").notNull(),
  active: boolean("active").notNull().default(true),
  maxRedemptions: integer("max_redemptions"),
  currentRedemptions: integer("current_redemptions").notNull().default(0),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const ordersTable = pgTable(
  "orders",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    vehicleId: integer("vehicle_id")
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: "cascade" }),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending_payment"),
    // pending_payment | paid | fulfilling | delivered | human_review | refunded | cancelled
    subtotalCents: integer("subtotal_cents").notNull(),
    creditAppliedCents: integer("credit_applied_cents").notNull().default(0),
    discountCents: integer("discount_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    currency: text("currency").notNull().default("USD"),
    promoCodeId: integer("promo_code_id").references(() => promoCodesTable.id, {
      onDelete: "set null",
    }),
    paymentProvider: text("payment_provider").notNull().default("dev_test"), // stripe | dev_test
    isTestMode: boolean("is_test_mode").notNull().default(true),
    humanReviewRequired: boolean("human_review_required").notNull().default(false),
    fulfillmentNotes: text("fulfillment_notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("orders_user_idx").on(t.userId),
    index("orders_submission_idx").on(t.submissionId),
    index("orders_status_idx").on(t.status),
  ],
);

export const orderItemsTable = pgTable(
  "order_items",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => ordersTable.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => productsTable.id),
    productSlug: text("product_slug").notNull(),
    productName: text("product_name").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    creditCents: integer("credit_cents").notNull().default(0),
    finalPriceCents: integer("final_price_cents").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("order_items_order_idx").on(t.orderId)],
);

export const productEntitlementsTable = pgTable(
  "product_entitlements",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    vehicleId: integer("vehicle_id")
      .notNull()
      .references(() => vehiclesTable.id, { onDelete: "cascade" }),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => productsTable.id),
    productSlug: text("product_slug").notNull(),
    orderId: integer("order_id")
      .notNull()
      .references(() => ordersTable.id, { onDelete: "cascade" }),
    grantedAt: timestamp("granted_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("entitlements_submission_product_idx").on(
      t.submissionId,
      t.productSlug,
    ),
  ],
);

export const paymentsTable = pgTable(
  "payments",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => ordersTable.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // stripe | dev_test
    providerSessionId: text("provider_session_id"),
    providerPaymentIntentId: text("provider_payment_intent_id"),
    status: text("status").notNull().default("pending"), // pending | succeeded | failed | refunded | cancelled
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("USD"),
    isTestMode: boolean("is_test_mode").notNull().default(true),
    paidAt: timestamp("paid_at"),
    refundedAt: timestamp("refunded_at"),
    refundRef: text("refund_ref"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("payments_order_idx").on(t.orderId)],
);

export const paymentEventsTable = pgTable("payment_events", {
  id: serial("id").primaryKey(),
  paymentId: integer("payment_id").references(() => paymentsTable.id, {
    onDelete: "set null",
  }),
  provider: text("provider").notNull(),
  providerEventId: text("provider_event_id").notNull().unique(),
  eventType: text("event_type").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  processedAt: timestamp("processed_at").defaultNow().notNull(),
});

export interface PlaybookReportData {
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
}

export const generatedReportsTable = pgTable(
  "generated_reports",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    orderId: integer("order_id")
      .notNull()
      .references(() => ordersTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    status: text("status").notNull().default("generating"), // generating | ready | failed | needs_review
    reportData: jsonb("report_data").$type<PlaybookReportData | null>(),
    pdfObjectPath: text("pdf_object_path"),
    qcPassed: boolean("qc_passed").notNull().default(false),
    qcNotes: jsonb("qc_notes").$type<string[]>().notNull().default([]),
    editedByStaffId: text("edited_by_staff_id"),
    generatedAt: timestamp("generated_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("reports_submission_idx").on(t.submissionId)],
);

export interface MarketplaceVariant {
  marketplace: string;
  title: string;
  description: string;
  tone: string;
  titleCharLimit: number;
  descriptionCharLimit: number;
}

export interface PublicSharePhoto {
  photoId: number;
  fileName: string;
  storageKey: string;
  category: string;
}

export const generatedListingsTable = pgTable(
  "generated_listings",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    orderId: integer("order_id")
      .notNull()
      .references(() => ordersTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    longDescription: text("long_description").notNull(),
    shortDescription: text("short_description").notNull(),
    featureBullets: jsonb("feature_bullets").$type<string[]>().notNull().default([]),
    socialCaptions: jsonb("social_captions").$type<string[]>().notNull().default([]),
    buyerFaq: jsonb("buyer_faq").$type<{ q: string; a: string }[]>().notNull().default([]),
    photoOrder: jsonb("photo_order").$type<string[]>().notNull().default([]),
    marketplaceVariants: jsonb("marketplace_variants")
      .$type<MarketplaceVariant[]>()
      .notNull()
      .default([]),
    regenerationCount: integer("regeneration_count").notNull().default(0),
    status: text("status").notNull().default("ready"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("listings_submission_idx").on(t.submissionId)],
);

export const sharePagesTable = pgTable(
  "share_pages",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    listingId: integer("listing_id")
      .notNull()
      .references(() => generatedListingsTable.id, { onDelete: "cascade" }),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("published"),
    // published | unpublished | taken_down | deleted
    selectedPhotoIds: jsonb("selected_photo_ids").$type<number[]>().notNull().default([]),
    publicPhotos: jsonb("public_photos").$type<PublicSharePhoto[]>().notNull().default([]),
    consentConfirmedAt: timestamp("consent_confirmed_at").notNull(),
    takedownReason: text("takedown_reason"),
    takenDownBy: text("taken_down_by"),
    takenDownAt: timestamp("taken_down_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("share_pages_slug_idx").on(t.slug),
    index("share_pages_user_idx").on(t.userId),
    index("share_pages_listing_idx").on(t.listingId),
  ],
);

export const buyerInquiriesTable = pgTable(
  "buyer_inquiries",
  {
    id: serial("id").primaryKey(),
    sharePageId: integer("share_page_id")
      .notNull()
      .references(() => sharePagesTable.id, { onDelete: "cascade" }),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    sellerUserId: text("seller_user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    buyerName: text("buyer_name").notNull(),
    buyerEmail: text("buyer_email"),
    buyerPhone: text("buyer_phone"),
    message: text("message").notNull(),
    offerAmountCents: integer("offer_amount_cents"),
    offerCurrency: text("offer_currency").notNull().default("USD"),
    ipAddress: text("ip_address"),
    status: text("status").notNull().default("new"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("buyer_inquiries_share_page_idx").on(t.sharePageId),
    index("buyer_inquiries_seller_idx").on(t.sellerUserId),
  ],
);

export const pricingComparablesTable = pgTable(
  "pricing_comparables",
  {
    id: serial("id").primaryKey(),
    submissionId: integer("submission_id")
      .notNull()
      .references(() => vehicleSubmissionsTable.id, { onDelete: "cascade" }),
    orderId: integer("order_id").references(() => ordersTable.id, {
      onDelete: "set null",
    }),
    sourceUrl: text("source_url").notNull(),
    sourceName: text("source_name").notNull(),
    researchedAt: timestamp("researched_at").defaultNow().notNull(),
    askingPriceCents: integer("asking_price_cents").notNull(),
    currency: text("currency").notNull().default("USD"),
    location: text("location").notNull(),
    year: integer("year").notNull(),
    make: text("make").notNull(),
    model: text("model").notNull(),
    trim: text("trim"),
    mileage: integer("mileage"),
    conditionNote: text("condition_note"),
    isVerified: boolean("is_verified").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("comparables_submission_idx").on(t.submissionId)],
);

export const revisionsTable = pgTable(
  "revisions",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => ordersTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    requestText: text("request_text").notNull(),
    status: text("status").notNull().default("open"), // open | in_progress | completed
    staffResponse: text("staff_response"),
    resolvedByStaffId: text("resolved_by_staff_id"),
    resolvedAt: timestamp("resolved_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("revisions_order_idx").on(t.orderId)],
);

export const conciergeCasesTable = pgTable(
  "concierge_cases",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .unique()
      .references(() => ordersTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("active"), // active | scheduled | completed
    assignedStaffId: text("assigned_staff_id"),
    consultationNotes: text("consultation_notes"),
    coachingEndsAt: timestamp("coaching_ends_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("concierge_user_idx").on(t.userId)],
);

export const analyticsEventsTable = pgTable(
  "analytics_events",
  {
    id: serial("id").primaryKey(),
    eventName: text("event_name").notNull(),
    userId: text("user_id"),
    submissionId: integer("submission_id"),
    orderId: integer("order_id"),
    countryCode: text("country_code").default("US"),
    isTestMode: boolean("is_test_mode").notNull().default(false),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("analytics_event_idx").on(t.eventName, t.createdAt)],
);

export const adminAuditLogsTable = pgTable(
  "admin_audit_logs",
  {
    id: serial("id").primaryKey(),
    staffUserId: text("staff_user_id").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("audit_logs_created_idx").on(t.createdAt)],
);

export const notificationLogsTable = pgTable("notification_logs", {
  id: serial("id").primaryKey(),
  userId: text("user_id"),
  recipientEmail: text("recipient_email").notNull(),
  templateName: text("template_name").notNull(),
  subject: text("subject").notNull(),
  bodyPreview: text("body_preview").notNull(),
  provider: text("provider").notNull().default("dev_log"),
  status: text("status").notNull().default("logged"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

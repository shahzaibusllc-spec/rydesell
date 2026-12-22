# RydeSell

RydeSell is a mobile-first AI car-selling assistant for private vehicle owners. Users speak naturally about their car, upload private photos, confirm extracted facts, preview their strategy, and unlock a personalized $5 PDF selling playbook with purchase-aware upgrades.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the Express 5 API server
- `pnpm --filter @workspace/rydsell run dev` — run the mobile-first React + Vite frontend
- `pnpm run typecheck` — full TypeScript check across all packages
- `pnpm --filter @workspace/db run push` — push Drizzle schema changes to PostgreSQL

## Stack

- **Monorepo**: pnpm workspaces, Node.js 24, TypeScript 5.9
- **Frontend**: React, Vite, Tailwind CSS v4, Wouter, TanStack Query, Framer Motion, Clerk Auth (`@clerk/react`)
- **Backend**: Express 5, Drizzle ORM, PostgreSQL, Clerk (`@clerk/express`), OpenAI AI Integrations (`gpt-4o-mini-transcribe` + `gpt-6.1-sol`), Replit App Storage (`@google-cloud/storage`), `pdfkit`, Stripe SDK

## Where things live

- `lib/db/src/schema/rydsell.ts` — 26-table normalized PostgreSQL schema
- `artifacts/api-server/src/lib/` — auth & guest merge, OpenAI voice/extraction/playbook engine, PDF generator, pricing & upgrade credit engine, idempotent payment settlement, App Storage helpers
- `artifacts/api-server/src/routes/` — `catalogue.ts`, `submissions.ts`, `checkout.ts`, `admin.ts`, `storage.ts`
- `artifacts/rydsell/src/pages/` — `HomePage.tsx`, `IntakePage.tsx`, `DashboardPage.tsx`, `AdminPage.tsx`

## Architecture decisions

- **Private-by-default file storage**: All voice clips, vehicle photographs, and generated PDF playbooks are stored in private Replit App Storage (`/objects/...`) and streamed only after ownership or staff role checks.
- **Explicit 3-state fact trust**: Extracted facts are labeled `owner_reported`, `customer_confirmed`, or `ai_observed` so AI observations are never presented as verified mechanical facts.
- **Purchase-aware upgrade credits**: Upgrading from the $5 Playbook to the $79 Complete Selling Kit or $199 Seller Concierge automatically credits prior paid deliverables on that vehicle.
- **Stripe + clearly labeled Development/Test Checkout Mode**: When `STRIPE_SECRET_KEY` is configured, checkout uses Stripe Checkout + webhook signature verification; otherwise, a clearly labeled test mode exercises the exact same idempotent server-side settlement and PDF pipeline and flags test orders separately in Admin analytics.
- **First signed-in user bootstrap**: The first authenticated Clerk user is automatically granted `super_admin` so the founder can immediately access `/admin`.

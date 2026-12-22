# RydeSell

RydeSell is a voice-first AI assistant that helps private sellers prepare vehicle listings and selling materials.

## Workspace commands

- `pnpm install` — install workspace dependencies
- `pnpm run typecheck` — check TypeScript across the workspace
- `pnpm --filter @workspace/rydsell run dev` — run the web app
- `pnpm --filter @workspace/api-server run dev` — run the API server

The web app and API server are under `artifacts/rydsell` and `artifacts/api-server`. Shared packages needed by those services are under `lib/`.

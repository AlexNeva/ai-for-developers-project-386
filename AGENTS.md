# AGENTS.md

Two independent packages, no root workspace/`package.json`: `backend/` (Elysia on Bun) and `frontend/` (React 19 + Vite + TypeScript). The callMe MVP API is implemented under `/api` and the frontend consumes it through the committed generated OpenAPI client.

`mise.toml` + `mise.lock` (repo root) are the source of truth for tool versions (Node 26, Bun 1.4.5, pnpm 12, Biome 2.6.11, hk, pitchfork), env, tasks, hooks, and daemons. Trust them over any prose docs.

## Setup and verification

```bash
mise trust && mise install   # postinstall also installs deps + hk git hooks (CI uses: mise install --locked)
mise run check               # api:check → lint → typecheck → smoke (both test suites + live GET / check); same in CI and hk pre-push
mise run install             # bun (backend) + pnpm (frontend) deps from lockfiles, frozen
mise run lint|typecheck|test|format        # :backend / :frontend variants exist for each
mise run api:gen             # export backend/openapi.json, then generate frontend/src/api/generated
mise run api:check           # api:gen + git diff --exit-code on backend/openapi.json and frontend/src/api/generated
```

- Package managers are per-package and not interchangeable: backend = `bun install --frozen-lockfile --cwd backend` (`bun.lock`), frontend = `pnpm install --frozen-lockfile --dir frontend` (`pnpm-lock.yaml`). Never npm/yarn; there is no workspace to add deps to.
- If `mise` is unavailable, run the equivalents inside each package dir: backend `bun test`, `bun run typecheck` (`tsc --noEmit`), `biome check src`; frontend `pnpm exec tsc -b`, `pnpm test:run`, `biome check src vite.config.ts vitest.config.ts openapi-ts.config.ts` (binaries also exist in each `node_modules/.bin`).
- Single test: backend `bun test src/app.test.ts -t "404"`; frontend `pnpm exec vitest run src/App.test.tsx -t "heading"`. Note `pnpm test` in frontend starts Vitest watch mode — use `pnpm test:run` / `mise run test:frontend` for non-interactive runs.
- `mise run check` leaves the backend daemon running (port 3000); stop it with `mise daemons stop backend`.

## Config / env

- `mise.toml` `[env]` sets `NODE_ENV=development` and a dev-only `HOST_SECRET` (≥32 chars). Backend startup requires `HOST_SECRET` (no default in `loadConfig`, fail-fast if missing/short). Other backend variables: `PORT` (default `3000`), `HOST_TIMEZONE` (default `UTC`), `HOST_WORKING_HOURS` (JSON per weekday; default Mon–Fri `09:00–18:00`), `DATABASE_PATH` (default `data/callme.sqlite`), `FRONTEND_DIST` (in production defaults to `../frontend/dist` relative to `backend/src`, served with SPA fallback).
- No `.env` files; test tasks override `NODE_ENV=test`, build uses `production`. Optional frontend build var `VITE_API_URL` overrides the API origin; when unset it is `""` (same-origin `/api` through the Vite proxy).

## Dev servers

```bash
mise daemons start            # pitchfork: backend :3000 + frontend :5173 (127.0.0.1); also ls|logs|stop|restart
mise run dev:backend          # foreground: bun run --watch src/index.ts
mise run dev:frontend         # foreground: vite
mise run build                # frontend only (tsc -b && vite build); backend has no build — Bun runs TS directly
```

- Vite dev server proxies `/api` → `http://127.0.0.1:3000` (`frontend/vite.config.ts`), so frontend code calls relative `/api/...` paths in dev without CORS.
- Backend API docs: Scalar UI at `http://127.0.0.1:3000/openapi`, raw OpenAPI JSON at `http://127.0.0.1:3000/openapi/json` (served by `@elysia/openapi`).

## API (contract, generation, client)

Generation is one-way: backend Elysia → `backend/openapi.json` → `frontend/src/api/generated/` (types/SDK/TanStack Query helpers + `client.gen.ts`). Both generated artifacts are committed and checked for freshness by `mise run api:check` inside `check`. Frontend never imports code from `backend/`.

- Source of truth is the Elysia app factory `createApp({ config, clock, databasePath, busyTimeoutMs? })` in `backend/src/app.ts` (`@elysia/openapi`; Scalar at `/openapi`). Routes live under `/api`: `GET /api/host-config`, `GET/POST /api/event-types`, `GET /api/event-types/:eventTypeId`, `GET /api/event-types/:eventTypeId/slots`, `POST /api/bookings`, `GET /api/host/bookings`. Routes declare `t.*` schemas + `detail` (`operationId`, `summary`, `tags`); protected operations (`createEventType`, `listUpcomingBookings`) declare `security: [{ bearerAuth: [] }]`.
- Host auth is enforced in an `onRequest` hook before body parsing/validation for the protected method+path pairs (so malformed bodies still return 401/429 and count toward the per-IP rate limit). Failed attempts are rate-limited in `auth.ts` with periodic expiry pruning; `errors.ts` defines the unified envelope, `AppError` factories, and `isStorageBusyError` (global `onError` maps `SQLITE_BUSY`/`SQLITE_BUSY_SNAPSHOT`/errno 5/517 to 503 `STORAGE_BUSY`).
- `backend/src/scripts/export-openapi.ts` (`bun run openapi:export` in `backend/`) creates an app via the factory and exports the spec via `app.handle(new Request("http://localhost/openapi/json"))` — no running server/port needed — into `backend/openapi.json`.
- `frontend/openapi-ts.config.ts` reads `../backend/openapi.json` and generates `frontend/src/api/generated/`. Task flow: `mise run api:gen` (`api:spec` → `api:client`) or `pnpm api:gen` in `frontend/`. Never hand-edit `frontend/src/api/generated/`; it is excluded from Biome (`frontend/biome.json`). Regenerate instead.
- Hand-written runtime client config lives in `frontend/src/api/hey-api.ts` (referenced by `runtimeConfigPath`): `baseUrl` is `import.meta.env.VITE_API_URL ?? ""`; `auth` calls `getStoredHostSecret()`, so generated protected SDK operations automatically send `Authorization: Bearer <secret>` from `sessionStorage` without passing headers through TanStack Query keys or mutation variables. Do not manually construct `Authorization` headers in pages.
- TanStack Query: `createQueryClient()` in `frontend/src/lib/queryClient.ts` (queries `staleTime` 30s / `retry` 1, mutations `retry: false`) is provided in `frontend/src/main.tsx` together with `ReactQueryDevtools` (dev only). Components use generated helpers from `@/api/generated/@tanstack/react-query.gen`: `useQuery(getXOptions(...))`, `useMutation(createXMutation())`. Queries that must refresh regardless of freshness on focus set `refetchOnWindowFocus: "always"` (slots and host bookings). Put shared invalidation and API error parsing/code→message mapping in `frontend/src/api/queries.ts` (`readApiError`, `mapApiError`, message constants, `invalidateEventTypes`); `api/errors.ts` no longer exists.
- Frontend UI copy follows `GLOSSARY.md` (Тип события, Слот, Бронирование, Хост, Гость) while keeping exact spec-mandated texts in `docs/spec.md` §8.4 unchanged.

## Tests

- Backend tests are HTTP-level through `createApp` + `app.handle(...)` with injected config, fixed/mutable `Clock`, and temp SQLite; use `backend/src/testHarness.ts` (`createTestApp`, `request`, `postJson`, `createEventType`, `getSlots`, `seedBooking`, `workingHours`, `parseError`, `cleanupTempDirs`). Direct SQLite connections are allowed for DB trigger/seed and lock tests. Expected fixed `now` is `2026-12-16T09:55:00.000Z`.
- Frontend tests render via `renderTestApp()` from `frontend/src/test/renderApp.tsx`: it uses `createQueryClient({ retry: false })` so tests mirror production `staleTime: 30s` without retrying failures, provides a memory router, and returns `{ router, queryClient }`. Mock network with `mockFetch` from `frontend/src/test/fetchMock.ts` (recorded requests, `jsonResponse`); `test/setup.ts` resolves relative request URLs so `baseUrl: ""` works under Node's `Request`.
- Backend daemon smoke uses `GET /`; frontend build typechecks via `tsc -b`.

## Layout / entrypoints

- Backend: `src/app.ts` exports `createApp(...)` returning the Elysia app (tests use `app.handle(...)` without listening); `src/index.ts` reads env config once via `loadConfig`, fails fast on invalid config, opens the default DB path, optionally serves the built frontend (`staticFiles.ts`), and listens on `0.0.0.0:$PORT` (default 3000; `mise.toml` daemons/smoke still use 3000). Modules: `config.ts` (host config + env parsing), `clock.ts` (Clock), `hostTime.ts` (host-local date/wall-clock helpers + DST-safe timezone conversion), `database.ts` / `migrations.ts` (SQLite PRAGMAs + migrations + overlap trigger), `errors.ts` (envelope, AppError factories, SQLite busy detection), `auth.ts` (header check + rate limiter), `eventTypes.ts`, `bookings.ts`, `slots.ts` (slot generation/validation), `staticFiles.ts`, `scripts/export-openapi.ts`, `testHarness.ts`. Deployment artifacts: `Dockerfile`, `.dockerignore`, `render.yaml`, `railway.json`, `opencode.json` (Render/Railway MCP config, no secrets).
- Frontend: entry `frontend/src/main.tsx` → `App.tsx`. Alias `@/*` → `./src/*` is defined in `vite.config.ts`, `vitest.config.ts`, and the tsconfigs — keep them in sync if changed. Routing: TanStack Router (`@tanstack/react-router`) in `src/router.ts` (`/`, `/book/$eventTypeId`, `/host`, legacy `/booking` redirect).
- Frontend API layer: `src/api/generated/` (generated by hey-api), `src/api/hey-api.ts` (baseUrl + auth), `src/api/queries.ts` (error mapping + invalidation), `src/lib/queryClient.ts`, `openapi-ts.config.ts`.
- Frontend pages/components: `src/pages/{HomePage,BookingPage,HostPage}.tsx`; shared `components/LoadError.tsx`; booking subcomponents `components/booking/{SlotPicker,GuestBookingForm,BookingConfirmation}.tsx`; host subcomponents `components/host/{HostEventTypeForm,HostBookingsList}.tsx`; `components/SiteLayout.tsx`.
- Frontend libs: `src/lib/datetime.ts` (ru-RU host timezone date/time formatting, DST-aware UTC offset, `hostTimezoneLabel(timeZone, instant)` for the displayed date), `src/lib/hostSecret.ts` (sessionStorage secret), `src/lib/format.ts`, `src/lib/utils.ts` (`cn`).
- Frontend styling/UI: Tailwind v4 via `@tailwindcss/vite` (no `tailwind.config.*`), shadcn/ui (`frontend/components.json`, style `base-nova`) with components in `src/components/ui/`.

## Commits

Conventional Commits: `<type>(<scope>): <description>` — lowercase imperative description, scope optional for repo-wide changes. Scopes in use: `backend`, `frontend`, `dev` (tooling/env); types in use: `feat`, `fix`, `test`, `chore`, `docs`, `refactor`. Examples: `feat(backend): add Elysia app`, `chore(dev): migrate dev environment to mise`, `chore: ignore .DS_Store files`.

The implementation commit references the ticket it closes, e.g. `feat: book a free slot (#12)`. Review fixes reference the review issue, e.g. `fix: address code review findings (#11)`.

## Gotchas

- Biome has separate root configs (`backend/biome.json`, `frontend/biome.json`) and must run inside each package dir — running it from the repo root over both fails on nested roots. This is why `hk.pkl` uses `subprojects`. Formatting is enforced by `biome check` (lint + format), not just `biome lint`. Vendored SVGs are exempt from the final-newline hook rule (`hk.pkl`).
- Frontend typecheck/build is `tsc -b` (project references in `tsconfig.json` → `tsconfig.app.json` + `tsconfig.node.json`); plain `tsc --noEmit` on the root tsconfig checks nothing.
- `frontend/vitest.config.ts` is intentionally separate from `vite.config.ts`: tests run without the React Compiler Babel plugin (`@rolldown/plugin-babel` + `reactCompilerPreset` in `vite.config.ts`) to stay fast. Don't merge them or add the plugin to tests.
- Relative `baseUrl: ""` requests need absolute URLs in Node/jsdom tests; `frontend/src/test/setup.ts` wraps `Request` to resolve relative paths against `http://localhost`. Don't add a `window.location.origin` fallback to `hey-api.ts`.
- Git hooks via hk (`hk install --mise`, done by mise postinstall): pre-commit = Biome fix on staged files only, pre-push = full `mise run check`.
- Do not edit/delete `.github/workflows/hexlet-check.yml` — it is auto-generated for Hexlet (also don't rename the repository). `.github/workflows/check.yml` is ours and mirrors `mise run check`.
- Generated/local artifacts (`dist/`, `coverage/`, `node_modules/`) are gitignored per package; don't commit them. Exception: `backend/openapi.json` and `frontend/src/api/generated/` are generated but meant to be committed — regenerate, never edit by hand.
- Frontend TypeScript is pinned `~6.0.3` (backend stays on `^7.0.2`): `@hey-api/openapi-ts` uses the TypeScript compiler API at runtime, which the native TypeScript 7 package does not expose. Don't bump frontend `typescript` to 7 until hey-api supports it; `pnpm api:gen` will crash with `Cannot read properties of undefined (reading 'AnyKeyword')`.

## Agent skills

### Issue tracker

Issues live in GitHub Issues (`AlexNeva/ai-for-developers-project-386`, via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default triage vocab: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

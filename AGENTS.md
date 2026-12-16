# AGENTS.md

Two independent packages, no root workspace/`package.json`: `backend/` (Elysia on Bun) and `frontend/` (React 19 + Vite + TypeScript). There are no real API routes or frontend→backend calls yet (only the `/` smoke route), but the OpenAPI → frontend client pipeline, Vite `/api` proxy, and TanStack Query are already wired — see the API section below.

`mise.toml` + `mise.lock` (repo root) are the source of truth for tool versions (Node 26, Bun 1.4.5, pnpm 12, Biome 2.6.11, hk, pitchfork), env, tasks, hooks, and daemons. Trust them over any prose docs.

## Setup and verification

```bash
mise trust && mise install   # postinstall also installs deps + hk git hooks (CI uses: mise install --locked)
mise run check               # lint → typecheck → smoke (both test suites + live GET / check); same in CI and hk pre-push
mise run install             # bun (backend) + pnpm (frontend) deps from lockfiles, frozen
mise run lint|typecheck|test|format        # :backend / :frontend variants exist for each
mise run api:gen             # export backend/openapi.json, then generate frontend/src/api/generated (not part of check yet)
```

- Package managers are per-package and not interchangeable: backend = `bun install --frozen-lockfile --cwd backend` (`bun.lock`), frontend = `pnpm install --frozen-lockfile --dir frontend` (`pnpm-lock.yaml`). Never npm/yarn; there is no workspace to add deps to.
- If `mise` is unavailable, run the equivalents inside each package dir: backend `bun test`, `bun run typecheck` (`tsc --noEmit`), `biome check src`; frontend `pnpm exec tsc -b`, `pnpm test:run`, `biome check src vite.config.ts vitest.config.ts openapi-ts.config.ts` (binaries also exist in each `node_modules/.bin`).
- Single test: backend `bun test src/app.test.ts -t "404"`; frontend `pnpm exec vitest run src/App.test.tsx -t "heading"`. Note `pnpm test` in frontend starts Vitest watch mode — use `pnpm test:run` / `mise run test:frontend` for non-interactive runs.
- `mise run check` leaves the backend daemon running (port 3000); stop it with `mise daemons stop backend`.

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

The pipeline is configured but no API endpoints or generated client exist yet. Generation is one-way: backend Elysia → OpenAPI JSON → frontend types/SDK/TanStack Query helpers. Frontend never imports code from `backend/`.

- Source of truth is the Elysia app factory `createApp({ config, clock, databasePath })` in `backend/src/app.ts` (`@elysia/openapi` plugin is installed; Scalar at `/openapi`). New API routes live under `/api` and must declare `t.*` schemas + `detail` (`operationId`, `summary`, `tags`) — otherwise the exported spec and generated SDK are untyped/empty.
- `backend/src/scripts/export-openapi.ts` (`bun run openapi:export` in `backend/`) creates an app via the factory and exports the spec via `app.handle(new Request("http://localhost/openapi/json"))` — no running server/port needed — into `backend/openapi.json`.
- `frontend/openapi-ts.config.ts` reads `../backend/openapi.json` and generates `frontend/src/api/generated/` with `@hey-api/client-fetch`, `@hey-api/typescript`, `@hey-api/sdk`, and `@tanstack/react-query` (query/mutation options + keys). Task flow: `mise run api:gen` (`api:spec` → `api:client`) or `pnpm api:gen` in `frontend/`. When routes are added: run `mise run api:gen`, commit `backend/openapi.json` + `frontend/src/api/generated/`, and add a freshness check (`git diff --exit-code`) to `mise run check`.
- Never hand-edit `frontend/src/api/generated/`; it is excluded from Biome (`frontend/biome.json`). Regenerate instead.
- Hand-written runtime client config lives in `frontend/src/api/hey-api.ts` (referenced by `runtimeConfigPath`): `baseUrl` is `import.meta.env.VITE_API_URL ?? ""` — empty means same-origin `/api/...` through the Vite proxy in dev; set `VITE_API_URL` for deployments on another origin. Shared headers/interceptors belong here, not in generated files.
- TanStack Query: `createQueryClient()` in `frontend/src/lib/queryClient.ts` (queries `staleTime` 30s / `retry` 1, mutations `retry: false`) is provided in `frontend/src/main.tsx` together with `ReactQueryDevtools` (dev only). Components use generated helpers from `@/api/generated/@tanstack/react-query.gen`: `useQuery(getXOptions(...))`, `useMutation(createXMutation())`, invalidation via `getXQueryKey()`. Put shared invalidation/error logic in `frontend/src/api/queries.ts`; don't wrap every generated call.
- Tests: frontend tests that render pages using queries should use `renderTestApp()` from `frontend/src/test/renderApp.tsx` (wraps `QueryClientProvider` with a fresh client and `retry: false`); mock `fetch`/use MSW instead of hitting a real backend. Backend tests keep using `app.handle(...)`.

## Layout / entrypoints

- Backend: `backend/src/app.ts` exports `createApp({ config, clock, databasePath })` returning the Elysia app (tests inject config/clock/temp DB and use `app.handle(...)` without listening); `backend/src/index.ts` reads env config once via `loadConfig`, fails fast on invalid config, opens the default DB path, and listens on port 3000 — port is hard-coded there and duplicated in `mise.toml` daemons/smoke. Supporting modules: `config.ts` (host config + env parsing), `clock.ts` (Clock + host-local dates), `database.ts` / `migrations.ts` (SQLite PRAGMAs + migrations), `errors.ts` (unified error envelope).
- Frontend: entry `frontend/src/main.tsx` → `App.tsx`. Alias `@/*` → `./src/*` is defined in `vite.config.ts`, `vitest.config.ts`, and the tsconfigs — keep them in sync if changed.
- Frontend routing: TanStack Router (`@tanstack/react-router`) in `src/router.ts`, wired via `RouterProvider` in `App.tsx`.
- Frontend API layer: `src/api/generated/` (generated by hey-api when `mise run api:gen` is run; currently absent), `src/api/hey-api.ts` (hand-written client config), `src/lib/queryClient.ts`, `openapi-ts.config.ts`.
- Frontend styling/UI: Tailwind v4 via `@tailwindcss/vite` (no `tailwind.config.*`), shadcn/ui (`frontend/components.json`, style `base-nova`) with components in `src/components/ui/` and `cn` util in `src/lib/utils.ts`.
- No `.env` files; `mise.toml` sets `NODE_ENV=development`, test tasks override to `test`, build to `production`. Optional `VITE_API_URL` overrides the API origin at build time.

## Commits

Conventional Commits: `<type>(<scope>): <description>` — lowercase imperative description, scope optional for repo-wide changes. Scopes in use: `backend`, `frontend`, `dev` (tooling/env); types in use: `feat`, `fix`, `test`, `chore`, `docs`, `refactor`. Examples: `feat(backend): add Elysia app`, `chore(dev): migrate dev environment to mise`, `chore: ignore .DS_Store files`.

The implementation commit references the ticket it closes, e.g. `feat: book a free slot (#12)`.

## Gotchas

- Biome has separate root configs (`backend/biome.json`, `frontend/biome.json`) and must run inside each package dir — running it from the repo root over both fails on nested roots. This is why `hk.pkl` uses `subprojects`. Formatting is enforced by `biome check` (lint + format), not just `biome lint`. Vendored SVGs are exempt from the final-newline hook rule (`hk.pkl`).
- Frontend typecheck/build is `tsc -b` (project references in `tsconfig.json` → `tsconfig.app.json` + `tsconfig.node.json`); plain `tsc --noEmit` on the root tsconfig checks nothing.
- `frontend/vitest.config.ts` is intentionally separate from `vite.config.ts`: tests run without the React Compiler Babel plugin (`@rolldown/plugin-babel` + `reactCompilerPreset` in `vite.config.ts`) to stay fast. Don't merge them or add the plugin to tests.
- Git hooks via hk (`hk install --mise`, done by mise postinstall): pre-commit = Biome fix on staged files only, pre-push = full `mise run check`.
- Do not edit/delete `.github/workflows/hexlet-check.yml` — it is auto-generated for Hexlet (also don't rename the repository). `.github/workflows/check.yml` is ours and mirrors `mise run check`.
- Generated/local artifacts (`dist/`, `coverage/`, `node_modules/`) are gitignored per package; don't commit them. Exception once the API pipeline is used: `backend/openapi.json` and `frontend/src/api/generated/` are generated but are meant to be committed — regenerate, never edit by hand.
- Frontend TypeScript is pinned `~6.0.3` (backend stays on `^7.0.2`): `@hey-api/openapi-ts` uses the TypeScript compiler API at runtime, which the native TypeScript 7 package does not expose. Don't bump frontend `typescript` to 7 until hey-api supports it; `pnpm api:gen` will crash with `Cannot read properties of undefined (reading 'AnyKeyword')`.

## Agent skills

### Issue tracker

Issues live in GitHub Issues (`AlexNeva/ai-for-developers-project-386`, via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default triage vocab: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

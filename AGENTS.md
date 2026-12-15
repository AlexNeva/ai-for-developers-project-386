# AGENTS.md

Two independent packages, no root workspace/`package.json`: `backend/` (Elysia on Bun) and `frontend/` (React 19 + Vite + TypeScript). They are not wired together yet — no frontend→backend calls and no Vite proxy.

`mise.toml` + `mise.lock` (repo root) are the source of truth for tool versions (Node 26, Bun 1.4.5, pnpm 12, Biome 2.6.11, hk, pitchfork), env, tasks, hooks, and daemons. Trust them over any prose docs.

## Setup and verification

```bash
mise trust && mise install   # postinstall also installs deps + hk git hooks (CI uses: mise install --locked)
mise run check               # lint → typecheck → smoke (both test suites + live GET / check); same in CI and hk pre-push
mise run install             # bun (backend) + pnpm (frontend) deps from lockfiles, frozen
mise run lint|typecheck|test|format        # :backend / :frontend variants exist for each
```

- Package managers are per-package and not interchangeable: backend = `bun install --frozen-lockfile --cwd backend` (`bun.lock`), frontend = `pnpm install --frozen-lockfile --dir frontend` (`pnpm-lock.yaml`). Never npm/yarn; there is no workspace to add deps to.
- If `mise` is unavailable, run the equivalents inside each package dir: backend `bun test`, `bun run typecheck` (`tsc --noEmit`), `biome check src`; frontend `pnpm exec tsc -b`, `pnpm test:run`, `biome check src vite.config.ts vitest.config.ts` (binaries also exist in each `node_modules/.bin`).
- Single test: backend `bun test src/app.test.ts -t "404"`; frontend `pnpm exec vitest run src/App.test.tsx -t "heading"`. Note `pnpm test` in frontend starts Vitest watch mode — use `pnpm test:run` / `mise run test:frontend` for non-interactive runs.
- `mise run check` leaves the backend daemon running (port 3000); stop it with `mise daemons stop backend`.

## Dev servers

```bash
mise daemons start            # pitchfork: backend :3000 + frontend :5173 (127.0.0.1); also ls|logs|stop|restart
mise run dev:backend          # foreground: bun run --watch src/index.ts
mise run dev:frontend         # foreground: vite
mise run build                # frontend only (tsc -b && vite build); backend has no build — Bun runs TS directly
```

## Layout / entrypoints

- Backend: `backend/src/app.ts` exports the Elysia `app` (tests use `app.handle(...)` without listening); `backend/src/index.ts` only calls `app.listen(3000)` — port is hard-coded there and duplicated in `mise.toml` daemons/smoke.
- Frontend: entry `frontend/src/main.tsx` → `App.tsx`. Alias `@/*` → `./src/*` is defined in `vite.config.ts`, `vitest.config.ts`, and the tsconfigs — keep them in sync if changed.
- Frontend routing: TanStack Router (`@tanstack/react-router` in `frontend/package.json`) — use it for routing (not yet wired into `App.tsx`/`main.tsx`).
- Frontend styling/UI: Tailwind v4 via `@tailwindcss/vite` (no `tailwind.config.*`), shadcn/ui (`frontend/components.json`, style `base-nova`) with components in `src/components/ui/` and `cn` util in `src/lib/utils.ts`.
- No `.env` files; `mise.toml` sets `NODE_ENV=development`, test tasks override to `test`, build to `production`.

## Commits

Conventional Commits: `<type>(<scope>): <description>` — lowercase imperative description, scope optional for repo-wide changes. Scopes in use: `backend`, `frontend`, `dev` (tooling/env); types in use: `feat`, `fix`, `test`, `chore`, `docs`, `refactor`. Examples: `feat(backend): add Elysia app`, `chore(dev): migrate dev environment to mise`, `chore: ignore .DS_Store files`.

## Gotchas

- Biome has separate root configs (`backend/biome.json`, `frontend/biome.json`) and must run inside each package dir — running it from the repo root over both fails on nested roots. This is why `hk.pkl` uses `subprojects`. Formatting is enforced by `biome check` (lint + format), not just `biome lint`. Vendored SVGs are exempt from the final-newline hook rule (`hk.pkl`).
- Frontend typecheck/build is `tsc -b` (project references in `tsconfig.json` → `tsconfig.app.json` + `tsconfig.node.json`); plain `tsc --noEmit` on the root tsconfig checks nothing.
- `frontend/vitest.config.ts` is intentionally separate from `vite.config.ts`: tests run without the React Compiler Babel plugin (`@rolldown/plugin-babel` + `reactCompilerPreset` in `vite.config.ts`) to stay fast. Don't merge them or add the plugin to tests.
- Git hooks via hk (`hk install --mise`, done by mise postinstall): pre-commit = Biome fix on staged files only, pre-push = full `mise run check`.
- Do not edit/delete `.github/workflows/hexlet-check.yml` — it is auto-generated for Hexlet (also don't rename the repository). `.github/workflows/check.yml` is ours and mirrors `mise run check`.
- Generated/local artifacts (`dist/`, `coverage/`, `node_modules/`) are gitignored per package; don't commit them.

## Agent skills

### Issue tracker

Issues live in GitHub Issues (`AlexNeva/ai-for-developers-project-386`, via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default triage vocab: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

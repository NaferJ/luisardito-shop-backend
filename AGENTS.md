# Luisardito Backend

Node.js 20 REST API for the Luisardito gamified points and rewards system. Express 5.1, Sequelize 6.37 ORM over MySQL 8.0, Redis 7 cache (ioredis), TypeScript (CommonJS, tsx runtime), Jest tests. Integrates Kick (OAuth 2.0, chat bot, webhooks) and Discord (discord.js 14), with Cloudinary image storage, node-cron scheduled tasks, pdfkit PDF generation, and bcryptjs password hashing. Containerized with Docker Compose.

See `.github/copilot-instructions.md` for full code conventions and rules.

## Commands

- `npm run dev` — dev server with hot reload (the user runs this; AI should not)
- `npm run build` — TypeScript compile to `dist/` (`tsc -p tsconfig.build.json`)
- `npm run start` — run from source with `tsx app.ts`
- `npm run start:prod` — serve the compiled build (`node dist/app.js`)
- `npm run lint` — ESLint
- `npm run lint:fix` — ESLint with `--fix`
- `npm run format` / `npm run format:check` — Prettier
- `npm run typecheck` — `tsc --noEmit`
- `npm test` / `npm run test:watch` — Jest
- `npm run migrate` / `migrate:status` / `migrate:undo` / `migrate:undo:all` — Sequelize migrations
- `npm run seed` / `seed:undo` — Sequelize seeders
- `npm run setup-db` — `migrate` then `seed`
- `npm run reset-db` — undo all migrations, then `setup-db`
- `npm run dev:setup` — start the `db` container, then migrate and seed
- `npm run dev:reset` — tear down containers/volumes, recreate `db`, then migrate and seed
- `npm run docker:dev` / `docker:dev:down` / `docker:dev:logs` — full Docker Compose dev stack
- `npm ci` — install dependencies **exactly as locked** (use this locally instead of `npm install`)

### Windows / cross-platform lock file note

CI runs on `ubuntu-latest`. Some dependencies have platform-specific optional dependencies. **`npm install` on Windows silently drops the Linux-only optional dependency entries from `package-lock.json`**, which then breaks `npm ci` in CI with `Missing: ... from lock file` errors.

Rules to avoid this:

1. **Never run plain `npm install` on Windows** after the lock file is correct — it rewrites the lock and strips Linux entries. Use `npm ci` for routine local installs instead; it only reads the lock, never rewrites it.
2. **When adding/updating a dependency**, regenerate the lock file in a Linux container so both platforms' optional deps are recorded:
   ```powershell
   docker run --rm -v "${PWD}:/app" -w /app node:22 sh -c "npm install --no-audit --no-fund"
   ```
   Then run `npm ci` locally (Windows) to install from the corrected lock without touching it again.
   From Git Bash, use `MSYS_NO_PATHCONV=1` and `$(pwd -W)` instead of `${PWD}` — Git Bash rewrites `-w /app` into a Windows path. PowerShell works as written.
3. Verify before pushing: `docker run --rm -v "${PWD}:/app" -w /app node:22 sh -c "rm -rf node_modules && npm ci"` should succeed with no errors — this exactly mirrors CI.

## Environment

`.env.example` is the single source of truth for env var documentation. Real secrets live in `.env`, `.env.development`, `.env.development.local` (all gitignored). Config is centralized in `config.ts` — read env vars through it, not `process.env` ad-hoc. Key vars:

- `PORT` — server port (default `3000`)
- `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` / `DB_SSL` — MySQL connection
- `JWT_SECRET` — JWT signing secret
- `KICK_CLIENT_ID` / `KICK_CLIENT_SECRET` / `KICK_REDIRECT_URI` — Kick OAuth
- `KICK_BROADCASTER_ID` — main streamer Kick ID
- `KICK_OAUTH_*` / `KICK_API_BASE_URL` — Kick API endpoints
- Cloudinary, Discord, and Redis vars are documented in `.env.example` / `.env.cloudinary-example`

On the production VPS, the CD workflow writes the production `.env` from GitHub secrets (see `.github/workflows/prod-cd.yml`).

## Frontend dependency

This backend is consumed by the `luisardito-shop-frontend` API (read-only). API response-shape changes are consumer-visible: if you add, remove, or rename a response field, document it in the PR and flag any frontend impact. If a data-shape mismatch is found on the frontend, it is a backend bug and must be fixed here, not worked around silently in the frontend.

## Docker Compose

The base `docker-compose.yml` defines three services:

- **db** — MySQL 8.0 with a persistent volume and a health check.
- **redis** — Redis 7-alpine with a persistent volume and a health check.
- **api** — The Node.js application built from the Dockerfile, depending on `db` and `redis` being healthy.

Development overrides live in `docker-compose.override.yml` (hot reload, published ports, development env) and production overrides in `docker-compose.prod.yml` (production env file, restart policy, host port mapping). Compose applies the override file automatically in development; production deploys pass both files explicitly.

## CI/CD

- **CI (`ci.yml`)** — Triggers on pushes to `dev` and PRs to `dev` or `main`. Runs on GitHub-hosted runners (`ubuntu-latest`).
- **Production CD (`prod-cd.yml`)** — Triggers on pushes to `main` and `workflow_dispatch`. Builds multi-arch (amd64 + arm64) images on GitHub-hosted runners, publishes them to GHCR, and deploys over SSH. `workflow_dispatch` with `image_tag` redeploys an existing image tag.

## Issue tracking (Linear)

The backlog lives in Linear — workspace `NaferJ`, team key `NAF`, project `luisardito`. Issues are created in Linear only, never on GitHub. Follow the global workflow in the user's `AGENTS.md` ("Issue tracking (Linear)") and the `new-issue` skill.

- Exactly one category label per issue: `feature` `bug` `ops` `content` `tooling`. Priority uses Linear's native field. Sprints are Linear cycles — `sprint-N` labels are retired.
- Every issue is assigned to `NaferJ` at creation — solo project, no unassigned tickets.
- Branch names embed the lowercase issue id (e.g. `feat/naf-24-short-slug`). Use `prepare-pr` and write `Closes NAF-N` in the PR body for completed work or `Refs NAF-N` for partial work. Linear handles review and merge transitions.
- PRs are assigned to `NaferJ` and carry the same category label as the linked issue.
- The GitHub Issues tab stays enabled for external reports only — check Linear for a matching or synced ticket before filing, then close the original with a link.

### Milestones

Milestones group PRs toward a **release version** (e.g. "v1.1.0"). They are NOT the same as cycles:

- **Cycle** = time box ("what am I working on this cycle")
- **Milestone** = release target ("what version does this ship in")

Only create a milestone when shipping a version with consumer-visible changes. Tooling/ops/internal cycles get NO milestone.

### Project updates

Use Linear project updates for high-level health reports — one when a cycle starts, one when it ends, plus exceptions (at risk, major milestone shipped). Each has a health status (on track / at risk / off track) and a short Markdown message. Not every session.

### Issue templates

Templates in `.github/ISSUE_TEMPLATE/` (`feature.md`, `content.md`, `tooling.md`) remain the structural reference for a well-written issue — use them when drafting Linear issue descriptions.

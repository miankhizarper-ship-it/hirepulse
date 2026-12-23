# Changelog

All notable changes per phase. Dates are 2026 unless noted.

## Phase 7A-1 — Deployment preparation (config, gates, build-time headers)

### Environments (STEP 1)
- `apps/api/wrangler.jsonc`: the top-level config is now explicitly the local
  dev environment (`hirepulse-api-dev`, never deployed); new `env.staging`
  (`hirepulse-api-staging`, db `hirepulse_staging`, namespace_ids 2001-2012)
  and `env.production` (`hirepulse-api-production`, db `hirepulse`, 3001-3012)
  sections with ALL plain vars repeated per env (WEB_ORIGIN,
  CLERK_AUTHORIZED_PARTIES, MONGO_DB_NAME, Cloudinary vars, AUTO_APPROVE_VERIFIED,
  USE_TRANSACTIONS, MAX_FEATURED_JOBS, MONGO_POOL_SIZE), clearly marked
  placeholder values and commented custom-domain route placeholders. Secrets
  stay out of config; `npm run secrets:print` prints the exact per-env
  `wrangler secret put ... --env ...` commands (never accepts values, never
  stores or logs them).
- `scripts/check-prod-safety.ts` refactored into `scripts/prod-safety-lib.ts`
  + CLI; new always-on checks: MOCK/localhost/dev-auth flags in the
  wrangler `env.staging`/`env.production` sections, and a root `404.html`
  guard (its presence would disable the Cloudflare Pages SPA fallback).
  New strict mode (`--strict-env staging|production [--scope api|web]`, used
  by the deploy wrappers) fails while the target environment still has
  placeholder values, a missing `apps/web/.env.<env>`, a dist built for a
  different environment, dev-fallback URLs or unconfigured keys in the built
  bundle, or an invalid/missing generated `dist/_headers`.
- 9 fixture-based CLI tests (`apps/api/tests/prod-safety.test.ts`) run the
  real script against temp fixture trees.
- `docs/ENVIRONMENTS.md`: full variable matrix (where it lives, public or
  secret, staging/production guidance), setup order, Atlas/Clerk/Cloudinary
  notes; `tsconfig.scripts.json` type-checks the root scripts (wired into
  `npm run typecheck`).

### Web build and headers (STEP 2)
- `apps/web/.env.staging.example` / `.env.production.example` (placeholders
  only); real `.env.staging` / `.env.production` are gitignored. Build
  scripts `build:staging` / `build:production` run `vite build --mode <env>`.
- `public/_headers` replaced by build-time generation:
  `headers/_headers.template` + `scripts/generate-headers.ts` fill the real
  API origin and Clerk FAPI origin into the CSP (accounts.dev wildcard only
  when no custom FAPI origin) and pick `Content-Security-Policy-Report-Only`
  (default) vs `Content-Security-Policy` from `CSP_MODE`; writes
  `dist/_headers` + `dist/deploy-env.json`. `src/headers.test.ts` rewritten
  to cover all environments, both CSP modes and the failure paths.
- `docs/CSP-ENFORCEMENT.md`: checklist for switching CSP to enforcing.

### Safe deploy scripts (STEP 3)
- `scripts/deploy/deploy-api.sh` / `deploy-web.sh` behind `npm run
  deploy:api:staging|production` / `deploy:web:staging|production`: type-check,
  lint, API + web test suites, per-environment dry-run/build, strict
  check:prod-safety, then deploy; production additionally requires
  `--yes-production` and a clean git tree. Verified: the staging wrapper
  runs the full chain and aborts at the strict check while placeholders
  remain; the production wrapper refuses without the flag.

## Phase 7A-2 — Deployment preparation (final): hygiene, db ops, smoke, CI/CD, runbooks

### Git and repo hygiene (STEP 1)
- Untracked sandbox junk from the repo root: `.tools/` (462.8 MB of MongoDB
  binaries across 10 blobs — the whole reason `.git` is 204 MB), `download/`,
  `upload/` artifacts and the root `.env`; `data/` (mongod files) was NEVER
  tracked in any commit. `data/`, `.tools/`, `download/`, `upload/`,
  `*.log`, `.env` and test artifacts added to `.gitignore` (repo root +
  hirepulse).
- `docs/GIT-HISTORY-CLEANUP.md`: mandatory-backup-first instructions to purge
  the binaries from history with `git filter-repo` (or BFG) before the first
  GitHub push, verification steps, and the re-clone warning. History itself
  was NOT rewritten (per instructions).
- Full-history secret scan (`npm run scan:secrets`, 188 blobs): only fake
  test fixtures found (`sk_test_local_placeholder`,
  `sk_test_aRealSecretFromClerkDashboard`) — no rotation needed. gitleaks/
  trufflehog are Go binaries, not installable offline; the scan script uses
  the same patterns as check-prod-safety plus Clerk/Cloudinary/AWS/GitHub.

### Database operations (STEP 2)
- `npm run db:init -- --env <staging|production>` (`apps/api/scripts/db-init.ts`):
  DRY-RUN by default (indexes would create/drop/recreate + migration document
  counts; writes nothing), `--apply` executes, production `--apply` requires
  `--yes-production` AND typing the database name (or `--confirm-db <name>`).
  MONGODB_URI only from the shell environment (never CLI, never files);
  database name from the wrangler env config; localhost URIs and URI/config
  db-name mismatches refused; host + db printed with credentials masked;
  NEVER seeds.
- `init-indexes.ts` refactored into an exported `INDEX_SPECS`/`LEGACY_DROPS`
  model so the planner diffs definitions against a live DB read-only;
  `ensureIndexes()` keeps its signature for the test suites.
- Phase-5 migration extracted to `scripts/lib/phase5-migration.ts` (plan =
  read-only counts, apply = idempotent backfills); standalone
  `migrate-phase5.ts` reuses it and is dev-guarded.
- Dev-only guard (`apps/api/scripts/lib/db-guard.ts`) applied to
  `seed-jobs.ts` (default db now `hirepulse_dev`), `seed-scale.ts` and
  `verify-seed.ts`: refuse any non-localhost URI and any database name
  without dev/test/e2e/scale. 20 new pure unit tests
  (`apps/api/tests/db-guard.test.ts`) + 4 CLI guard-order tests.
- `docs/ATLAS-SETUP.md`: least-privilege users, 0.0.0.0/0 rationale +
  compensating controls, TLS, SRV-known/UNVERIFIED-in-Workers with the exact
  non-SRV fallback, tier-based backups with a tested mongodump routine, and
  the alert set.

### Post-deploy smoke test (STEP 3)
- `npm run smoke -- --api <url> --web <url> [--expect-csp report|enforce]`
  (`scripts/smoke.ts`): 20 checks — health + health/db latency (WARN >400 ms),
  jobs list/filters/detail shapes, unknown-route error shape (accepts the
  API's auth-first 401 on unknown routes and documents why), protected 401,
  mock-auth bypass absent, security headers (nosniff/no-referrer/HSTS; CSP
  mode on web), CORS allow/deny, unsigned-webhook 401, burst rate-limit
  observation (429 reported; absence is a WARN, not a failure), web index/
  deep-link/robots/no-404.html-regression, served-bundle secret scan.
  Local run: PASS 17 / FAIL 0 / WARN 3 against wrangler dev + vite preview.

### CI/CD deploy workflow (STEP 4)
- `.github/workflows/deploy.yml`: workflow_dispatch (staging/production) +
  `v*` tag → production; requires the CI workflow (now callable via
  `workflow_call`) to pass first; GitHub Environments with production
  required-reviewers documented; runs the gated deploy scripts (with a
  mongo:7 service so the suites run fully) and the smoke test, uploading its
  output; secrets only referenced as `${{ secrets.* }}`. actionlint could not
  be installed in this sandbox (Go binary; no Go toolchain, no PyPI package,
  the npm wasm package fails to load its WASI runtime) — validation was
  PyYAML parsing + structural assertions instead; run actionlint before the
  first real run.

### Documentation (STEP 5)
- `docs/DEPLOYMENT.md` (ordered staging→production steps incl. db:init,
  webhook registration, first admin, smoke walkthrough, CSP enforcement,
  custom domains, the separate production Clerk instance marked UNVERIFIED
  where applicable), `docs/ROLLBACK.md` (Worker rollback + bindings caveat,
  dashboard-only Pages rollback + limits, bad-migration/restore, per-secret
  rotation, emergency offline procedure), `docs/LAUNCH-CHECKLIST.md`
  (pre-launch + day-1/week-1 monitoring incl. the secret scan and the 6B/7A
  risk checks). README gained the Phase 7A section; CHANGELOG this entry.

### Behavior changes carried in this phase
- No API/runtime behavior changed. Local tool defaults moved to dev-marked
  database names required by the new dev-only guard: seed-jobs and
  init-indexes default DB `hirepulse` → `hirepulse_dev` (e2e's
  `hirepulse_e2e` and scale's `hirepulse_scale` already satisfied the rule).

## Phase 6B — Performance, Accessibility, E2E, CI, UX polish, Docs

### Performance at scale (STEP 1)
- `npm run seed:scale` (dev-only, production-blocked): 200 companies / 5,000
  jobs / 5,000 users / 20,000 applications / ~31k events / audit logs into the
  separate `hirepulse_scale` database; deterministic PRNG, resettable.
- `npm run measure` (`scripts/measure-queries.ts`): explain("executionStats") +
  wall-clock timings for every major query at that scale, with COLLSCAN /
  docsExamined-per-returned / in-memory-sort / >100 ms flags.
- Sort-matched indexes for the public list default sort
  (`jobs_public_sort_featured`: page reads now examine exactly `limit`
  documents — 2,585 → 20), the recent sort, and the admin companies list;
  superseded index dropped idempotently.
- `GET /api/jobs/filters` now CDN-cacheable (`Cache-Control: public,
  s-maxage=120`); job list/detail stay uncached; authenticated responses
  `no-store`.
- Employer Kanban per-column pagination ("Load more") with exact per-stage
  server counts — verified at 260 applicants in one stage.

### Accessibility (STEP 2)
- axe suite (20 scans: every page × light/dark × desktop/mobile) — zero
  serious/critical violations after fixes; contrast checker green in both
  themes after token fixes (see docs/ACCESSIBILITY.md for the full table).
- Skip-to-content, route-change focus, native-dialog focus management, mock
  auth h1s, JobPosting/aria fixes, moderation table → stacked cards on mobile,
  reduced-motion support.

### End-to-end tests (STEP 3)
- Playwright suite (`npm run e2e`): visitor/candidate/employer/admin flows +
  authorization redirects + mobile smoke, run against `wrangler dev` + Vite
  with the dedicated `hirepulse_e2e` database (dev DB untouched); Cloudinary
  simulated via route mocks; retries 0; stable across two consecutive runs.
- Each project (desktop, mobile) starts with `e2e/0-reset-db.spec.ts`, which
  re-seeds `hirepulse_e2e` to pristine fixtures — the second project no
  longer inherits the first project's mutations (approvals, applications,
  pipeline moves).
- Bugs the suite caught and fixed (real product defects, not test drift):
  - `PATCH /api/admin/companies/:id/suspend` and
    `PATCH /api/admin/users/:id` rejected every UI request with 400: the web
    hooks sent the extra `id` field to strictObject schemas. Hooks now send
    only the schema fields (id stays in the path).
  - Admin user role change always failed in production-shaped setups when
    the Clerk mirror failed; under DEV-ONLY mock auth (`MOCK_CLERK_AUTH=1` +
    placeholder key) the mirror is now skipped (roles resolve from MongoDB
    in that mode; the guard is unreachable in production).
  - Toast container is now a named `role="region"` ("Notifications") so
    announcements have a stable, unique accessible identity.

### Frontend performance (STEP 4)
- Route-level code splitting (React.lazy + Suspense): candidate, employer,
  admin areas, job form and pipeline are separate chunks; charts were already
  lazy. Entry chunk 434 kB → 449 kB (+4 kB gzip) while dnd-kit (~89 kB) and
  react-hook-form+zod (~90 kB) moved to on-demand chunks; rolldown's per-chunk
  duplication adds ~86 kB gzip to the whole-site total (documented trade-off).
- Bundle analyzer wired via `ANALYZE=1` (stats.html treemap).
- Self-hosted Inter (variable, latin, `font-display: optional` + preload):
  landing CLS 0.68 → 0.00.
- Lighthouse (mobile, production build via the measurement-only `--mode lh`):
  landing 100/100/100/100, /jobs 100×4, job detail 99/100/100/100.

### CI (STEP 5)
- `.github/workflows/ci.yml` (actionlint-validated): build-test job (typecheck,
  lint, API suite against a mongo:7 service container, web tests, build,
  check:prod-safety, check:docs, npm audit) + Playwright e2e job with artifact
  upload. `.github/dependabot.yml` for npm + actions. NOT executed on GitHub
  Actions from this sandbox — first real run may need adjustments.

### UX polish (STEP 6)
- Global ErrorBoundary with recovery actions; offline banner (role=status).
- Resume opening hardened for popup blockers (synchronous open → navigate).
- Per-page titles + meta descriptions, favicon, theme-color, web manifest,
  Open Graph/Twitter basics, robots.txt (admin/employer/candidate blocked).
- JobPosting JSON-LD on public job detail (client-side, accurate fields).
- Privacy Policy / Terms of Use / Contact pages as DRAFT templates linked in
  the shared footer.

### Docs (STEP 7)
- docs/ARCHITECTURE.md, docs/API.md (generated from the access matrix, CI
  freshness check), docs/RUNBOOK.md, docs/TESTING.md, docs/ACCESSIBILITY.md;
  README updated with Phase 6B sections.

## Phase 6A — Security, Privacy and Data Integrity

- Access matrix (44 routes × 6 identity probes) with runtime cross-check.
- NoSQL operator injection hardening + 413/415 body guard + XSS payload tests.
- Security headers/CSP; per-IP rate limiting (auth failures, writes).
- Webhook idempotency (svix id unique index + TTL ledger).
- Private resumes: Cloudinary authenticated assets, ~5-min signed links,
  popup-blocker-safe opening flow.
- user.deleted PII scrub; last-admin CAS/transaction protection; audit log.
- Structured logs with X-Request-Id and redaction tests.

## Phase 5 — Admin Panel

- Admin overview/moderation/companies/users/analytics/audit log pages and APIs;
  company verify/suspend; featured cap; bulk approve; moderation history.

## Phase 4 — Applications and Employer Pipeline

- Apply flow, application events, employer Kanban with stage moves
  (transactions), notes, metrics, Clerk metadata mirroring, stress harness.

## Phase 3 — Employers and Cloudinary

- Company profiles, job posting, Cloudinary uploads, resume handling,
  mock-auth for local browser testing.

## Phase 2 — Job Discovery

- Public job list with filters/search/pagination, job detail, company pages,
  seed scripts, initial index design.

## Phase 1 — Foundation

- Monorepo (apps/web, apps/api, packages/shared), Hono on Workers, MongoDB
  driver plumbing, Clerk auth + webhooks, design system, CI-less local dev.

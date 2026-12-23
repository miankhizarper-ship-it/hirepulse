# HirePulse Testing Guide

Every layer runs locally. The exact commands are in the root `package.json`
scripts table (see README) and in CI (`.github/workflows/ci.yml`).

## Layers

| Layer | Command | What it covers | Needs |
| --- | --- | --- | --- |
| API unit + integration | `npm test` | 152 tests: auth middleware, access matrix (44 routes × 6 identities), role guards, validation, injection hardening, rate limits, webhooks, private-resume links, integrity (CAS/transactions), observability/log redaction | MongoDB on :27017 (real mongod; the suite skips integration parts without it — CI provides a mongo:7 service container so it never skips silently) |
| Web unit | `npm run test:web` | 61 tests: lib functions (format, labels, admin-ui, apply form, job filters, API client), header rendering | none |
| Contrast (a11y) | `npm run test:contrast -w apps/web` | WCAG AA token pairs in BOTH themes; fails below 4.5:1 text / 3:1 UI | none |
| API docs freshness | `npm run check:docs` | docs/API.md matches the access matrix (47 routes) | none |
| Prod safety | `npm run check:prod-safety` | no dev-auth backdoors, no secrets in repo or bundles | none |
| Production build | `npm run build` | wrangler dry-run + Vite build (with type-check) | none |
| E2E | `npm run e2e` | Playwright: 4 roles + mobile viewport, 94 test instances (47 per project, 3 mobile-only skipped on desktop) | mongod on :27017; Playwright chromium |
| Accessibility (axe) | part of `npm run e2e` (`6-accessibility.spec.ts`) | zero serious/critical violations on every page × both themes × desktop+mobile | same as e2e |
| Bundle analysis | `ANALYZE=1 npm run build -w apps/web` | stats.html treemap | none |
| Lighthouse | see below | perf/a11y/BP/SEO on the production build | full Chromium |

## API suite details

- Clerk and (in most files) MongoDB are mocked (`apps/api/tests/mocks/`), so
  handler logic runs for real through Hono's `app.request()` without network.
  Integration suites (injection, integrity, applications, ...) pre-connect a
  real MongoClient with a 2-second timeout and skip cleanly when Mongo is
  absent — CI always has Mongo so "skipped" never hides failures.
- Webhook signatures are produced with the real svix signer.
- Each suite uses its own database name (`hirepulse_test_*`) and cleans up.

## E2E suite details

- **Isolation**: the Playwright config starts the API with `--var` overrides
  forcing `MONGO_DB_NAME:hirepulse_e2e` — the dev database is never touched —
  and the Vite dev server with `VITE_MOCK_CLERK=1` (the dev mock-auth path).
  `e2e/global-setup.ts` drops and reseeds `hirepulse_e2e` with deterministic
  fixtures (268 users, 19 jobs, 261 applications incl. a job with 260
  applicants in one stage).
- **Per-project pristine fixtures**: the desktop and mobile projects run the
  same flows against one API process, and the desktop project mutates state
  (approvals, applications, pipeline moves). Each project therefore starts
  with `e2e/0-reset-db.spec.ts` — alphabetically the first file in every
  project — which re-runs the seeder, so mobile never inherits desktop's
  leftovers (a dedicated "reset" setup project does not work here: Playwright
  executes the independent setup projects before the first browser project,
  which would re-seed too early).
- **Cloudinary is fully simulated**: uploads (`api.cloudinary.com`) and signed
  resume downloads (`res.cloudinary.com`) are fulfilled by Playwright route
  mocks in `e2e/helpers.ts`. Nothing in the suite contacts Cloudinary.
- **No arbitrary sleeps**: auto-waiting and explicit conditions only; retries
  are 0 by policy (flakiness is fixed, not papered over — the suite was run
  twice consecutively during Phase 6B with identical results).
- **Failure artifacts**: `trace: retain-on-failure` + screenshots. Debug a
  failure with:
  ```bash
  cd apps/web && npx playwright show-trace test-results/<test-dir>/trace.zip
  ```
  `error-context.md` files in the same directory contain the page snapshot and
  the exact error.
- **Projects**: `desktop` (1280×800) and `mobile` (Pixel 7). The accessibility
  spec runs both in light and dark themes.

## Lighthouse (production build served locally)

The sandbox has no real Clerk; the production build would render the
`SetupRequired` shell instead of the app. The measurement therefore uses a
**measurement-only build** (`--mode lh`) that swaps in the dev Clerk mock — it
is never deployed, and `check:prod-safety` still guards the official dist:

```bash
cd apps/web
npm run build                                   # official dist + prod-safety
VITE_CLERK_PUBLISHABLE_KEY=pk_test_e2e_placeholder \
VITE_MOCK_CLERK_USER=e2e_candidate \
npm run build -- --mode lh                      # measurement dist
npm run preview &                               # serves dist on :4173
CHROME_PATH=/path/to/chrome npx lighthouse http://localhost:4173/ \
  --only-categories=performance,accessibility,best-practices,seo \
  --chrome-flags="--headless=new --no-sandbox"
npm run build                                   # restore the official dist
```

Skews to be aware of: the Clerk SDK never performs real network work here, and
third-party font loading is self-hosted, so real-world numbers may differ.

## CI

`.github/workflows/ci.yml`: two jobs — `build-test` (typecheck, lint, API suite
with a mongo:7 service container, web tests, build, check:prod-safety,
check:docs, npm audit) and `e2e` (Playwright, artifacts on failure).
Dependabot config: `.github/dependabot.yml`.

**Suggested pre-commit hook** (optional, not forced): create
`.git/hooks/pre-commit`:

```sh
#!/bin/sh
npx eslint apps/api/src apps/web/src --max-warnings 0 && \
npx tsc --noEmit -w apps/web
```

or use husky + lint-staged if the team prefers managed hooks.

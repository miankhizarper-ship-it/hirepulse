# Environments and configuration (Phase 7A-1)

Three environments, one source of truth per value. Nothing secret ever lives
in a config file or in git.

| Environment | Worker name | Web | Database | Deploy command |
|---|---|---|---|---|
| **dev (default)** | `hirepulse-api-dev` (`wrangler dev` only, never deployed) | Vite dev server `:5173` | local `mongodb://localhost:27017`, db `hirepulse` | - |
| **staging** | `hirepulse-api-staging` (`wrangler deploy --env staging`) | Pages preview deploy, branch `staging` | Atlas, db `hirepulse_staging` | `npm run deploy:api:staging` / `npm run deploy:web:staging` |
| **production** | `hirepulse-api-production` (`wrangler deploy --env production`) | Pages deploy, branch `main` | Atlas, db `hirepulse` | `npm run deploy:api:production -- --yes-production` / `npm run deploy:web:production -- --yes-production` |

Key rules (per the Cloudflare Workers docs, checked 2026-12):

- Top-level `vars` in `wrangler.jsonc` are **NOT inherited** by `env.*`
  sections - every deployable environment repeats all plain vars.
- Most other keys (`main`, `compatibility_date`, `compatibility_flags`,
  `observability`) **are** inherited.
- Secrets are **environment-scoped**: `wrangler secret put NAME --env
  staging` sets the value for staging only. Run `npm run secrets:print` for
  the exact command list - it prints commands only and never accepts or
  stores secret values.
- Rate-limit binding `namespace_id`s are unique account-wide: dev `10xx`,
  staging `20xx`, production `30xx`, so counters never leak across
  environments.

## Where each value lives

| Variable | Lives in | Public/Secret | Staging guidance | Production guidance |
|---|---|---|---|---|
| `MONGODB_URI` | Worker secret (`wrangler secret put ... --env <env>`) | SECRET | Atlas staging cluster/connection string; use a dedicated **readWrite-only** DB user | Atlas production cluster; readWrite-only user; TLS; separate credentials from staging |
| `CLERK_SECRET_KEY` | Worker secret | SECRET | `sk_test_...` from the **staging** Clerk instance | `sk_live_...` from the **production** Clerk instance |
| `CLERK_WEBHOOK_SECRET` | Worker secret | SECRET | `whsec_...` of the staging Clerk webhook endpoint | `whsec_...` of the production webhook endpoint (separate endpoint per environment) |
| `CLOUDINARY_API_SECRET` | Worker secret | SECRET | staging Cloudinary account api_secret | production Cloudinary account api_secret |
| `SENTRY_DSN` (optional) | Worker secret | SECRET | optional | optional; only if error reporting is wired up later |
| `WEB_ORIGIN` | `wrangler.jsonc` `env.<name>.vars` | public | staging Pages origin, no trailing slash | production Pages origin, no trailing slash |
| `CLERK_AUTHORIZED_PARTIES` | `wrangler.jsonc` `env.<name>.vars` | public | staging web origin + staging worker origin, comma-separated | production web origin + production worker origin |
| `MONGO_DB_NAME` | `wrangler.jsonc` `env.<name>.vars` | public | `hirepulse_staging` (default in config) | `hirepulse` (default in config) |
| `CLOUDINARY_CLOUD_NAME` | `wrangler.jsonc` `env.<name>.vars` | public | staging cloud name | production cloud name (separate cloud or separate upload preset) |
| `CLOUDINARY_API_KEY` | `wrangler.jsonc` `env.<name>.vars` | public (paired with the secret; not usable alone) | staging API key | production API key |
| `CLOUDINARY_UPLOAD_PRESET` | `wrangler.jsonc` `env.<name>.vars` | public | signed preset name (`hirepulse_signed`) | signed preset name; must be configured **signed** mode in Cloudinary |
| `AUTO_APPROVE_VERIFIED` | `wrangler.jsonc` `env.<name>.vars` | public | `"true"` | `"true"` |
| `USE_TRANSACTIONS` | `wrangler.jsonc` `env.<name>.vars` | public | `"true"` (Atlas M0 is a replica set) | `"true"` |
| `MAX_FEATURED_JOBS` | `wrangler.jsonc` `env.<name>.vars` | public | `"12"` | `"12"` |
| `MONGO_POOL_SIZE` | `wrangler.jsonc` `env.<name>.vars` | public | `"2"` (default; max 10) | `"2"` (raise to 5-10 only if measurements demand it; Atlas connection limits per tier are small) |
| `MOCK_CLERK_AUTH` | **dev only** (`.dev.vars`, keep commented in `.dev.vars.example`) | dev backdoor | MUST NOT be set - `check:prod-safety` fails the build | MUST NOT be set - same check |
| `VITE_CLERK_PUBLISHABLE_KEY` | **Pages build env var** (inlined into the JS bundle) | public | `pk_test_...` of the staging Clerk instance | `pk_live_...` of the production Clerk instance |
| `VITE_API_URL` | **Pages build env var** | public | staging Worker URL, e.g. `https://hirepulse-api-staging.<subdomain>.workers.dev` | production Worker URL |
| `CLERK_FAPI_ORIGIN` | `apps/web/.env.staging` / `.env.production` (used ONLY to generate `dist/_headers`, never inlined) | public | Clerk Frontend API origin of the staging instance (Clerk dashboard) | production instance FAPI origin |
| `CSP_MODE` | `apps/web/.env.staging` / `.env.production` | public | `report` (default) → `Content-Security-Policy-Report-Only`; `enforce` → real CSP (see `docs/CSP-ENFORCEMENT.md`) | same |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions secret (Phase 7A-2 workflow) | SECRET | "Edit Cloudflare Workers" template token (Workers Scripts Write, Workers Routes Write, Workers KV Write, Workers Tail Read, R2 Write) | same token or a tighter one |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions secret | public-ish | account id | account id |

## Setup order

1. Edit `apps/api/wrangler.jsonc`: replace every `YOUR-*` / `*.example`
   placeholder in `env.staging` and `env.production` with real values.
2. Copy `apps/web/.env.staging.example` → `apps/web/.env.staging` and
   `apps/web/.env.production.example` → `apps/web/.env.production`; fill the
   real values (these files are gitignored - never commit them).
3. Create the secrets per environment:
   `npm run secrets:print` prints every
   `wrangler secret put <NAME> --env <staging|production>` command. Run them
   from the repo root (the script prints, it never stores or logs values).
4. Verify: `npm run check:prod-safety -- --strict-env staging` (then
   `production`) must pass before any deploy wrapper will continue.
5. Deploy: `npm run deploy:api:staging` etc. Production wrappers require
   `-- --yes-production` and a clean git tree.

## MongoDB Atlas notes

- Create **two databases** (`hirepulse_staging`, `hirepulse`) - `MONGO_DB_NAME`
  keeps them apart even on a shared cluster; a separate staging cluster is
  better if the plan allows it.
- Create a dedicated DB user per environment with **readWrite on its
  database only** (`readWrite@hirepulse_staging` / `readWrite@hirepulse`),
  not `readWriteAnyDatabase`.
- Workers have no fixed egress IPs: network access must allow the Atlas
  public endpoint (0.0.0.0/0 or Cloudflare IP ranges if available on your
  plan) - there is no VPC peering for Workers.
- The connection string you get from the Atlas dashboard (`mongodb+srv://`)
  is what should go into `MONGODB_URI`. The earlier Phase 1 spike validated
  plain `mongodb://` and SRV connectivity from the Node driver; the exact SRV
  behavior **inside Workers** is listed as unverified in the deployment
  report - the first real staging deploy must confirm `/api/health/db`.
- Atlas M0 (free tier) has no scheduled backups: plan a manual `mongodump`
  routine for production data (documented further in Phase 7A-2's runbook).

## Clerk notes

- Use two Clerk instances (staging `sk_test_`/`pk_test_`, production
  `sk_live_`/`pk_live_`). Configure the Clerk webhook endpoint **per
  environment** (staging Worker URL and production Worker URL) and paste each
  endpoint's `whsec_...` into that environment's `CLERK_WEBHOOK_SECRET`.
- `CLERK_AUTHORIZED_PARTIES` must list the exact origins that request tokens:
  the Pages web origin plus the Worker origin.
- UNVERIFIED (docs page failed to load while preparing Phase 7A): the
  production-instance requirements page of the Clerk docs (e.g. whether a
  production instance mandates a custom domain). Verify in the Clerk
  dashboard when creating the production instance; anything from that page is
  not relied on by this repo's config.

## Cloudinary notes

- Recommended: a separate cloud (or at minimum a separate **signed** upload
  preset and folder prefix) per environment.
- Only the cloud name, API key and preset name are plain vars; the API
  secret signs uploads server-side and must be a Worker secret.
- Resume assets are stored as `authenticated` delivery type and served via
  short-lived signed URLs (Phase 6A).

## Web build files

- `apps/web/.env.staging` / `.env.production` are **gitignored**; commit only
  the `.example` templates. Values: `VITE_API_URL`,
  `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_FAPI_ORIGIN`, `CSP_MODE`.
- `vite build --mode <staging|production>` loads the matching file and
  inlines `VITE_*` values into the bundle; the headers generator reads
  `CLERK_FAPI_ORIGIN` / `CSP_MODE` at build time to emit `dist/_headers`.
- `dist/deploy-env.json` records which environment the dist was built for;
  `check:prod-safety --strict-env <name>` refuses a mismatched dist.

## CSP enforcement

Default builds ship `Content-Security-Policy-Report-Only`. The checklist for
switching to enforcing CSP lives in `docs/CSP-ENFORCEMENT.md`.

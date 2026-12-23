# Deployment guide (Phase 7A-2 STEP 5)

Ordered, copy-pasteable steps. **Do STAGING first, end to end, before touching
production.** Companion docs: [ENVIRONMENTS.md](./ENVIRONMENTS.md) (variable
matrix), [ATLAS-SETUP.md](./ATLAS-SETUP.md) (Atlas users, network, backups),
[CSP-ENFORCEMENT.md](./CSP-ENFORCEMENT.md) (CSP checklist),
[ROLLBACK.md](./ROLLBACK.md) (recovery), [GIT-HISTORY-CLEANUP.md](./GIT-HISTORY-CLEANUP.md)
(required before pushing to GitHub), [LAUNCH-CHECKLIST.md](./LAUNCH-CHECKLIST.md).

Placeholders you must replace are written `YOUR-*` or `<...>`.

---

## Stage 0 - Prerequisites

- [ ] Repo pushed to GitHub (after running the history cleanup:
      `docs/GIT-HISTORY-CLEANUP.md` — untracked junk removal is already
      committed; the 460 MB of MongoDB binaries in history must be purged
      before the first push or the push will be enormous).
- [ ] A machine with Node 22 (`cat .nvmrc`), npm, and `wrangler` (npx).

## Stage 1 - MongoDB Atlas (per environment)

Follow [ATLAS-SETUP.md](./ATLAS-SETUP.md). Summary:

```bash
# 1. Create cluster(s) and TWO databases: hirepulse_staging, hirepulse
# 2. Create DB users with readWrite scoped to each database (ATLAS-SETUP.md §1)
# 3. Network Access: add 0.0.0.0/0 (Workers have no fixed egress IPs)
# 4. Copy the connection string (SRV first; non-SRV fallback in ATLAS-SETUP.md §4)
export MONGODB_URI_STAGING='mongodb+srv://hirepulse-staging:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority'
```

- Do NOT put the database name in the URI (the `db:init` guard compares any
  embedded name against the wrangler config and refuses mismatches).
- Enable alerts: connections, CPU, storage, failed auth (ATLAS-SETUP.md §6).

## Stage 2 - Cloudinary (per environment)

1. Create/reuse a Cloudinary account (separate cloud per environment is best).
2. Settings → Upload → **Add upload preset**: name `hirepulse_signed`, mode
   **Signed** (NOT unsigned - resumes must never be publicly writable).
3. Account Settings → Security → **Restricted media types**: keep `authenticated`
   delivery for resumes (the API stores resume assets as `authenticated` and
   serves short-lived signed URLs - Phase 6A).
4. Copy per environment: cloud name, API key (plain vars into
   `apps/api/wrangler.jsonc`), API secret (Worker secret, Stage 5).
5. Verify the account limits (free tier bandwidth/storage caps) in Settings.

## Stage 3 - Clerk (per environment)

1. **Staging now**: create/use a Clerk **Development** instance.
   Copy: Publishable key `pk_test_...` (web build var), Secret key
   `sk_test_...` (Worker secret), Frontend API origin
   `https://<instance>.clerk.accounts.dev` (used for the CSP build var).
2. Webhook: Clerk Dashboard → Webhooks → Add endpoint:
   - URL: the STAGING Worker URL + `/api/webhooks/clerk`
   - Events: `user.created`, `user.updated`, `user.deleted` (exact names)
   - Copy the endpoint's signing secret `whsec_...` (Worker secret).
3. **Production instance (at launch time, see Production stage):** create a
   separate Clerk **Production** instance.
   - **UNVERIFIED:** the Clerk docs page describing production-instance
     requirements (custom domain, additional configuration) could not be
     loaded while preparing Phase 7A. Verify requirements in the Clerk
     dashboard when you create the production instance; nothing in this
     repo's config depends on that page.
4. OAuth/Google/social providers and email settings: configure per instance
   (dev instances have relaxed settings; production instances enforce their
   own - verify in the dashboard; unverified which settings are mandatory).

## Stage 4 - Cloudflare account, token, wrangler login

```bash
npx wrangler login                      # interactive, opens a browser
npx wrangler whoami
```

For CI deploys (GitHub Actions) create a token with the **"Edit Cloudflare
Workers"** template (Workers Scripts Write, Workers Routes Write, Workers KV
Write, Workers Tail Read, R2 Write) **plus "Cloudflare Pages Edit"** — Pages
deploys from CI need it (verify the exact current permission list in the
Cloudflare docs when creating the token; the template contents are known but
the Pages add-on must be checked at token-creation time).

## Stage 5 - Fill per-environment config

```bash
# 1. Worker plain vars: edit apps/api/wrangler.jsonc and replace every
#    YOUR-* placeholder in env.staging (and later env.production):
#      WEB_ORIGIN, CLERK_AUTHORIZED_PARTIES
#      (web origin + worker origin, comma separated),
#      CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY
#    MONGO_DB_NAME is already correct per environment.
# 2. Web build vars:
cp apps/web/.env.staging.example apps/web/.env.staging
#    Fill: VITE_API_URL (staging worker URL), VITE_CLERK_PUBLISHABLE_KEY,
#          CLERK_FAPI_ORIGIN (staging Clerk Frontend API origin), CSP_MODE=report
#    (the real .env.staging is gitignored - never commit it)
# 3. Secrets per environment - print the commands, run them, paste values:
npm run secrets:print
#    → prints `wrangler secret put <NAME> --env staging` lines. Run each and
#      paste the value when prompted. NEVER pass secrets as CLI arguments.
#      Names: MONGODB_URI, CLERK_SECRET_KEY, CLERK_WEBHOOK_SECRET,
#             CLOUDINARY_API_SECRET, (optional) SENTRY_DSN
# 4. Gate check:
npm run check:prod-safety -- --strict-env staging
```

## Stage 6 - Create the Pages project

```bash
npx wrangler pages project create hirepulse-web --production-branch main
# Deploy scripts use PAGES_PROJECT_NAME=hirepulse-web by default
# (override with the env var if you named it differently).
```

## Stage 7 - First API deploy (staging)

```bash
npm run deploy:api:staging
# Gate chain: typecheck → lint → API tests → web tests → wrangler dry-run →
# check:prod-safety --strict-env staging --scope api → wrangler deploy.
```

Verify: `curl https://hirepulse-api-staging.<subdomain>.workers.dev/api/health`
→ `{"ok":true,...}`; `/api/health/db` → `{"ok":true,"latencyMs":...}`.
**The `/api/health/db` call also CONFIRMS the SRV-vs-plain connection string
question inside Workers (see ATLAS-SETUP.md §4).**

## Stage 8 - Initialize the staging database (dry-run FIRST, then apply)

```bash
export MONGODB_URI="$MONGODB_URI_STAGING"
npm run db:init -- --env staging          # DRY-RUN: prints the plan, writes nothing
npm run db:init -- --env staging --apply  # creates indexes + idempotent migrations
unset MONGODB_URI
```

The tool NEVER seeds data. Local fixtures must never touch staging/production
(seed scripts refuse non-localhost URIs by design).

## Stage 9 - Web deploy (staging)

```bash
npm run deploy:web:staging
# build:staging (vite --mode staging + _headers generation) → strict
# prod-safety → wrangler pages deploy apps/web/dist --branch staging
```

Verify: the Pages URL loads; a deep link like `/jobs/whatever` returns the app
shell; `/robots.txt` reachable.

## Stage 10 - Register the Clerk webhook (staging)

Clerk Dashboard → the webhook endpoint URL must be the LIVE staging Worker
URL from Stage 7. Send a test event ("Send test" in Clerk) and confirm the
Worker log (`npx wrangler tail --env staging`) shows a 200.

## Stage 11 - Create the first admin (staging)

Preferred (Clerk publicMetadata):

1. Sign up in the staging UI, onboard as candidate.
2. Clerk Dashboard → Users → your user → Metadata → **public metadata**:
   `{ "role": "admin" }`.
3. The `user.updated` webhook mirrors the role into MongoDB; sign out/in.

Fallback (make-admin script):

```bash
cd apps/api
MONGODB_URI="mongodb+srv://... " npx tsx scripts/make-admin.ts <clerkId> --yes
```

(RUNBOOK.md §Creating the first admin has details.)

## Stage 12 - Smoke test + browser walkthrough (staging)

```bash
npm run smoke -- --api <staging-worker-url> --web <staging-pages-url> --expect-csp report
```

Browser walkthrough of all four roles: visitor (browse jobs), candidate
(sign up, apply, profile), employer (company, post job, pipeline, resume),
admin (moderation, companies, users, analytics). Watch
`npx wrangler tail --env staging` for `exceeded CPU` warnings and Mongo
errors during the whole walkthrough.

## Stage 13 - Enable enforcing CSP (staging)

Follow [CSP-ENFORCEMENT.md](./CSP-ENFORCEMENT.md): exercise sign-in/uploads
with the console open, confirm zero violations, set `CSP_MODE=enforce` in
`apps/web/.env.staging`, rebuild + redeploy, re-run the smoke test with
`--expect-csp enforce`.

---

# PRODUCTION

Repeat the same stages against production config, with these differences:

1. **Separate Clerk production instance** (Stage 3): new `sk_live_`/`pk_live_`
   keys, new webhook endpoint URL pointing at the production Worker with its
   own `whsec_`. Production-instance requirements: UNVERIFIED (see Stage 3).
2. **New Atlas database** `hirepulse` with its own user/password (a separate
   cluster is better if the plan allows) and its own alerts.
3. **New secrets**: `wrangler secret put <NAME> --env production` for every
   secret (values are production values, never the staging ones).
4. Fill `env.production` in `wrangler.jsonc` + `apps/web/.env.production`.
5. Every production gate requires `--yes-production`:
   ```bash
   npm run deploy:api:production -- --yes-production
   npm run db:init -- --env production --apply --yes-production   # dry-run first
   npm run deploy:web:production -- --yes-production
   ```
   `db:init` additionally asks you to TYPE the database name (or pass
   `--confirm-db hirepulse` in scripts).
6. **Custom domains and DNS**: add the domain to the Cloudflare account →
   Workers → your worker → Settings → Domains & Routes (or uncomment the
   `routes` blocks in `wrangler.jsonc`); Pages project → Custom domains →
   add the web domain and follow the CNAME instructions. TLS certificates
   are issued automatically by Cloudflare. Do this BEFORE pointing users at
   the site, and update `WEB_ORIGIN` / `CLERK_AUTHORIZED_PARTIES` /
   `VITE_API_URL` / Clerk's allowed origins to the custom domains, then
   redeploy both sides.
7. **GitHub Actions CI/CD** (optional but recommended after manual staging):
   create repo secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, repo
   variables `STAGING_API_URL`, `STAGING_WEB_URL`, `PRODUCTION_API_URL`,
   `PRODUCTION_WEB_URL`, and two GitHub **Environments** — "staging" (no
   rules) and "production" (**required reviewers** so every production deploy
   waits for human approval). `.github/workflows/deploy.yml` then runs the
   same gated scripts + smoke test. Production can also deploy from `v*` tags.
   ⚠️ The workflow has NOT been executed on GitHub Actions from this sandbox;
   expect small adjustments on the first run.
8. **Backups before first real traffic**: configure the manual mongodump
   routine (ATLAS-SETUP.md §5) and test one restore.

# Rollback and recovery (Phase 7A-2 STEP 5)

Companion docs: [DEPLOYMENT.md](./DEPLOYMENT.md), [ATLAS-SETUP.md](./ATLAS-SETUP.md),
[RUNBOOK.md](./RUNBOOK.md), [ENVIRONMENTS.md](./ENVIRONMENTS.md).

## 1. Worker (API) rollback

The API Worker keeps a version history; rollback re-activates a previous
version **without redeploying**:

```bash
npx wrangler rollback --env staging       # interactively pick a recent version
npx wrangler rollback --env production
npx wrangler versions list --env production   # inspect history first
npx wrangler rollback --env production <version-id>
```

Limits (from the Cloudflare docs, checked 2026-12):

- Up to **100 recent versions** are rollback targets.
- **Rollback FAILS if bindings changed or were deleted between the two
  versions** — e.g. you cannot roll back across a change that added/removed a
  rate-limit binding or a different var set. If that happens, roll FORWARD:
  fix the bad commit and deploy the previous commit's code with the CURRENT
  bindings (`git revert` + `wrangler deploy --env <name>`).
- Worker rollback does NOT touch the database. If the bad deploy also ran
  migrations, see §3.

Rollback target selection: find the last known-good deploy timestamp in
`git log --oneline` and match it against the versions list.

## 2. Pages (web) rollback

**Pages rollback is dashboard-only** (no CLI command):

1. Cloudflare Dashboard → Workers & Pages → `hirepulse-web` → Deployments.
2. Find the last known-good deployment (up to **100 recent deployments /
   30 days** are listed).
3. "⋯" menu → **"Roll back to this deployment"** → confirm.

Limits (from the Cloudflare docs, checked 2026-12):

- Only **recent deployments (100 / 30 days)** are valid targets.
- **Preview deployments are NOT valid rollback targets** for production —
  only deployments on the production branch count.
- The rollback swaps the served deployment instantly; no rebuild happens.

## 3. Bad migration / data damage handling

Migrations shipped by `db:init` are **idempotent backfills that only set
missing fields to defaults** — they never delete or transform existing data.
If a future migration turns out to be wrong:

1. **Stop writes**: put the API in a safe state (see §5) or deploy a reverted
   Worker first.
2. **Assess**: `npm run db:init -- --env <name>` (dry-run) shows document
   counts, never mutates.
3. **Restore from the most recent dump** (ATLAS-SETUP.md §5):

   ```bash
   # 1. Restore the dump into a SCRATCH database first (never over live data):
   mongorestore --uri "$MONGODB_URI" \
     --nsFrom 'hirepulse.*' --nsTo 'hirepulse_restore.*' \
     --gzip --archive=~/hirepulse-dumps/hirepulse-YYYY-MM-DD.archive.gz
   # 2. Compare counts with the live database (write a small check script or
   #    use mongosh) and copy back ONLY the damaged collection(s):
   mongorestore --uri "$MONGODB_URI" --drop \
     --nsFrom 'hirepulse_restore.damaged_collection' \
     --nsTo 'hirepulse.damaged_collection' \
     --gzip --archive=~/hirepulse-dumps/hirepulse-YYYY-MM-DD.archive.gz
   ```

   The `--drop` variant replaces the single collection with the dump's copy;
   documents created AFTER the dump are lost for that collection — take a
   fresh dump of the damaged collection BEFORE restoring so the gap can be
   assessed/re-imported.

4. If the damage is a bad index (not documents): re-run
   `npm run db:init -- --env <name>` after fixing `INDEX_SPECS` — the planner
   reports which definitions differ and apply recreates them idempotently.

## 4. Rotating each secret

All secrets are environment-scoped (`wrangler secret put NAME --env <env>`).
Rotation procedure for each:

| Secret | Where it lives | Rotation steps |
|---|---|---|
| `MONGODB_URI` (Atlas password) | Worker secret per env | Atlas → Database Access → Edit user → Edit password (generate) → `wrangler secret put MONGODB_URI --env <env>` with the new URI. Rollout is instant on next request; no downtime (per-request clients). Update the dump script's env file too. |
| `CLERK_SECRET_KEY` | Worker secret per env | Clerk Dashboard → API Keys → rotate the secret key (Clerk issues the new one; the old stays valid briefly — verify the exact behavior in the Clerk dashboard) → `wrangler secret put CLERK_SECRET_KEY --env <env>`. |
| `CLOUDINARY_API_SECRET` | Worker secret per env | Cloudinary Settings → Access Keys → Generate new API key pair (or regenerate secret) → update `CLOUDINARY_API_KEY` var + secret pair in wrangler.jsonc + `wrangler secret put CLOUDINARY_API_SECRET --env <env>`. Old signed URLs keep validating until their short expiry (≤5 min by design). |
| `CLERK_WEBHOOK_SECRET` | Worker secret per env | Clerk Dashboard → Webhooks → endpoint → rotate signing secret → `wrangler secret put CLERK_WEBHOOK_SECRET --env <env>`. Deliveries signed with the old secret during the transition get 401 and Clerk retries (idempotent handler). |
| Cloudflare API token (CI) | GitHub secret | Cloudflare → My Profile → API Tokens → Roll (or create a new one, update the GitHub secret, then revoke the old). |

After ANY rotation: re-run the smoke test
(`npm run smoke -- --api ... --web ...`) — it exercises auth, webhook
signature rejection and health/db with the live secrets.

## 5. Emergency: take the site offline quickly

The simplest option that needs NO code changes and no redeploys:

**Worker-level: block traffic at the Cloudflare edge with a WAF rule**

1. Cloudflare Dashboard → the zone serving the API/web domains → Security →
   WAF → Custom rules.
2. Create a rule: when `http.host` matches the web/api hosts → **Block**.
3. Save. The block is live globally within seconds; workers.dev / pages.dev
   origins are unaffected unless you add rules for them.

If you do not have a zone (only *.workers.dev / *.pages.dev):

- **Pause the Worker**: `wrangler deployments` does not expose pause via CLI;
  use the Dashboard → Workers → hirepulse-api-production → the deployment is
  paused by disabling the route/trigger, OR delete the workers.dev route in
  Settings → Domains & Routes (takes the API offline).
- **Pause Pages**: Dashboard → the Pages project → Settings → General →
  there is no single "pause" switch, so use the WAF rule above against the
  pages.dev host (available: add a zone-less firewall rule is NOT possible
  for pages.dev — the honest fallback is rolling the Worker back to a
  version that returns 503, see below).

**In-repo emergency option (needs a deploy, ~1 min):** an intentional
maintenance version — set the Worker env var `MAINTENANCE_MODE="true"` via
`wrangler deploy --env <env> --var MAINTENANCE_MODE:true`? Not implemented
(no product changes in this phase). The verified quick options remain:
WAF Block rule (zoned domains) and Worker rollback to the last good version.

Time-to-offline targets: WAF rule ≈ 30 s; Worker rollback ≈ 30 s; Pages
rollback ≈ 1 min (dashboard-only, no CLI).

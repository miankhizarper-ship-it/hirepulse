# Launch checklist (Phase 7A-2 STEP 5)

Run top-to-bottom before pointing real users at production. Items marked
**[7A-2 tool]** are automated by this repo (`npm run ...`); the rest are
manual console steps.

## A. Data hygiene

- [ ] **No seed data in production** — the seeders refuse non-localhost URIs
      [7A-2 tool] and `db:init` never seeds [7A-2 tool]; verify manually:
      `mongosh "$PROD_URI/hirepulse" --eval 'db.companies.countDocuments({})'`
      must be 0 before onboarding, or contain only real data.
- [ ] Only the intended indexes exist:
      `npm run db:init -- --env production` (dry-run) reports
      `would CREATE: 0`, `would DROP: 0` [7A-2 tool].
- [ ] `npm run scan:secrets` clean [7A-2 tool] — no credential patterns in
      git history (the two flagged test fixtures are fake by design).

## B. Legal and content

- [ ] Privacy Policy / Terms of Use / Contact pages (Phase 6B DRAFT
      templates) **reviewed by a legal professional** and finalized — they
      are unreviewed templates right now.
- [ ] Job moderation policy agreed (RUNBOOK.md §Moderation).

## C. Access control

- [ ] Admins created (Clerk publicMetadata `{"role":"admin"}`; fallback
      `make-admin.ts`), verified by loading `/admin`.
- [ ] MOCK vars absent in production: `npm run check:prod-safety --
      --strict-env production` passes [7A-2 tool] (it fails on MOCK vars,
      localhost values, placeholders and unconfigured envs).
- [ ] Smoke test confirms the mock-auth bypass is absent:
      `npm run smoke -- --api <prod-url> --web <prod-url>` →
      `api:mock-auth-absent PASS` [7A-2 tool].

## D. Security headers

- [ ] CSP enforcing in production: walk docs/CSP-ENFORCEMENT.md first with
      `CSP_MODE=report`, then flip to `enforce`, rebuild + redeploy.
- [ ] Smoke test shows `web:headers` PASS with `CSP mode=enforce` and API
      `api:headers` PASS (nosniff / no-referrer / HSTS on https) [7A-2 tool].
- [ ] `api:protected-no-store` verified with a real authenticated session
      (the 401-path check only warns; confirm Cache-Control: no-store on a
      real logged-in response once).

## E. Backups and restore

- [ ] Backups configured: mongodump cron running against production
      (ATLAS-SETUP.md §5) — or Continuous Cloud Backups enabled on a paid tier.
- [ ] **A restore was actually TESTED** into a scratch database and counts
      matched (ATLAS-SETUP.md §5 commands). A backup that was never restored
      is a hope, not a backup.

## F. Monitoring and alerts

- [ ] Atlas alerts enabled: connections, CPU, storage, failed auth
      (ATLAS-SETUP.md §6).
- [ ] Error reporting configured (`SENTRY_DSN` secret or `ERROR_WEBHOOK_URL`
      — optional; if unset, the error path logs server-side only).
- [ ] Uptime monitor on `GET /api/health` (external: BetterStack/UptimeRobot/
      GitHub Actions cron) — alert when non-200 for 5 minutes.
- [ ] `wrangler tail --env production` watched during the launch window for
      `exceeded CPU` warnings and Mongo errors.

## G. Capacity and limits

- [ ] **Workers CPU limit check**: load a representative page + API calls and
      watch `wrangler tail` for `exceeded CPU` warnings. Workers free plan
      allows ~10 ms CPU per request (config-dependent); the MongoDB driver's
      TLS + JSON work has fit comfortably in dev/staging walkthroughs, but
      if warnings appear under real load, the Workers **Paid plan (Standard,
      30 s CPU)** is the decision to make BEFORE launch.
- [ ] **Atlas connection count check**: the app opens a per-request client
      pool (`MONGO_POOL_SIZE`, default 2, max 10). Under a load test or the
      launch burst, confirm the Atlas monitor stays far below the tier's
      connection cap (M0: 100) — raise the tier or tune `MONGO_POOL_SIZE`
      if the headroom is thin.
- [ ] **Rate limiting verified live**: the smoke test's burst check reported
      429s locally [7A-2 tool]; repeat it against the deployed production
      URL (`api:rate-limit` PASS or WARN with reason).

## H. Networking

- [ ] DNS/TLS: custom domains live (Workers route + Pages custom domain),
      certificates active, `curl -I https://<prod-domain>` shows
      `strict-transport-security`.
- [ ] CORS: smoke test `api:cors-allowed` = the production web origin,
      `api:cors-denied` PASS [7A-2 tool].

## I. Clerk configuration (production instance)

- [ ] Production Clerk instance created; **production-instance requirements
      verified in the Clerk dashboard** (custom domain etc. — UNVERIFIED in
      this repo's docs; check at setup time).
- [ ] Email settings (from address, templates) and OAuth providers configured
      for the production instance.
- [ ] Webhook endpoint = production Worker URL, events
      `user.created`/`user.updated`/`user.deleted`, `whsec_` pasted into the
      production secret; test event shows 200 in Clerk + `wrangler tail`.
- [ ] `CLERK_AUTHORIZED_PARTIES` lists exactly the production web + worker
      origins.

## J. Cloudinary

- [ ] Signed upload preset configured (authenticated delivery for resumes).
- [ ] Limits known (bandwidth/storage tier caps); authenticated delivery
      verified: a resume URL from the employer pipeline works signed and
      expires (~5 min), and the plain asset URL is NOT publicly fetchable.

## K. Repo hygiene

- [ ] `docs/GIT-HISTORY-CLEANUP.md` executed BEFORE the GitHub push (history
      purge + re-clone warning) — otherwise the first push uploads ~460 MB of
      MongoDB binaries.
- [ ] `npm run scan:secrets` clean (see A).
- [ ] CI green on GitHub (the workflow has not run before the first push;
      expect small adjustments — see docs/TESTING.md).

---

## Day-1 monitoring list

- [ ] Morning: smoke test against production [7A-2 tool]; Atlas dashboard
      connections/CPU graphs normal; `wrangler tail` clean for 15 min.
- [ ] Midday: re-run smoke; check uptime monitor had no incidents; review
      admin audit log for unexpected activity.
- [ ] Evening: same as midday + review any 5xx in Worker logs
      (observability → Workers Logs in the dashboard).
- [ ] Check the first real signups processed the webhook correctly
      (`db.users.countDocuments({})` grows; no stuck roles).

## Week-1 monitoring list

- [ ] Daily: uptime monitor report, smoke test, Atlas alerts review.
- [ ] Daily: `wrangler tail` sample for `exceeded CPU` / Mongo timeouts —
      the two known risks (Workers CPU limits, Atlas connection caps) must
      be confirmed absent under real traffic, not assumed.
- [ ] Weekly: mongodump succeeded every scheduled day (check dump files),
      restore test once with the newest dump.
- [ ] Weekly: audit log review; webhook ledger TTL cleanup working
      (`webhook_events` does not grow unbounded).
- [ ] Weekly: review the CSP console reports (if report mode is still on
      anywhere) and Clerk dashboard error rates.
- [ ] Decide on paid tiers based on week-1 data: Workers CPU, Atlas
      connections/storage, Cloudinary bandwidth.

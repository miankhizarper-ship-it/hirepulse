# HirePulse — Phase 1: Foundation

Niche job board, applicant tracker and employer hub. This repo contains **Phase 1 only**:
monorepo skeleton, MongoDB connection spike, API auth/role foundation, the Clerk user-sync
webhook, and the web design system with auth + onboarding flows.

> Phase 3 adds the **applications flow, Cloudinary signed uploads, candidate profile and My
> Applications**. Still out of scope: employer job management, the applicant pipeline, stage
> changes, withdrawing applications, emails, admin tools, analytics, deployment.

## Stack

| Layer     | Technology |
|-----------|------------|
| Web       | React (Vite) + TypeScript + Tailwind CSS v4 + React Router v8 + TanStack Query v5 |
| API       | Cloudflare Workers + Hono 5 (TypeScript), wrangler |
| Database  | MongoDB Atlas via the official native `mongodb` driver (**no Mongoose**) |
| Auth      | Clerk (`@clerk/clerk-react` client, `@clerk/backend` token verification in the Worker) |
| Webhooks  | svix signature verification |
| Validation| zod v4, shared schemas in `packages/shared` |
| Testing   | Vitest (API) |

**Package manager: npm workspaces** (chosen over pnpm — available in this environment, zero extra setup).

## Repo layout

```
hirepulse/
├── apps/
│   ├── api/                 # Hono Worker
│   │   ├── src/
│   │   │   ├── index.ts             # app assembly + Worker entrypoint
│   │   │   ├── env.ts               # typed Env bindings
│   │   │   ├── mongo.ts             # cached MongoClient + typed collections
│   │   │   ├── lib/                 # errors, clerk, validation helpers
│   │   │   ├── middleware/          # auth, rate limit, CORS/headers/errors
│   │   │   └── routes/              # health, me, webhook, role pings (temp)
│   │   ├── scripts/init-indexes.ts  # one-shot collection index creation
│   │   ├── tests/                   # Vitest suite + in-memory mocks
│   │   ├── wrangler.jsonc
│   │   └── .dev.vars.example
│   └── web/                 # React SPA
│       └── src/
│           ├── components/  # ui/ (Button, Input, Card, Badge, Toast, …), layout/, ProtectedRoute
│           ├── hooks/       # useMe (TanStack Query), useOnboard, useUpdateProfile
│           ├── lib/         # api client (attaches Clerk token), theme provider
│           ├── pages/       # Landing, Auth, Onboarding, role dashboards, 404
│           └── styles/      # Tailwind v4 design tokens (light + dark)
└── packages/
    └── shared/              # zod schemas, enums, types (Role, JobType, WorkMode, ApplicationStage…)
```

## Design system

Indigo + Mint, Linear/Wellfound-style. Tokens live in `apps/web/src/styles/globals.css`
as CSS variables mapped into Tailwind v4 via `@theme inline`:

| Token | Light | Dark |
|---|---|---|
| background | `#FAFAF9` | `#0B0D12` |
| surface | `#FFFFFF` | `#12151C` |
| border | `#E7E5E4` | `#222733` |
| text | `#0F172A` | `#E6E8EE` |
| muted | `#64748B` | `#8A93A6` |
| primary | `#4F46E5` (hover `#4338CA`) | `#6366F1` (hover `#818CF8`) |
| accent | `#10B981` | `#34D399` |
| warning | `#F59E0B` | `#FBBF24` |
| danger | `#E11D48` | `#FB7185` |

Stage colors: submitted=slate, shortlisted=indigo, interview=amber, hired=emerald,
rejected=rose. Work-mode tags: remote=emerald, hybrid=sky, onsite=slate.
Font: Inter. Radius: 12px cards / 8px inputs+buttons. Dark mode: `.dark` class on `<html>`,
toggled in the navbar, persisted in `localStorage`, system preference on first load
(pre-paint inline script prevents flashing).

## Environment variables and secrets

### Web (`apps/web/.env.local`, copy from `.env.example`) — only public values
| Variable | Purpose |
|---|---|
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk publishable key (`pk_test_…`) — public by design |
| `VITE_API_URL` | API base URL (default `http://localhost:8787`) |

### API — plain vars in `wrangler.jsonc` (`vars`)
| Variable | Purpose |
|---|---|
| `WEB_ORIGIN` | Exact origin allowed by CORS (e.g. `http://localhost:5173`, prod: `https://app.yourdomain.com`) |
| `CLERK_AUTHORIZED_PARTIES` | Comma-separated `azp` allowlist for token verification |

### API — Worker secrets (set with `wrangler secret put <NAME>`; locally in `apps/api/.dev.vars`)
| Secret | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB Atlas connection string (`mongodb+srv://…`) |
| `CLERK_SECRET_KEY` | Clerk Backend API key (`sk_test_…`) |
| `CLERK_WEBHOOK_SECRET` | Svix signing secret for the Clerk webhook (`whsec_…`) |

**Never commit `.dev.vars` or `.env.local`** (both are gitignored). No real secrets are in this repo.

## Local development

```bash
# 1. Install
npm install

# 2. Configure
cp apps/web/.env.example apps/web/.env.local          # fill in your Clerk publishable key
cp apps/api/.dev.vars.example apps/api/.dev.vars      # fill in real secrets (or local Mongo)

# 3. Create the MongoDB indexes (once per database)
npm run mongo:init-indexes
#    Local dev uses the hirepulse_dev database by default; set MONGO_DB_NAME
#    in apps/api/.dev.vars to change it. Seed scripts are DEV-ONLY: they
#    refuse non-localhost URIs and databases whose name lacks dev/test/e2e/scale.

# 4. Run the API (terminal A)
npm run dev:api          # wrangler dev on http://localhost:8787

# 5. Run the web app (terminal B)
npm run dev:web          # vite on http://localhost:5173
```

Checks:

```bash
npm run typecheck        # tsc for shared + api + web
npm run lint             # eslint for api + web
npm test                 # API Vitest suite (21 tests)
npm run build            # api wrangler dry-run build + web vite production build
```

### MongoDB connection spike (the Phase 1 risk)

`GET /api/health/db` connects with the **native `mongodb` driver inside workerd**
(`nodejs_compat` flag, `compatibility_date: 2026-12-11`) and returns `{ ok: true, latencyMs }`.

Result in this repo: **works — 10/10 successful pings via `wrangler dev` against a real
MongoDB 8.0.4 server (mongod 8.0.4 on localhost; the same path applies to Atlas since it is
the same driver + wire protocol).** Notes baked into the code:

- The `MongoClient` is cached at module level per isolate (never per request).
- workerd kills idle TCP sockets between requests, so the driver runs with
  `retryReads`, `retryWrites`, `maxIdleTimeMS: 10s`, and DB operations get **one automatic
  reconnect on `MongoNetworkError`** (`withDb()` helper). After this fix, pings are stable.
- If you prefer zero cold-start cost, the Cloudflare-documented upgrade path is wrapping the
  client in a Durable Object; not needed at this scale yet.

Atlas checklist (Phase 1): allow your IP in **Network Access** (or `0.0.0.0/0` for dev),
create a database user, and use the `mongodb+srv://` string as `MONGODB_URI`.

## API surface (Phase 1)

| Method & path | Auth | Description |
|---|---|---|
| `GET /api/health` | public | liveness |
| `GET /api/health/db` | public | MongoDB ping (`{ ok, latencyMs }`, no secrets) |
| `GET /api/me` | Clerk token | profile incl. `role` (null before onboarding) |
| `PATCH /api/me` | Clerk token + rate limit | updates only `fullName, headline, skills, experienceSummary, portfolioUrl` — role/clerkId/email/isActive are structurally unreachable (strict zod schema) |
| `POST /api/me/onboard` | Clerk token + rate limit | one-time `role: candidate|employer`; mirrors role to Clerk `publicMetadata.role`; 409 if role already set |
| `POST /api/webhooks/clerk` | svix signature | `user.created/updated/deleted`; idempotent upserts; `publicMetadata.role === "admin"` → Mongo `role: admin`; `unsafeMetadata` never trusted |
| `GET /api/jobs` | public (IP rate limit 60/min) | discovery: `q` ($text), `jobType`, `workMode` (any-of), `category`, `techStack`, `sort=featured\|newest`, `page`, `limit≤50` → `{ items, page, limit, total, totalPages }`. **Only `moderationStatus="approved" AND status="open"`** |
| `GET /api/jobs/filters` | public | category/techStack/jobType/workMode counts over public jobs; `Cache-Control: public, max-age=60` |
| `GET /api/jobs/:idOrSlug` | public | approved jobs in any status (paused/closed visible with `status`; pending/flagged → 404); invalid ids → 404 |
| `GET /api/companies/:slug` | public | company profile + its public open jobs (page ≤ 20) |
| `PATCH /api/me` | Clerk token | also accepts `resumeUrl` (any safe https URL) and `avatarUrl` (must be a Cloudinary URL in the user's own avatar folder, or empty) |
| `POST /api/jobs/:id/apply` | candidate, 10 req/h/user | cover note 20-2000, portfolio/resume safe-https; job must be approved + open (else 404 / 409 `JOB_NOT_ACCEPTING`); duplicates impossible via the unique index (409 `DUPLICATE_APPLICATION`); creates the first `application_events` row |
| `GET /api/jobs/:id/my-application` | candidate | `{ applied, applicationId?, stage?, appliedAt? }` |
| `GET /api/applications/mine` | candidate | paginated (`limit ≤ 50`), optional `stage` filter, newest first, includes `stageCounts` |
| `GET /api/applications/:id` | candidate, **owner only** (candidateId is in the query) | detail + stage history events (ascending); anyone else gets 404 |
| `POST /api/uploads/sign` | any user with a role, 30 req/min | `{ purpose: "resume" \| "avatar" }` (`company_logo` reserved → 400). Returns signed direct-upload params; folder is always server-scoped (`hirepulse/resumes/<userId>` / `hirepulse/avatars/<userId>`). Resumes use `resource_type: raw` (PDF delivery is not subject to the image-PDF restriction); avatars use `image`. |

Errors always have the shape `{ error: { code, message, details? } }`.
Roles are authorized from **MongoDB `users.role`** — client-sent role claims are ignored.

### Indexes (jobs/companies, Phase 2)

Created once by `npm run mongo:init-indexes`:
- `jobs`: `{moderationStatus, status, jobType, workMode, createdAt:-1}` (public-list equality
  filter + sort support), `{slug:1}` unique (detail lookups), `{companyId:1}` (company page),
  text index `title(10) > techStack(5) > category(3)` for `?q=` search. `explain()` shows the
  compound index used (IXSCAN) for list queries and TEXT_MATCH for search; the featured sort
  is a small in-memory sort on the index-selected set (acceptable at this scale).
- `companies`: `{slug:1}` unique (only public access path), `{ownerId:1}` (later employer queries).

### Cloudinary setup (Phase 3)

Env: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_UPLOAD_PRESET` (plain vars in
`wrangler.jsonc`) and `CLOUDINARY_API_SECRET` (Worker secret — **never** sent to the browser;
the Worker only signs). Required dashboard settings:
- Create a **signed** upload preset (Settings → Upload → Upload presets → signing mode
  "Signed") named `CLOUDINARY_UPLOAD_PRESET`.
- Uploads are restricted client-side and by the sign response (`allowedFormats`, `maxBytes`:
  resume = PDF ≤ 5 MB, avatar = jpg/png/webp ≤ 2 MB). For hard enforcement set the same
  `allowed_formats` / max-size rules on the preset.
- **PDF delivery**: resumes are uploaded as `resource_type: raw`, which delivers as-is and is
  NOT affected by the image-PDF delivery restriction that free accounts have by default
  (Settings → Security → "Allow delivery of PDF files"). If you ever deliver PDFs as images,
  enable that setting.
- Signature algorithm (per Cloudinary docs): SHA-1 hex of the alphabetically sorted
  `name=value` pairs that are actually sent (here: `folder`, `upload_preset`) with
  `CLOUDINARY_API_SECRET` appended — implemented with Web Crypto in
  `apps/api/src/lib/cloudinary.ts`. Signatures are valid for 1 hour (timestamp-based).
- URL trust: `resumeUrl`/`portfolioUrl` accept any safe https URL; any `res.cloudinary.com`
  URL must belong to our cloud name AND the user's own folder; `avatarUrl` must always be a
  Cloudinary URL in the user's own avatar folder (or empty). Enforced in `PATCH /api/me`,
  the apply endpoint and shared helpers in `packages/shared/src/url.ts`.

### Applications data model (Phase 3)

`applications`: jobId, candidateId (users._id), companyId, **jobTitle/companyName snapshots**
(My Applications stays readable even if a job later changes), coverNote, portfolioUrl,
resumeUrl, stage (default `submitted`), createdAt/updatedAt.
`application_events`: applicationId, fromStage (null for the first), toStage, note, changedBy,
createdAt. Indexes: `{jobId, candidateId}` **unique** (duplicate applications are impossible
at the database level — the apply handler inserts first and maps error 11000 to 409),
`{candidateId, createdAt:-1}`, `{jobId, stage}`, and `{applicationId, createdAt}` for the
history read. Transaction choice: transactions need a replica set (local dev is a standalone
mongod) and add Worker CPU time, so the event insert is separate and non-fatal on failure
(logged); the application itself is protected by the unique index.

### Employer stage changes and transactions (Phase 4)

MongoDB transactions need a replica set. `USE_TRANSACTIONS="true"` (recommended on Atlas)
wraps the atomic stage update and its history event in `session.withTransaction`; on a
standalone dev mongod (default `USE_TRANSACTIONS` unset) the transaction attempt fails and
the route falls back to: atomic update first, then the event insert with ONE retry and a
loud log if it fails twice. Race safety never depends on the transaction: every update
matches the stage the caller declared (`fromStage` on the request body) plus an
`updatedAt` snapshot, so two simultaneous conflicting changes cannot both succeed and a
stale view gets 409 ("refresh and try again"). Candidate privacy: stage-change notes are
internal in this MVP - the candidate-facing application detail returns events WITHOUT
note text and never includes employer notes (tested).

### Admin panel security checklist (Phase 5)

- Router-level guard: `adminRoutes.use("*", authenticate)` + `requireRole("admin")`
  are mounted ONCE at the top of routes/admin.ts - a new admin route cannot
  bypass the role check. Enforced by a test that enumerates all 13 admin
  routes and asserts 401 for visitors and 403 for candidate/employer on every
  one of them.
- No client-controlled admin creation: role changes go through
  `PATCH /api/admin/users/:id` (self-protected, last-admin-protected) or the
  documented dashboard/make-admin flow; the webhook only ever promotes to
  admin from Clerk metadata, never demotes.
- Audit logs: the API exposes GET only (PATCH/DELETE return 404; tested).
- All admin list inputs are zod-validated; search terms are escaped via
  `escapeRegex` before `$regex`; every list is paginated (limit <= 100).
- The Clerk secret key lives only in Worker env vars and is never returned by
  any route (checked by the prod-safety scan for markers in bundles too).

### Creating the first admin (Phase 5)

Admins are NOT created through any client-controlled path. Two options:

1. **Clerk dashboard (recommended).** The user must already have signed up.
   In the Clerk dashboard open Users -> (the user) -> Metadata ->
   Public metadata and set `{"role": "admin"}`. The `user.updated` webhook
   (`/api/webhooks/clerk`, Phase 1) syncs that role into MongoDB on the next
   profile update or session; to force an immediate sync, ask the user to
   refresh their profile once, or use option 2.
2. **One-off script.** `npm run make-admin -- <email>` updates MongoDB AND
   Clerk `publicMetadata.role` via the Backend API, so the two stores agree
   immediately. It requires a real `CLERK_SECRET_KEY` and refuses to run
   against the local placeholder key. For local mock-auth development pass
   `--dev` (MongoDB only): `npm run make-admin -- someone@example.com --dev`.

If the Clerk webhook is not configured, option 2 is the only reliable way:
MongoDB alone would be overwritten/ignored client-side because the web app
trusts `publicMetadata.role` for its UI routing while the API trusts MongoDB
- both must agree, which is exactly what the script guarantees.

### MongoDB connection hygiene (Phase 5)

The API uses ONE MongoClient per request (Phase 4; see above for why). The
client is closed in a `finally` block as soon as the request's work finishes -
success, thrown error and failed connect all drain the pool immediately, and
the `ctx.waitUntil` lifetime ends with it. `maxPoolSize` defaults to 2
(measured with `scripts/stress.ts`: 120 mixed concurrent requests at
pool size 1/2/4 all succeeded 100%, p50 114/104/106 ms, p95 174/186/185 ms -
size 2 matches 4, size 1 serializes a request's parallel queries and loses
~10 ms p50). Override for measurement runs with `MONGO_POOL_SIZE`.

Connection footprint on the dev mongod (`serverStatus().connections`, sampled
by `npm run conn-status`): baseline current=2; during a stress burst the peak
sampled current=7 (per-request clients are short-lived; ~120 requests raised
`totalCreated` by ~420); six seconds after the load stopped current=2 and
`rejected=0`. Nothing leaks.

**Atlas connection limits:** the smallest tiers (M0/M2/M5) cap concurrent
connections (~100 on M0 shared clusters at the time of writing - check the
current Atlas docs). A per-request client holds up to `maxPoolSize` sockets
while a request runs, so a burst of N concurrent requests needs roughly
N x MONGO_POOL_SIZE + margin. If a deployment outgrows the cap, the same Hono
app can run on a Node host (Node runtime, same routes) where a single shared
pooled MongoClient across requests is safe (no workerd request-context
cancellation) - keep the route layer and swap `src/mongo.ts` for a pooled
singleton in that scenario.

### Running the stress test (Phase 4)

`npm run stress` fires 6 bursts of 12 concurrent mixed requests (public jobs endpoints,
`/api/health/db`, authenticated `/api/applications/mine` via the dev mock token) against
`wrangler dev`, with 2s idle gaps so workerd kills idle Mongo sockets and reconnect races
occur. It reports success rate, error types and p50/p95 latency; grep the wrangler log for
"cross request context" warnings afterwards.

Root cause (measured, not guessed): workerd schedules promise continuations in the request
context that created them and drops them when that context ends. The phase-3 module-level
cached `MongoClient.connect()` promise therefore died with its creating request, taking the
driver's connection pool and topology monitoring with it - under concurrency this produced
"Worker's code had hung" cancellations and `MongoPoolClearedError`. Baseline: 72 requests,
9.7% ok, 67 warnings. Keeping the creating request alive via `waitUntil(connect)` did NOT
fix it (background pool I/O still dies with the request). Fix shipped in Phase 4: one
MongoClient per request, full lifetime (connect -> work -> close) registered with
`ctx.waitUntil`; nothing is shared across requests. After: 72/72 ok (100%), 0 warnings,
p50 ~100ms / p95 ~200ms (repeatable across runs). Trade-off: a fresh connection handshake
per request (negligible on localhost; one extra RTT against Atlas - acceptable at our
traffic level, and revisitable with Cloudflare Hyperdrive if MongoDB support lands).

No Atlas URI is configured in this environment (`MONGODB_URI` points at localhost), so the
stress test was not run against Atlas. The same script works unchanged: `npm run stress --
--url <atlas-facing-dev-url>`; note `mongodb+srv://` requires DNS SRV lookup support, which
the Node driver handles natively - test both URI forms if SRV fails in wrangler dev.

### Mock auth for local browser testing (Phase 3)

Without real Clerk credentials you can still click through the whole candidate flow:
- web: `VITE_MOCK_CLERK=1` (in `apps/web/.env.local`) makes Vite alias `@clerk/clerk-react` to
  `src/dev/clerkMock.tsx` (dev server only — the alias is never enabled in a production build).
- api: `MOCK_CLERK_AUTH=1` in `apps/api/.dev.vars` accepts `Authorization: Bearer
  mock:<clerkId>` tokens. Double-guarded: it is ignored unless `CLERK_SECRET_KEY` is still the
  placeholder dev key, so it can never activate in production.
- `npm run seed:jobs` also creates the dev candidate `user_seed_candidate`.

### Seeding (development only)

```bash
npm run seed:jobs   # 6 companies, 38 jobs (30 public open, 2 paused, 2 closed, 2 pending, 2 flagged)
```
Idempotent (upserts by slug) and refuses to run when `NODE_ENV/HIREPULSE_ENV=production`
unless `ALLOW_JOB_SEED=true` is set explicitly. Uses a placeholder owner user document —
no fake Clerk accounts.

### Rate limiting (documented choice)

`PATCH /api/me`, `POST /api/me/onboard` (20 req/60 s per user) and the public jobs/company
routes (60 req/60 s per IP+route) use an **in-memory fixed-window limiter**. Limits: state lives in the current Worker isolate only —
it is **not shared across isolates/colos and resets on deploy**. It protects against
accidental abuse but is not a hard global quota; swap in Cloudflare's rate-limiting binding
or KV in a later phase (same middleware interface).

## Testing

`apps/api/tests/api.test.ts` (Vitest) covers:
- authenticate middleware: missing token → 401, invalid token → 401, deactivated → 403
- requireRole: null role → 403, wrong role → 403, each role → 200 on its ping route
- `PATCH /api/me`: rejects `role/clerkId/email/isActive` (400, store untouched), whitelisted fields update
- `POST /api/me/onboard`: sets role once + mirrors to Clerk, 409 on second attempt, 400 for `admin`
- Clerk webhook: invalid svix signature → 401; valid `user.created` upsert; `user.updated` with
  `publicMetadata.role: "admin"` promotes to admin
- misc: public health route, 404 shape, write rate limit → 429

Clerk and Mongo are mocked (`tests/mocks/`); all handler logic runs for real through Hono's
`app.request()`. Webhook signatures are produced with the real `svix` signer.

## Known limitations / honest notes

- Real Clerk end-to-end auth (signup → webhook → onboarding) requires a real Clerk account
  and Atlas URI; this sandbox has neither. Everything except the live Clerk round-trip was
  verified: wrangler dev + real mongod (health, CORS, 401/404 shapes, indexes), the full
  Vitest suite, production builds, and browser checks of the web app (landing, dark mode,
  persistence, 404, 375px mobile layout without horizontal overflow).
- `PATCH /api/me` profile UI comes with Phase 2 (fields + validation are ready on the API).
- The sidebar items marked "coming in a later phase" are intentionally disabled placeholders.


## Phase 6A - Security, Privacy and Data Integrity (2026-12)

### Authorization matrix
- `apps/api/src/access-matrix.ts` declares every route with its access level (public / authenticated / anyRole / candidate / employer / admin / webhook). `tests/access-matrix.test.ts` enumerates the Hono route table and FAILS if a route is missing from the matrix or stale; every route is probed with no token, each wrong role, role-null and deactivated users (401/403 exactly as declared, never 500).
- Error bodies are uniform: `{error:{code,message}}`; deactivated users get 403 `USER_DEACTIVATED`; role-null users get 403 except on `/me*` (pre-onboarding).

### Injection / input hardening (STEP 2)
- All JSON POST/PATCH/PUT: 415 for non-JSON content type, 413 over 100 KB (`src/middleware/hardening.ts`; Content-Length or stream peek).
- All ObjectId parsing goes through `parseObjectId` (`src/lib/objectid.ts`); admin/employer route id params were consolidated onto it.
- `$regex` inputs are escaped via `escapeRegex` + length-capped (100 chars) in zod; public search uses `$text`.
- `tests/injection.test.ts`: operator payloads (`$ne`, `$gt`, `$where`, `__proto__`, arrays, null bytes, 30 KB strings) across body/query/path never reach a query and never 500; bracket queries (`?a[$ne]=1`) treated as data.
- Stored XSS: job posts reject HTML server-side (`plainText`); `JobCard.xss.test.tsx` proves React renders stored payloads escaped.

### Security headers / CSP (STEP 3)
- API (`src/middleware/core.ts`): `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `CORP: same-origin`, `X-Frame-Options: DENY`, tightened `Permissions-Policy`, HSTS when https, `Cache-Control: no-store` on authenticated responses (public endpoints keep explicit public caching). CORS: WEB_ORIGIN + the Vite dev origin (http://localhost:5173) only, no wildcard, credentials false.
- Web (`apps/web/headers/_headers.template` + `apps/web/scripts/generate-headers.ts`): the Pages `_headers` file is generated at build time from the template - nosniff, no-referrer, Permissions-Policy, frame-ancestors none, HSTS (needs HTTPS in production) and a CSP built from Clerk's CSP doc (clerk.com/docs, checked 2026-12) with the REAL API origin (VITE_API_URL) and Clerk Frontend API origin (CLERK_FAPI_ORIGIN) filled into script/connect/frame-src per environment. Default mode is **Content-Security-Policy-Report-Only**; `CSP_MODE=enforce` switches to the enforcing header. `src/headers.test.ts` asserts origins, mode and every required header/directive for each environment.
- **Enforcement checklist** (`docs/CSP-ENFORCEMENT.md`): deploy Report-Only first, exercise live Clerk + Cloudinary in a real browser console, then flip `CSP_MODE=enforce`, rebuild, redeploy. Build-time guard: `check:prod-safety` fails if a root `404.html` exists (it would disable the Pages SPA fallback for deep links).

### Rate limiting (STEP 4)
- One abstraction: `rateLimit(bucket)` middleware + `checkRateLimit()` (`src/middleware/ratelimit.ts`). Production: Cloudflare Workers **Rate Limiting binding** (docs checked 2026-12: `ratelimits` in wrangler.jsonc, `simple.period` restricted to 10/60 s, `limit({key})` returns `{success}`, eventually-consistent per datacenter, Wrangler >= 4.36). 12 named buckets per environment with unique namespace_ids per env (dev 10xx, staging 20xx, production 30xx): apply, uploads sign, job create, public list, admin reads/writes, employer reads/writes, company writes, me writes, webhooks, auth-fails per IP.
- Dev/tests fall back to the in-memory fixed window. 429 + `Retry-After` + standard error shape everywhere. DB rules remain the real safety net. `tests/ratelimit.test.ts` covers fallback, binding path (fake), binding-throw fallback and an end-to-end 429.
- Recommended dashboard extras for Phase 7: WAF rate-limiting rule on `/api/webhooks/*` and `/api/jobs` (e.g. 100 req/10s per IP), Bot Fight Mode on, "js challenge" for `/api/*` anomalies.

### Webhooks (STEP 5) and deletion policy (STEP 7)
- svix signature on the raw body; svix enforces the 5-minute timestamp tolerance (stale replays -> 401). Idempotency ledger `webhook_events` (unique `svixId`, 7-day TTL). **Process-then-record**: a failed handler returns 5xx so Clerk retries; handlers are idempotent so at-least-once is safe; duplicate svix-ids are acked 200 without reprocessing. Out-of-order-safe upserts; a deleted user is never reactivated.
- `user.deleted`: candidate -> soft delete + PII scrub (applications kept, shown as "Deleted user"); employer -> company suspended "Account deleted" (Phase 5 helper) + jobs flagged; admin -> deactivated + loud log if last active admin; system-actor audit entry for each. Tests: `tests/webhook-hardening.test.ts`.

### Private resumes (STEP 6)
- Uploads: resumes use Cloudinary delivery type **authenticated** (signed upload params include `type=authenticated`; avatars/logos stay public). The sign endpoint requires nothing extra - Cloudinary authenticated delivery is available on standard plans; the PDF delivery setting (Settings > Security) must stay enabled.
- Access: resume references are stored as `resumeAsset` objects (publicId, resourceType, deliveryType, format, bytes, originalFilename, folder) on the user profile and as an **application snapshot at apply time**; external https links remain ordinary `resumeUrl` links. Cloudinary URLs are rejected as `resumeUrl`.
- Server validation: `resumeAsset.publicId` must live in the uploader's own `hirepulse/resumes/<userId>/` folder with a server-issued UUID name (`src/lib/resume-asset.ts`); folder/deliveryType/resourceType are derived server-side.
- Short-lived links (~5 min): `GET /api/me/resume-link`, `GET /api/applications/:id/resume-link` (owning candidate), `GET /api/employer/applications/:id/resume-link` (owning company; deleted/deactivated candidate -> 410). **Mechanism chosen**: Cloudinary download endpoint with `expires_at` signed by the API secret (`buildPrivateDownloadUrl`) - the only standard-account mechanism with real expiry (s-- signed URLs never expire; `__cld_token__` needs the Advanced plan). Responses are `Cache-Control: no-store`; URLs are never stored.
- DTOs expose only external links; private assets travel as metadata (no publicId/URL). Web: uploads return `publicId`; the apply drawer, profile page, application detail and employer panel fetch a link and `window.open(url, "_blank", "noopener,noreferrer")`.
- Dev seed now seeds a `resumeAsset` instead of a public resume URL; no migration of old dev data.

### Integrity (STEP 8)
- Admin user updates are CAS-guarded (`role`/`isActive` snapshot match) with a post-check + compensation: after demoting/deactivating an admin the active-admin count is re-checked and the update reverted when it would leave zero. `tests/integrity.test.ts` proves concurrent demotions always leave >= 1 active admin, and verifies unique indexes (clerkId, company slug, job slug, application jobId+candidateId, webhook svixId + TTL).

### Logging / errors (STEP 9)
- `observabilityMiddleware` (src/middleware/observability.ts): X-Request-Id (safe incoming id accepted, else UUID) echoed in responses; one JSON log line per request with fixed safe fields only (method, path pattern, status, durationMs, requestId, role, hashed user). Logs are built from a fixed field list - tokens, Authorization headers, emails, resume links, cover notes and secrets CANNOT leak.
- The global error handler logs full errors server-side, returns the standard error shape + requestId, never a stack. Optional reporting via `SENTRY_DSN` or `ERROR_WEBHOOK_URL` env (plain fetch, no SDK; unset = no-op).

### Dependency / secret hygiene (STEP 10)
- `scripts/check-prod-safety.ts` now scans repo source and built bundles for sk_live/sk_test, whsec_, mongodb+srv with credentials, private key blocks, Cloudinary api_secret assignments and generic hardcoded secrets; fails the build on hits. `.gitignore` covers `.env`, `.env.*`, `.dev.vars`, build outputs.

## Phase 6B — Performance, Accessibility, E2E, CI, UX polish

### Scale testing and indexes (STEP 1)
- `npm run seed:scale` (apps/api) — dev-only (production-blocked, separate
  `hirepulse_scale` DB): 200 companies, 5,000 jobs, 5,000 users, 20,000
  applications with events, audit logs. Deterministic + resettable.
- `npm run measure` (apps/api) — explain("executionStats") + wall-clock for
  every major query at that scale, flagging COLLSCANs, examined/returned > 10,
  in-memory sorts and DB time > 100 ms.
- Result highlights (before → after): public list default sort examined
  2,585 → 20 docs for a page; admin companies suspended-filter ≈ 8:1 ratio;
  no unexplained COLLSCANs remain; the planner picks `jobs_public_sort_featured`
  for the default sort (hint-verified). See `docs/ARCHITECTURE.md` for the full
  index table with reasons.
- `GET /api/jobs/filters` is CDN-cached for 120 s (`s-maxage`); job list/detail
  stay uncached; authenticated responses are `no-store`. Staleness trade-off:
  filter facet counts can lag reality by ≤ 2 minutes.
- Kanban: per-column "Load more" pagination with exact server counts — verified
  by e2e at 260 applicants in one stage (never silently truncates).

### Accessibility (STEP 2)
- `npm run test:contrast -w apps/web` — WCAG AA token pairs in both themes;
  tokens fixed (darkened light accents, `--on-*` button label tokens, darker
  dark-theme primary, `--input-border`) — full before/after table in
  `docs/ACCESSIBILITY.md`.
- axe suite: every page × light/dark × desktop/mobile — zero serious/critical.
- Skip link, route-change heading focus, native `<dialog>` focus management
  everywhere, mobile stacked moderation cards, reduced-motion support.

### E2E (STEP 3)
- `npm run e2e` — Playwright (chromium, desktop + Pixel 7 projects) against
  `wrangler dev` pointed at the dedicated `hirepulse_e2e` database and the Vite
  dev server with the dev mock auth. Cloudinary is simulated with route mocks
  (clearly stated in the test comments). Retries are 0 by policy; the suite is
  stable across two consecutive runs. Debugging: `npx playwright show-trace`.

### Frontend performance (STEP 4)
- Route-level code splitting (candidate/employer/admin/form/pipeline chunks);
  `ANALYZE=1 npm run build -w apps/web` emits the bundle treemap.
- Self-hosted Inter (latin variable font, `font-display: optional`, preloaded) —
  landing CLS 0.68 → 0.00.
- Lighthouse (mobile, local production build; Clerk uses the dev mock because
  the sandbox cannot reach Clerk — noted honestly in `docs/TESTING.md`):
  landing 100/100/100/100, /jobs 100×4, job detail 99/100/100/100
  (Performance/Accessibility/Best Practices/SEO).

### CI (STEP 5)
- `.github/workflows/ci.yml` (validated with actionlint 1.7.7): build-test job
  (typecheck → lint → API tests with mongo:7 service → web tests → build →
  check:prod-safety → check:docs → npm audit) and a Playwright e2e job with
  trace/report artifacts. `.github/dependabot.yml` (npm + GitHub Actions).
  NOT run on GitHub Actions from this sandbox — first run may need tweaks.

### UX polish (STEP 6)
- Global ErrorBoundary with recovery actions; offline banner.
- Resume opening is popup-blocker-safe: the new tab opens synchronously in the
  click handler, then navigates to the freshly fetched short-lived link.
  NOTE: the Cloudinary download endpoint may DOWNLOAD the file instead of
  showing it inline — expected behaviour, not a bug.
- Per-page titles + meta descriptions; favicon, theme-color, web manifest, OG/
  Twitter basics, robots.txt (public pages allowed; /admin, /employer,
  /candidate, /onboarding disallowed). JobPosting JSON-LD on public job detail
  (client-side; a client-rendered SPA has real limits for social previews and
  indexing — SSR/prerendering remains a Phase 7+ improvement).
- Privacy Policy / Terms of Use / Contact pages ship as **DRAFT templates**
  (clearly marked; review by a legal professional is required before launch).

### Documentation (STEP 7)
- `docs/ARCHITECTURE.md`, `docs/API.md` (generated from the access matrix;
  `npm run check:docs` fails CI when stale), `docs/RUNBOOK.md`,
  `docs/TESTING.md`, `docs/ACCESSIBILITY.md`, `CHANGELOG.md`.

### New scripts (root)
| Script | Purpose |
| --- | --- |
| `npm run check:prod-safety` | prod-safety gate (was a bare tsx call before) |
| `npm run check:docs` | fail when docs/API.md drifts from the access matrix |
| `npm run docs:api` | regenerate docs/API.md |
| `npm run test:web` | web unit tests |
| `npm run e2e` | Playwright suite |
| `npm run test:contrast -w apps/web` | WCAG AA contrast check |
| `npm run seed:scale` / `npm run measure` (apps/api) | scale dataset + query measurements |


## Phase 7A — Deployment preparation (2026-12)

Three environments (dev / staging / production), gated deploy scripts, build-time
security headers and a full ops toolchain.

| Task | Command |
|---|---|
| Environment matrix (where every variable lives) | see `docs/ENVIRONMENTS.md` |
| Print secret-setting commands (never accepts values) | `npm run secrets:print` |
| Strict prod-safety check for one environment | `npm run check:prod-safety -- --strict-env <staging\|production>` |
| Deploy API / web (gated: typecheck, lint, tests, build, prod-safety) | `npm run deploy:api:staging` / `deploy:api:production -- --yes-production` / `deploy:web:*` |
| Initialize a deployment database (dry-run default, never seeds) | `npm run db:init -- --env <staging\|production> [--apply]` |
| Post-deploy smoke test (PASS/FAIL/WARN table) | `npm run smoke -- --api <url> --web <url> [--expect-csp report\|enforce]` |
| Full-history secret scan | `npm run scan:secrets` |

Deployment docs: `docs/DEPLOYMENT.md` (ordered staging→production steps),
`docs/ATLAS-SETUP.md` (Atlas users, network access, backups, alerts),
`docs/ROLLBACK.md` (Worker/Pages rollback, secret rotation, recovery),
`docs/LAUNCH-CHECKLIST.md` (pre-launch + day-1/week-1 monitoring),
`docs/GIT-HISTORY-CLEANUP.md` (required before pushing to GitHub),
`docs/ENVIRONMENTS.md` (variable matrix), `docs/CSP-ENFORCEMENT.md`.

CI/CD: `.github/workflows/ci.yml` is callable as a reusable workflow;
`.github/workflows/deploy.yml` runs gated deploys to staging/production via
GitHub Environments (production requires reviewers) followed by the smoke
test. Neither workflow has been executed on GitHub Actions from this sandbox.

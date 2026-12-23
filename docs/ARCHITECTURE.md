# HirePulse Architecture

Companion reading: [API.md](./API.md) (route table), [RUNBOOK.md](./RUNBOOK.md)
(operations), [TESTING.md](./TESTING.md) (test layers), [../README.md](../README.md)
(setup, environment matrix).

## System diagram

```mermaid
flowchart LR
    subgraph Client
        UI["React SPA (apps/web)\nVite + Tailwind + TanStack Query"]
    end
    subgraph Cloudflare
        W["Hono Worker (apps/api)\nroutes -> middleware -> handlers"]
        K["Workers Cache API"]
    end
    subgraph Services
        C["Clerk\n(auth + webhooks)"]
        M[(MongoDB Atlas)]
        Cl["Cloudinary\n(private resume assets)"]
    end

    UI -- "fetch /api/* (Bearer token)" --> W
    W -- "verifyClerkToken" --> C
    W -- "per-request MongoClient" --> M
    W -- "signed uploads / short-lived links" --> Cl
    W -- "s-maxage on /api/jobs/filters" --> K
    C -- "svix webhooks user.*" --> W
    UI -- "browser upload (signature only)" --> Cl
```

The SPA is fully client-rendered. Public pages (landing, job list, job detail,
company pages) are pre-renderable only via future SSR/prerendering (out of
scope for Phase 6B) — see the README's honest notes about SEO limits.

## Request flow

1. `hardeningGuard()` (middleware): body size limit (413) and JSON content
   type check (415) for every `/api/*` route.
2. `secureHeadersMiddleware`: CSP, HSTS, X-Frame-Options, and friends.
3. Route matching; every registered route is declared in
   `apps/api/src/access-matrix.ts` (a test fails when a route is missing there,
   so authorization can never be implicit).
4. `authenticate()` verifies the Clerk session token (or, on `localhost` with
   explicit dev flags only, accepts `mock:` tokens for local development).
   Repeated failed auths from one IP are rate limited (429).
5. `requireRole(...)` enforces the matrix level. Deactivated accounts are
   blocked before the role check.
6. Handlers open a **per-request MongoDB client** (`getCollections(env, ctx,
   fn)`), run their queries, and the client is closed when the request ends.
7. Errors leave through one helper (`jsonError`) with the uniform
   `{ error: { code, message } }` shape and a status from the fixed allow-list;
   unexpected failures log a structured line with the `X-Request-Id` header
   value and never leak internals.

## Auth and role model

- **Clerk** is the identity provider. The Worker verifies session JWTs; the
  role lives in MongoDB (`users.role`), mirrored into Clerk public metadata so
  Clerk templates can read it.
- `user.created` / `user.updated` / `user.deleted` webhooks (svix-signed) keep
  `users` in sync: creation upserts, `user.deleted` scrubs PII (name, email,
  resume asset, personal fields) while keeping de-identified application
  history that employers already saw.
- A user chooses a role once at onboarding (`POST /api/me/onboard`; 409 after).
  Role-null users reach only `/api/me*` routes until they onboard.
- **Suspension** is company-level: suspended companies keep read access but all
  writes are refused (403) with a banner in the UI.
- **Last-admin protection**: demoting/deactivating the final admin is rejected
  via a compare-and-swap inside a transaction, closing the race between
  concurrent role changes.

## Data model and indexes

Collections: `users`, `companies`, `jobs`, `applications`, `application_events`,
`employer_notes`, `webhook_events` (TTL), `admin_audit_logs`.

Indexes (created idempotently by `apps/api/scripts/init-indexes.ts`; the scale
measurements below come from Phase 6B STEP 1 against the 5,000-job / 20,000
application `hirepulse_scale` dataset):

| Index | Why |
| --- | --- |
| `users { clerkId }` unique | webhook + token lookups; idempotent sync |
| `users { email }` | admin user search |
| `users { createdAt: -1 }` | admin users list newest-first (avoids COLLSCAN at scale) |
| `companies { slug }` unique | public company pages |
| `companies { ownerId }` | employer company lookup |
| `companies { createdAt: -1 }` | admin companies list + suspended filter (examined/returned ≈ 8) |
| `jobs { slug }` unique | public job detail: 1 examined / 1 returned |
| `jobs { companyId }` | employer job list |
| `jobs { companyId, status, createdAt: -1 }` | employer dashboard "my jobs" |
| `jobs { moderationStatus, status, companySuspended, jobType, workMode, createdAt: -1 }` | the public list WITH filters (equality prefix matches the filter, trailing key matches newest-first sort) |
| `jobs { moderationStatus, status, companySuspended, isFeatured: -1, createdAt: -1 }` | public list default sort (featured, then newest): page reads examine exactly "limit" documents — measured 2,585 examined → 20 |
| `jobs { moderationStatus, status, companySuspended, createdAt: -1 }` | public "recent" sort |
| `jobs` text index (title 10, techStack 5, category 3) | `?q=` search |
| `jobs { createdAt: -1 }` | admin analytics daily series |
| `applications { jobId, candidateId }` unique | duplicate-apply guard (409) |
| `applications { candidateId, createdAt: -1 }` | candidate "my applications" |
| `applications { jobId, createdAt: -1 }` | employer applicants list |
| `applications { jobId, stage, createdAt: -1 }` | Kanban per-stage pages and counts |
| `applications { companyId, stage }` | company-level metrics |
| `applications { createdAt: -1 }` | analytics ranges |
| `application_events { applicationId, createdAt }` | application timeline |
| `employer_notes { applicationId, createdAt }` | notes list |
| `webhook_events { svixId }` unique + `expiresAt` TTL | webhook idempotency |
| `admin_audit_logs { createdAt: -1 }`, `{ targetType, targetId, createdAt: -1 }` | audit log pages |

Every index is justified by a query that actually exists in the API; unused or
redundant variants were dropped during Phase 6B STEP 1c (the superseded
`jobs_public_list` definition without `companySuspended`, for example, is
dropped by the init script on databases where it still exists).

## Decisions and trade-offs

- **Per-request Mongo client** (`mongo.ts`): one connect/disconnect per
  request. Chosen because Cloudflare Workers do not have a long-lived process
  where a global pool could safely live across isolates; it costs one extra
  handshake per request (measured ~1-2 ms against Atlas, less against local
  mongod) and buys correct connection lifetimes, no leaked sockets between
  requests, and pool size tuned per environment via `MONGO_POOL_SIZE`.
- **Authorization as one declared matrix** (`access-matrix.ts`): the runtime
  route table is cross-checked against it in tests, and `docs/API.md` is
  generated from it (`npm run check:docs` fails CI when stale). Slightly more
  ceremony per new route; eliminates "forgot the role check" bugs.
- **Rate limiting** is in-memory per isolate (`middleware/ratelimit.ts`):
  correct for single-isolate deployments, approximate on multi-isolate
  production traffic (each isolate keeps its own buckets). Documented choice —
  an external limiter (Workers KV / Durable Objects) would be the upgrade path.
- **Private resumes** are Cloudinary *authenticated* assets. The browser never
  holds a resume URL: it asks the API for a ~5-minute signed link, which is
  opened popup-blocker-safely (synchronous `window.open`, then navigate). The
  link is the `fl_attachment` download endpoint, so it may download instead of
  rendering inline. Expiry is enforced by Cloudinary's signed-URL `exp`
  parameter; see [TESTING.md](./TESTING.md) for what is verified and the
  manual live-check list.
- **Caching**: `GET /api/jobs/filters` (facet counts) sets
  `Cache-Control: public, s-maxage=120, max-age=0, must-revalidate` — CDN-cached
  for at most 2 minutes. Trade-off: filter counts can be up to 2 minutes stale;
  job lists and details are NEVER cached so moderation actions take effect
  immediately. Every authenticated response is `no-store`.
- **HTML is stored as plain text** (Phase 6A): job posts accept
  `<canvas>`, `a < b`, `List<String>` etc. as literal text; rendering escapes
  everywhere, so no user content is ever interpreted as HTML. The audit that
  proves this (no `dangerouslySetInnerHTML` / `innerHTML`) is part of the
  Phase 6A report and re-verified by tests that store script payloads and
  assert escaped output.
- **Suspension model**: soft-delete companies (`isSuspended`) rather than
  deleting them, so application history and employer data survive; the public
  list filters suspended companies out via the index prefix
  (`companySuspended: 1`).
- **Workers Cache API vs Cache-Control**: the filters endpoint uses
  `Cache-Control` headers only (no explicit Cache API code) — on Cloudflare,
  same-edge responses are cached by the CDN automatically, and the header is
  honest about intent for any other CDN in front.

<!--
  GENERATED FILE - do not edit by hand.
  Source of truth: apps/api/src/access-matrix.ts
  Regenerate:      npm run docs:api
  Stale check:     npm run check:docs (fails CI when out of date)
-->

# HirePulse API

Hono app on Cloudflare Workers. Every route is JSON, authenticated routes take
`Authorization: Bearer <Clerk session token>`.

- **47 routes** declared in the authorization matrix
  (6 public, 1 webhook, 4 authenticated, 1 anyRole, 6 candidate, 15 employer, 14 admin).
- The matrix below is generated from `apps/api/src/access-matrix.ts`, which the
  `access-matrix.test.ts` suite cross-checks against the routes actually
  registered on the Hono app at runtime (a new route without a matrix entry
  fails the test suite).

## Standard error shape

Every non-2xx response has the same body:

```json
{
  "error": {
    "code": "FORBIDDEN_ROLE",
    "message": "This action requires the employer role."
  }
}
```

| Status | When |
| --- | --- |
| 400 | Validation failed (zod) or invalid input (e.g. operator injection attempt) |
| 401 | Missing/invalid bearer token, or webhook signature invalid |
| 403 | Signed in but not allowed (wrong role, deactivated account, suspended company) |
| 404 | Not found, or an id that does not parse as a Mongo ObjectId |
| 409 | Conflict (duplicate apply, duplicate slug, last-admin change, ...) |
| 413 | JSON body over the 100 kB hardening limit |
| 415 | Non-JSON content type on a body-bearing route |
| 429 | Rate limit exceeded (`retryAfterSeconds` included) |
| 500 | Unexpected failure (request id in the log; details are never leaked) |

## Route table (from the access matrix)

| Method | Path | Access | Meaning |
| --- | --- | --- | --- |
| `GET` | `/api/health` | public | No auth. Anyone may call it. |
| `GET` | `/api/health/db` | public | No auth. Anyone may call it. |
| `POST` | `/api/webhooks/clerk` | webhook | svix signature verified; missing/invalid signature => 401. |
| `GET` | `/api/me` | authenticated | Any signed-in user, including users without a role yet. |
| `PATCH` | `/api/me` | authenticated | Any signed-in user, including users without a role yet. |
| `POST` | `/api/me/onboard` | authenticated | Any signed-in user, including users without a role yet. |
| `POST` | `/api/uploads/sign` | anyRole | Any signed-in user WITH a role (candidate, employer or admin). — signed upload for any onboarded user |
| `GET` | `/api/jobs` | public | No auth. Anyone may call it. |
| `GET` | `/api/jobs/filters` | public | No auth. Anyone may call it. |
| `GET` | `/api/jobs/:idOrSlug` | public | No auth. Anyone may call it. |
| `GET` | `/api/companies/:slug` | public | No auth. Anyone may call it. |
| `GET` | `/api/me/resume-link` | authenticated | Any signed-in user, including users without a role yet. |
| `GET` | `/api/applications/:id/resume-link` | candidate | Candidates only (others get 403). |
| `POST` | `/api/jobs/:id/apply` | candidate | Candidates only (others get 403). |
| `GET` | `/api/jobs/:id/my-application` | candidate | Candidates only (others get 403). |
| `GET` | `/api/applications/mine` | candidate | Candidates only (others get 403). |
| `GET` | `/api/applications/:id` | candidate | Candidates only (others get 403). |
| `GET` | `/api/employer/company` | employer | Employers only (others get 403). |
| `POST` | `/api/employer/company` | employer | Employers only (others get 403). |
| `PATCH` | `/api/employer/company` | employer | Employers only (others get 403). |
| `GET` | `/api/employer/jobs` | employer | Employers only (others get 403). |
| `POST` | `/api/employer/jobs` | employer | Employers only (others get 403). |
| `GET` | `/api/employer/jobs/:id` | employer | Employers only (others get 403). |
| `PATCH` | `/api/employer/jobs/:id` | employer | Employers only (others get 403). |
| `PATCH` | `/api/employer/jobs/:id/status` | employer | Employers only (others get 403). |
| `GET` | `/api/employer/jobs/:id/applications` | employer | Employers only (others get 403). |
| `GET` | `/api/employer/applications/:id` | employer | Employers only (others get 403). |
| `GET` | `/api/employer/applications/:id/resume-link` | employer | Employers only (others get 403). |
| `PATCH` | `/api/employer/applications/:id/stage` | employer | Employers only (others get 403). |
| `POST` | `/api/employer/applications/:id/notes` | employer | Employers only (others get 403). |
| `GET` | `/api/employer/metrics` | employer | Employers only (others get 403). |
| `GET` | `/api/admin/overview` | admin | Admins only (others get 403). |
| `GET` | `/api/admin/jobs` | admin | Admins only (others get 403). |
| `GET` | `/api/admin/jobs/:id` | admin | Admins only (others get 403). |
| `PATCH` | `/api/admin/jobs/:id/moderation` | admin | Admins only (others get 403). |
| `POST` | `/api/admin/jobs/bulk-approve` | admin | Admins only (others get 403). |
| `PATCH` | `/api/admin/jobs/:id/feature` | admin | Admins only (others get 403). |
| `GET` | `/api/admin/companies` | admin | Admins only (others get 403). |
| `PATCH` | `/api/admin/companies/:id/verify` | admin | Admins only (others get 403). |
| `PATCH` | `/api/admin/companies/:id/suspend` | admin | Admins only (others get 403). |
| `GET` | `/api/admin/users` | admin | Admins only (others get 403). |
| `PATCH` | `/api/admin/users/:id` | admin | Admins only (others get 403). |
| `GET` | `/api/admin/audit-logs` | admin | Admins only (others get 403). |
| `GET` | `/api/admin/analytics` | admin | Admins only (others get 403). |
| `GET` | `/api/candidate/ping` | candidate | Candidates only (others get 403). |
| `GET` | `/api/employer/ping` | employer | Employers only (others get 403). |
| `GET` | `/api/admin/ping` | admin | Admins only (others get 403). |

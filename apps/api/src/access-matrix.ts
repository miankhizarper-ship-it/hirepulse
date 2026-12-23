/**
 * Authorization matrix (Phase 6A STEP 1).
 *
 * ONE declared table mapping every API route (method + path pattern) to its
 * access level. tests/access-matrix.test.ts:
 *  1. enumerates ALL routes registered on the Hono app at runtime and FAILS
 *     if any route is missing here (new route => impossible to add undeclared)
 *     or if an entry here does not exist on the app;
 *  2. exercises every route with: no token, each other role's token, a
 *     role-null user, and a deactivated user, asserting 401/403 exactly as
 *     declared and never 500 / never leaked data.
 *
 * Access levels:
 *  - public:       no auth middleware. Unauthenticated callers get a normal
 *                  response (200/400/404), never 401/403.
 *  - authenticated: authenticate() only; ANY signed-in user incl. role null
 *                  (pre-onboarding). Used ONLY by /me and /me/onboard.
 *  - anyRole:      authenticate() + role must be set (any of the three roles).
 *  - candidate / employer / admin: authenticate() + requireRole(...)
 *  - webhook:      signature-only (svix). Missing/bad signature => 401.
 *
 * Error behavior (uniform, asserted by tests):
 *  - no token            => 401 INVALID_TOKEN
 *  - deactivated user    => 403 USER_DEACTIVATED (middleware blocks before role check)
 *  - wrong role          => 403 FORBIDDEN_ROLE
 *  - role-null on role-guarded route => 403 (same code)
 */

export type AccessLevel =
  | "public"
  | "authenticated"
  | "anyRole"
  | "candidate"
  | "employer"
  | "admin"
  | "webhook";

export interface MatrixEntry {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Path pattern WITH the /api prefix, exactly as registered on the app. */
  path: string;
  access: AccessLevel;
  /**
   * Concrete, valid-looking values for every :param so authorization is
   * evaluated BEFORE 404-not-found logic where the role matches.
   */
  params?: Record<string, string>;
  /** Human note (why this access level). */
  note?: string;
}

/** Fixed, valid-looking ObjectId hex strings for path params. */
const OID_JOB = "6f10000000000000000000a1";
const OID_APP = "6f20000000000000000000b1";
const OID_COMPANY = "6f30000000000000000000c1";
const OID_USER = "6f40000000000000000000d1";
const SLUG = "matrix-job";
const COMPANY_SLUG = "matrix-company";

export const ACCESS_MATRIX: MatrixEntry[] = [
  // ---- health ----
  { method: "GET", path: "/api/health", access: "public" },
  { method: "GET", path: "/api/health/db", access: "public" },
  // ---- webhooks (signature only) ----
  { method: "POST", path: "/api/webhooks/clerk", access: "webhook" },
  // ---- me (authenticated incl. role null pre-onboarding) ----
  { method: "GET", path: "/api/me", access: "authenticated" },
  { method: "PATCH", path: "/api/me", access: "authenticated" },
  { method: "POST", path: "/api/me/onboard", access: "authenticated" },
  // ---- uploads (any role set; sign only, no direct upload) ----
  { method: "POST", path: "/api/uploads/sign", access: "anyRole", note: "signed upload for any onboarded user" },
  // ---- public jobs / companies ----
  { method: "GET", path: "/api/jobs", access: "public" },
  { method: "GET", path: "/api/jobs/filters", access: "public" },
  { method: "GET", path: "/api/jobs/:idOrSlug", access: "public", params: { idOrSlug: SLUG } },
  { method: "GET", path: "/api/companies/:slug", access: "public", params: { slug: COMPANY_SLUG } },
  // ---- candidate ----
  { method: "GET", path: "/api/me/resume-link", access: "authenticated" },
  { method: "GET", path: "/api/applications/:id/resume-link", access: "candidate", params: { id: OID_APP } },
  { method: "POST", path: "/api/jobs/:id/apply", access: "candidate", params: { id: OID_JOB } },
  { method: "GET", path: "/api/jobs/:id/my-application", access: "candidate", params: { id: OID_JOB } },
  { method: "GET", path: "/api/applications/mine", access: "candidate" },
  { method: "GET", path: "/api/applications/:id", access: "candidate", params: { id: OID_APP } },
  // ---- employer ----
  { method: "GET", path: "/api/employer/company", access: "employer" },
  { method: "POST", path: "/api/employer/company", access: "employer" },
  { method: "PATCH", path: "/api/employer/company", access: "employer" },
  { method: "GET", path: "/api/employer/jobs", access: "employer" },
  { method: "POST", path: "/api/employer/jobs", access: "employer" },
  { method: "GET", path: "/api/employer/jobs/:id", access: "employer", params: { id: OID_JOB } },
  { method: "PATCH", path: "/api/employer/jobs/:id", access: "employer", params: { id: OID_JOB } },
  { method: "PATCH", path: "/api/employer/jobs/:id/status", access: "employer", params: { id: OID_JOB } },
  { method: "GET", path: "/api/employer/jobs/:id/applications", access: "employer", params: { id: OID_JOB } },
  { method: "GET", path: "/api/employer/applications/:id", access: "employer", params: { id: OID_APP } },
  { method: "GET", path: "/api/employer/applications/:id/resume-link", access: "employer", params: { id: OID_APP } },
  { method: "PATCH", path: "/api/employer/applications/:id/stage", access: "employer", params: { id: OID_APP } },
  { method: "POST", path: "/api/employer/applications/:id/notes", access: "employer", params: { id: OID_APP } },
  { method: "GET", path: "/api/employer/metrics", access: "employer" },
  // ---- admin ----
  { method: "GET", path: "/api/admin/overview", access: "admin" },
  { method: "GET", path: "/api/admin/jobs", access: "admin" },
  { method: "GET", path: "/api/admin/jobs/:id", access: "admin", params: { id: OID_JOB } },
  { method: "PATCH", path: "/api/admin/jobs/:id/moderation", access: "admin", params: { id: OID_JOB } },
  { method: "POST", path: "/api/admin/jobs/bulk-approve", access: "admin" },
  { method: "PATCH", path: "/api/admin/jobs/:id/feature", access: "admin", params: { id: OID_JOB } },
  { method: "GET", path: "/api/admin/companies", access: "admin" },
  { method: "PATCH", path: "/api/admin/companies/:id/verify", access: "admin", params: { id: OID_COMPANY } },
  { method: "PATCH", path: "/api/admin/companies/:id/suspend", access: "admin", params: { id: OID_COMPANY } },
  { method: "GET", path: "/api/admin/users", access: "admin" },
  { method: "PATCH", path: "/api/admin/users/:id", access: "admin", params: { id: OID_USER } },
  { method: "GET", path: "/api/admin/audit-logs", access: "admin" },
  { method: "GET", path: "/api/admin/analytics", access: "admin" },
  // ---- dev pings (role smoke routes, kept from earlier phases' tests) ----
  { method: "GET", path: "/api/candidate/ping", access: "candidate" },
  { method: "GET", path: "/api/employer/ping", access: "employer" },
  { method: "GET", path: "/api/admin/ping", access: "admin" },
];

/** Minimal JSON body for mutating routes so validation does not mask the role check. */
export const MATRIX_BODIES: Record<string, unknown> = {
  "PATCH /api/me": { fullName: "Matrix Probe" },
  "POST /api/me/onboard": { role: "candidate" },
  "POST /api/uploads/sign": { folderKind: "resume", fileName: "probe.pdf" },
  "POST /api/jobs/:id/apply": { coverNote: "Matrix probe note that is long enough." },
  "PATCH /api/employer/company": { name: "Matrix Probe Co" },
  "POST /api/employer/company": { name: "Matrix Probe Co" },
  "POST /api/employer/jobs": { title: "Matrix Probe", category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", description: "Probe description for the authorization matrix, long enough to pass validation.", requirements: "" },
  "PATCH /api/employer/jobs/:id": { title: "Matrix Probe" },
  "PATCH /api/employer/jobs/:id/status": { status: "paused" },
  "PATCH /api/employer/applications/:id/stage": { stage: "shortlisted" },
  "POST /api/employer/applications/:id/notes": { body: "Matrix probe note" },
  "PATCH /api/admin/jobs/:id/moderation": { action: "approve" },
  "POST /api/admin/jobs/bulk-approve": { ids: [OID_JOB] },
  "PATCH /api/admin/jobs/:id/feature": { isFeatured: false },
  "PATCH /api/admin/companies/:id/verify": { verified: true },
  "PATCH /api/admin/companies/:id/suspend": { suspended: false },
  "PATCH /api/admin/users/:id": { isActive: true },
};

export function matrixBody(method: string, path: string): unknown {
  return MATRIX_BODIES[`${method} ${path}`];
}

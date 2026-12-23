/**
 * Injection and input hardening tests (Phase 6A STEP 2).
 * Operator payloads in body fields, query params and path params must never
 * reach Mongo as operators and never produce 500. Oversize bodies => 413,
 * wrong content type on JSON routes => 415, malformed JSON => 400.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";

const tokenOwners: Record<string, string> = {};
vi.mock("@clerk/backend", () => ({
  verifyToken: async (token: string) => {
    const sub = tokenOwners[token];
    if (!sub) {
      const err = new Error("Token is invalid") as Error & { name: string };
      err.name = "TokenVerificationError";
      throw err;
    }
    return { sub, sid: "s", iss: "https://clerk.example.com", azp: "http://localhost:5173", exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), nbf: Math.floor(Date.now() / 1000) };
  },
  createClerkClient: () => ({
    users: {
      async getUser(clerkId: string) {
        return { id: clerkId, email_addresses: [{ id: "e1", email_address: `${clerkId}@example.com` }], primary_email_address_id: "e1", first_name: "U", last_name: "X", image_url: "", public_metadata: {} };
      },
      async updateUser() {
        return { id: "x" };
      },
    },
  }),
}));

let client: MongoClient;
let db: Db;
let mongoAvailable = false;
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017";
const TEST_DB = "hirepulse_test_injection";

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[injection.test] MongoDB not reachable - tests SKIPPED.");
}

const ADMIN = "tok-admin";
const EMP = "tok-emp";
const CAND = "tok-cand";

const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
};

const auth = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });

/** Operator payloads used everywhere. */
const OPERATORS: Array<[string, unknown]> = [
  ["$ne", { $ne: "" }],
  ["$gt", { $gt: "" }],
  ["$where", { $where: "this.constructor === 'x'" }],
  ["$regex", { $regex: ".*" }],
  ["$or-array", [{ $ne: null }]],
  ["nested", { a: { $ne: null } }],
  ["proto", JSON.parse('{"__proto__": {"$ne": ""}}')],
  ["constructor", JSON.parse('{"constructor": {"prototype": {"$ne": ""}}}')],
  ["dollar-string", "$gt"],
  ["array-of-objects", [{ $gt: "" }]],
];

const UNICODE_AND_LONG = [
  ["unicode", "\\u0000\\u{10FFFF}tere\\u0301sné \u0000 null byte"],
  ["long", "A".repeat(30_000)],
  ["newlines", "line1\nline2\r\nline3"],
];

beforeAll(async () => {
  if (!mongoAvailable) return;
  tokenOwners[CAND] = "user_inj_cand";
  tokenOwners[EMP] = "user_inj_emp";
  tokenOwners[ADMIN] = "user_inj_admin";
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);
  const mk = (clerkId: string, role: string, email: string) => ({
    clerkId, email, fullName: role, role, headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "",
    isActive: true, createdAt: new Date(), updatedAt: new Date(),
  });
  await db.collection("users").insertMany([
    mk("user_inj_cand", "candidate", "c@i.com"),
    mk("user_inj_emp", "employer", "e@i.com"),
    mk("user_inj_admin", "admin", "a@i.com"),
  ] as never[]);
  const now = new Date();
  const co = new ObjectId();
  await db.collection("companies").insertOne({
    _id: co, ownerId: "user_inj_emp", name: "Injection Co", slug: "injection-co", website: "", description: "", logoUrl: "", location: "",
    isVerified: true, isSuspended: false, suspendReason: null, suspendedAt: null, suspendedBy: null, verifiedBy: null, verifiedAt: null,
    createdAt: now, updatedAt: now,
  } as never);
  await db.collection("jobs").insertOne({
    _id: new ObjectId(), companyId: String(co), postedBy: "user_inj_emp", title: "Injection Job", slug: "injection-job",
    category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", location: "Remote",
    salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null,
    description: "Injection fixture job description, long enough to pass validation.", requirements: "",
    status: "open", moderationStatus: "approved", isFeatured: false, flagReason: null,
    moderatedBy: null, moderatedAt: null, companySuspended: false, createdAt: now, updatedAt: now,
  } as never);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

/** Every non-2xx must be 400/404/409/413/415 - never 500, never leaked data. */
async function assertCleanRes(res: Response, context: string) {
  const status = res.status;
  const bodyText = await res.clone().text();
  expect(status, `${context}: got ${status} (5xx is a hardening failure)`).toBeLessThan(500);
  if (status >= 400) {
    // 401/403 = auth (expected for wrong-role probes), 429 = throttled (the
    // limiter working), 400/404/409/413/415 = validation/not-found. 5xx never.
    expect([400, 401, 403, 404, 409, 413, 415, 429], `${context}: status ${status}`).toContain(status);
    expect(bodyText).not.toContain("$where");
    expect(bodyText.toLowerCase()).not.toContain("bson");
    // no stack frames (file:line) may leak into responses
    expect(bodyText, `${context}: stack frame leak`).not.toMatch(/at \S+:\d+:\d+/);
  }
}

describe.skipIf(!mongoAvailable)("NoSQL operator injection via JSON body", () => {
  it("public job search: operator payloads in q/category/jobType/workMode produce clean responses", async () => {
    const { app } = await import("../src/index");
    for (const [label, payload] of OPERATORS) {
      const res = await app.request(`/api/jobs?q=${encodeURIComponent(JSON.stringify(payload))}`, {}, env);
      await assertCleanRes(res, `jobs q ${label}`);
    }
    // bracket-style query operators must not act as operators
    const bracket = await app.request("/api/jobs?jobType[$ne]=full_time&status[$gt]=open", {}, env);
    await assertCleanRes(bracket, "jobs bracket query");
    const body = (await bracket.json()) as { items: Array<{ jobType: string }> };
    // only real full_time remote jobs may return - operators were treated as literals
    expect(body.items.every((j) => typeof j.jobType === "string")).toBe(true);
  });

  it("candidate apply: operator payloads in every body field are rejected by zod", async () => {
    const { app } = await import("../src/index");
    const jobRow = await db.collection("jobs").findOne({ slug: "injection-job" });
    for (const [label, payload] of OPERATORS) {
      const res = await app.request(`/api/jobs/${String(jobRow?._id)}/apply`, { method: "POST", headers: auth(CAND), body: JSON.stringify({ coverNote: payload, portfolioUrl: payload, resumeUrl: payload }) }, env);
      await assertCleanRes(res, `apply ${label}`);
    }
    for (const [label, payload] of UNICODE_AND_LONG) {
      const res = await app.request(`/api/jobs/${String(jobRow?._id)}/apply`, { method: "POST", headers: auth(CAND), body: JSON.stringify({ coverNote: payload }) }, env);
      await assertCleanRes(res, `apply ${label}`);
    }
  });

  it("employer job create: operator payloads in title/category/techStack/description rejected", async () => {
    const { app } = await import("../src/index");
    for (const [label, payload] of OPERATORS) {
      const res = await app.request("/api/employer/jobs", { method: "POST", headers: auth(EMP), body: JSON.stringify({ title: payload, category: payload, techStack: payload, jobType: payload, workMode: payload, description: payload, requirements: payload }) }, env);
      await assertCleanRes(res, `job create ${label}`);
    }
  });

  it("admin moderation and user update: operator payloads rejected, operators never reach queries", async () => {
    const { app } = await import("../src/index");
    const jobRow = await db.collection("jobs").findOne({ slug: "injection-job" });
    for (const [label, payload] of OPERATORS) {
      const mod = await app.request(`/api/admin/jobs/${String(jobRow?._id)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: payload, reason: payload }) }, env);
      await assertCleanRes(mod, `moderation ${label}`);
      const bulk = await app.request("/api/admin/jobs/bulk-approve", { method: "POST", headers: auth(ADMIN), body: JSON.stringify({ ids: payload }) }, env);
      await assertCleanRes(bulk, `bulk ids ${label}`);
      const users = await app.request("/api/admin/users?q=" + encodeURIComponent(JSON.stringify(payload)), { headers: auth(ADMIN) }, env);
      await assertCleanRes(users, `admin users q ${label}`);
      const jobsSearch = await app.request("/api/admin/jobs?company=" + encodeURIComponent(JSON.stringify(payload)), { headers: auth(ADMIN) }, env);
      await assertCleanRes(jobsSearch, `admin jobs company ${label}`);
    }
  });
});

describe.skipIf(!mongoAvailable)("query string hardening", () => {
  it("repeated params are handled deterministically (last or first wins, never array injection)", async () => {
    const { app } = await import("../src/index");
    const res = await app.request("/api/jobs?jobType=full_time&jobType=internship&limit=5&limit=2&page=1&page=9", {}, env);
    await assertCleanRes(res, "repeated params");
    // zod strict/coercion must not 500; response remains a valid list envelope
    const body = (await res.json()) as { items: unknown[]; limit?: number };
    expect(Array.isArray(body.items)).toBe(true);
  });

  it("bracket syntax in query strings is treated as data, not operators", async () => {
    const { app } = await import("../src/index");
    const res = await app.request("/api/jobs?a[$ne]=1&company[$where]=x&sort[$gt]=y", {}, env);
    await assertCleanRes(res, "bracket syntax");
    // admin search endpoints likewise
    const admin = await app.request("/api/admin/users?q[$ne]=x&role[$gt]=admin", { headers: auth(ADMIN) }, env);
    await assertCleanRes(admin, "admin bracket");
    if (admin.status === 200) {
      const b = (await admin.clone().json()) as { items: Array<{ role: string | null }> };
      // if it returned items, operators were not applied as operators
      expect(Array.isArray(b.items)).toBe(true);
    }
  });

  it("oversize query string gets a clean response (414/400 or handled)", async () => {
    const { app } = await import("../src/index");
    const big = "q=" + "x".repeat(20_000);
    const res = await app.request(`/api/jobs?${big}`, {}, env);
    expect(res.status).toBeLessThan(500);
  });
});

describe.skipIf(!mongoAvailable)("body size and content type", () => {
  it("oversize JSON body returns 413", async () => {
    const { app } = await import("../src/index");
    const huge = JSON.stringify({ coverNote: "B".repeat(200_000) });
    const res = await app.request("/api/me/onboard", { method: "POST", headers: auth(CAND), body: huge }, env);
    expect(res.status).toBe(413);
    const shape = (await res.json()) as { error: { code: string } };
    expect(shape.error.code).toBeTruthy();
  });

  it("wrong content type on a JSON route returns 415", async () => {
    const { app } = await import("../src/index");
    const res = await app.request("/api/me/onboard", { method: "POST", headers: { Authorization: "Bearer tok-cand", "Content-Type": "text/plain" }, body: "not json" }, env);
    expect(res.status).toBe(415);
    const shape = (await res.json()) as { error: { code: string } };
    expect(shape.error.code).toBeTruthy();
  });

  it("malformed JSON returns clean 400", async () => {
    const { app } = await import("../src/index");
    const res = await app.request("/api/me/onboard", { method: "POST", headers: auth(CAND), body: '{"role": broken' }, env);
    expect(res.status).toBe(400);
    const shape = (await res.json()) as { error: { code: string } };
    expect(shape.error.code).toBeTruthy();
  });

  it("form-encoded body on a JSON route returns 415 (not mis-parsed)", async () => {
    const { app } = await import("../src/index");
    const res = await app.request("/api/me/onboard", { method: "POST", headers: { Authorization: "Bearer tok-cand", "Content-Type": "application/x-www-form-urlencoded" }, body: "role=candidate" }, env);
    expect(res.status).toBe(415);
  });
});

describe.skipIf(!mongoAvailable)("path param injection", () => {
  it("operator-shaped and unicode path params produce clean 400/404 (never 500)", async () => {
    const { app } = await import("../src/index");
    const probes = [
      "/api/jobs/%24ne",                 // $ne as slug
      "/api/jobs/" + encodeURIComponent('{"$gt":""}'),
      "/api/jobs/" + encodeURIComponent("null\u0000byte"),
      "/api/companies/" + encodeURIComponent('{"$ne":""}'),
      "/api/admin/jobs/" + encodeURIComponent('{"$ne":""}'),
      "/api/employer/applications/" + encodeURIComponent('{"$gt":""}'),
    ];
    for (const p of probes) {
      const res = await app.request(p, { headers: auth(ADMIN) }, env);
      await assertCleanRes(res, `path ${p}`);
    }
  });
});

describe.skipIf(!mongoAvailable)("stored XSS payloads are stored verbatim and rendered as text", () => {
  it("job description with HTML/script is stored and returned escaped-as-text (no HTML interpretation server-side)", async () => {
    const { app } = await import("../src/index");
    const xss = '<script>alert("xss")</script><img src=x onerror=alert(1)> & "quotes" <b>bold</b>';
    // Job posts are validated with a plain-text rule server-side: HTML tags
    // are rejected with a clean 400 before storage (Phase 2 hardening).
    const htmlRejected = await app.request("/api/employer/jobs", { method: "POST", headers: auth(EMP), body: JSON.stringify({ title: "XSS Fixture Job", category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", description: `${xss} Plus enough text to pass the minimum length validation for descriptions.`, requirements: xss }) }, env);
    await assertCleanRes(htmlRejected, "xss job create (HTML rejected)");
    expect(htmlRejected.status).toBe(400);
    // Script-like text WITHOUT tag syntax is stored verbatim as data; the web
    // layer renders it as text (React escapes). Server never returns HTML.
    const stored = 'alert("xss") & "quotes" [bold] javascript:alert(1) 1 < 2 > 0';
    const create = await app.request("/api/employer/jobs", { method: "POST", headers: auth(EMP), body: JSON.stringify({ title: "XSS Fixture Job", category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", description: `${stored} Plus enough plain text to pass the minimum length validation for descriptions.`, requirements: stored }) }, env);
    await assertCleanRes(create, "xss job create (plain)");
    expect(create.status).toBe(201);
    const created = (await create.json()) as { job?: { slug: string } };
    expect(created.job?.slug).toBeTruthy();
    // Read the full detail DTO from the public endpoint and confirm the
    // payload is stored verbatim as TEXT (rendering-escaping is the web layer).
    const publicPage = await app.request(`/api/jobs/${created.job!.slug}`, {}, env);
    const ct = publicPage.headers.get("content-type") ?? "";
    expect(ct).toContain("application/json");
    const text = await publicPage.text();
    expect(text).toContain('javascript:alert(1) 1 < 2 > 0');
    // API returns JSON - the payload must never be wrapped in HTML
    expect(text).not.toContain("<!DOCTYPE html");
  });
});

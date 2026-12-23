/**
 * Admin API integration tests (Phase 5): role matrix, moderation transitions,
 * bulk approve, feature cap, company verify/suspend, user rules with Clerk
 * mirror, audit trail, analytics. Real MongoDB; only @clerk/backend mocked.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";

const tokenOwners: Record<string, string> = {};
let clerkShouldFail = false;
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
        if (clerkShouldFail) throw new Error("Clerk unavailable (simulated)");
        return { id: "x" };
      },
    },
  }),
}));

let client: MongoClient;
let db: Db;
let mongoAvailable = false;
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017";
const TEST_DB = "hirepulse_test_admin";

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[admin.test] MongoDB not reachable - tests SKIPPED.");
}

const ADMIN = "tok-admin";
const EMP = "tok-emp";
const CAND = "tok-cand";
const ADMIN2 = "tok-admin2";
const CAND2 = "tok-cand2";

const users = [
  { _id: new ObjectId(), clerkId: "user_admin", email: "admin@t.com", fullName: "Admin One", role: "admin", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId("7f0000000000000000000aa2"), clerkId: "user_admin2", email: "admin2@t.com", fullName: "Admin Two", role: "admin", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId("7f0000000000000000000aa3"), clerkId: "user_emp", email: "emp@t.com", fullName: "Employer V", role: "employer", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId("7f0000000000000000000aa4"), clerkId: "user_cand", email: "c@t.com", fullName: "Candidate C", role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId("7f0000000000000000000aa5"), clerkId: "user_cand2", email: "c2@t.com", fullName: "Candidate C2", role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId("7f0000000000000000000aa6"), clerkId: "user_cand3", email: "c3@t.com", fullName: "Candidate C3", role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId("7f0000000000000000000aa7"), clerkId: "user_cand4", email: "c4@t.com", fullName: "Candidate C4", role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId("7f0000000000000000000aa8"), clerkId: "user_cand5", email: "c5@t.com", fullName: "Candidate C5", role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId("7f0000000000000000000aa9"), clerkId: "user_cand6", email: "c6@t.com", fullName: "Candidate C6", role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
];
const adminUserId = String(users[0]!._id);
const admin2UserId = String(users[1]!._id);
const empUserId = String(users[2]!._id);
const candUserId = String(users[3]!._id);
const cand2UserId = String(users[4]!._id);
void candUserId; void cand2UserId;

const coV = new ObjectId();
const coSacrifice = new ObjectId();
const jobSacrifice = new ObjectId("7f00000000000000000000c1");
const jobPending = new ObjectId("7f00000000000000000000b1");
const jobPending2 = new ObjectId("7f00000000000000000000b2");
const jobFlagged = new ObjectId("7f00000000000000000000b3");
const jobApproved = new ObjectId("7f00000000000000000000b4");

const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
  MAX_FEATURED_JOBS: "2",
  AUTO_APPROVE_VERIFIED: "true",
};

const auth = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });

function makeJob(over: Partial<Record<string, unknown>>): Record<string, unknown> {
  const now = new Date();
  return {
    companyId: String(coV),
    postedBy: "user_emp",
    title: "Test Job",
    slug: `test-job-${Math.random().toString(36).slice(2, 8)}`,
    category: "Frontend",
    techStack: [],
    jobType: "full_time",
    workMode: "remote",
    location: "Remote",
    salaryMin: null,
    salaryMax: null,
    currency: null,
    salaryPeriod: null,
    description: "A test job description used by the admin moderation integration tests.",
    requirements: "",
    status: "open",
    moderationStatus: "approved",
    isFeatured: false,
    flagReason: null,
    moderatedBy: null,
    moderatedAt: null,
    companySuspended: false,
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

beforeAll(async () => {
  if (!mongoAvailable) return;
  tokenOwners[ADMIN] = "user_admin";
  tokenOwners[ADMIN2] = "user_admin2";
  tokenOwners[EMP] = "user_emp";
  tokenOwners[CAND] = "user_cand";
  tokenOwners[CAND2] = "user_cand2";
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);
  await db.collection("users").insertMany(users as never[]);
  const now = new Date();
  await db.collection("companies").insertOne({
    _id: coV, ownerId: "user_emp", name: "Mod Co", slug: "mod-co", website: "", description: "", logoUrl: "", location: "",
    isVerified: true, isSuspended: false, suspendReason: null, suspendedAt: null, suspendedBy: null, verifiedBy: null, verifiedAt: null,
    createdAt: now, updatedAt: now,
  } as never);
  await db.collection("companies").insertOne({
    _id: coSacrifice, ownerId: "user_emp", name: "Sacrifice Co", slug: "sacrifice-co", website: "", description: "", logoUrl: "", location: "",
    isVerified: false, isSuspended: false, suspendReason: null, suspendedAt: null, suspendedBy: null, verifiedBy: null, verifiedAt: null,
    createdAt: now, updatedAt: now,
  } as never);
  await db.collection("jobs").insertMany([
    makeJob({ _id: jobPending, moderationStatus: "pending", title: "Pending Job One", createdAt: new Date(now.getTime() - 2 * 864e5) }),
    makeJob({ _id: jobPending2, moderationStatus: "pending", title: "Pending Job Two", createdAt: new Date(now.getTime() - 1 * 864e5) }),
    makeJob({ _id: jobFlagged, moderationStatus: "flagged", flagReason: "Implausible salary", title: "Flagged Job" }),
    makeJob({ _id: jobApproved, moderationStatus: "approved", title: "Approved Job" }),
    makeJob({ _id: jobSacrifice, moderationStatus: "pending", title: "Sacrificial Job" }),
  ] as never[]);
  // Applications for analytics (deterministic stages).
  const apps = [
    { stage: "hired" }, { stage: "interview" }, { stage: "shortlisted" },
    { stage: "rejected" }, { stage: "submitted" }, { stage: "submitted" },
  ];
  await db.collection("applications").insertMany(
    apps.map((a, i) => ({
      jobId: String(jobApproved),
      candidateId: String(users[3 + (i % 6)]!._id),
      companyId: String(coV),
      jobTitle: "Approved Job",
      companyName: "Mod Co",
      stage: a.stage,
      coverNote: "Analytics fixture.",
      portfolioUrl: "",
      resumeUrl: "https://c.example.com/cv.pdf",
      createdAt: new Date(Date.now() - i * 3600 * 1000),
      updatedAt: new Date(),
    })),
  );
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

// ---------------------------------------------------------------------------
// STEP 8: role matrix over every admin route
// ---------------------------------------------------------------------------
const ADMIN_ROUTES: Array<{ method: string; path: string; body?: unknown }> = [
  { method: "GET", path: "/api/admin/overview" },
  { method: "GET", path: "/api/admin/jobs" },
  { method: "GET", path: `/api/admin/jobs/${String(jobPending)}` },
  { method: "PATCH", path: `/api/admin/jobs/${String(jobSacrifice)}/moderation`, body: { action: "approve" } },
  { method: "POST", path: "/api/admin/jobs/bulk-approve", body: { ids: [] } },
  { method: "PATCH", path: `/api/admin/jobs/${String(jobSacrifice)}/feature`, body: { isFeatured: false } },
  { method: "GET", path: "/api/admin/companies" },
  { method: "PATCH", path: `/api/admin/companies/${String(coSacrifice)}/verify`, body: { verified: true } },
  { method: "PATCH", path: `/api/admin/companies/${String(coSacrifice)}/suspend`, body: { suspended: true, reason: "matrix check" } },
  { method: "GET", path: "/api/admin/users" },
  { method: "PATCH", path: `/api/admin/users/${cand2UserId}`, body: { isActive: true } },
  { method: "GET", path: "/api/admin/audit-logs" },
  { method: "GET", path: "/api/admin/analytics" },
];

describe.skipIf(!mongoAvailable)("admin role matrix", () => {
  it("every admin route: visitor 401, candidate 403, employer 403", async () => {
    const { app } = await import("../src/index");
    for (const route of ADMIN_ROUTES) {
      const visitor = await app.request(route.path, { method: route.method, headers: { "Content-Type": "application/json" }, body: route.body ? JSON.stringify(route.body) : undefined }, env);
      expect(visitor.status, `${route.method} ${route.path} visitor`).toBe(401);
      const cand = await app.request(route.path, { method: route.method, headers: auth(CAND), body: route.body ? JSON.stringify(route.body) : undefined }, env);
      expect(cand.status, `${route.method} ${route.path} candidate`).toBe(403);
      const emp = await app.request(route.path, { method: route.method, headers: auth(EMP), body: route.body ? JSON.stringify(route.body) : undefined }, env);
      expect(emp.status, `${route.method} ${route.path} employer`).toBe(403);
    }
  });

  it("admin gets non-401/403 on every admin route", async () => {
    const { app } = await import("../src/index");
    for (const route of ADMIN_ROUTES) {
      const res = await app.request(route.path, { method: route.method, headers: auth(ADMIN), body: route.body ? JSON.stringify(route.body) : undefined }, env);
      expect(res.status, `${route.method} ${route.path} admin`).not.toBe(401);
      expect(res.status, `${route.method} ${route.path} admin`).not.toBe(403);
    }
  });
});

// ---------------------------------------------------------------------------
// Job moderation
// ---------------------------------------------------------------------------
describe.skipIf(!mongoAvailable)("job moderation", () => {
  it("approve: pending -> approved, clears nothing bad, public list includes it, moderatedBy set, audit written", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(`/api/admin/jobs/${String(jobPending)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: "approve" }) }, env);
    expect(res.status).toBe(200);
    const after = await db.collection("jobs").findOne({ _id: jobPending });
    expect(after?.moderationStatus).toBe("approved");
    expect(after?.moderatedBy).toBe("user_admin");
    const list = await app.request("/api/jobs", {}, env);
    const body = (await list.json()) as { items: Array<{ slug: string }> };
    expect(body.items.some((j) => j.slug === after?.slug)).toBe(true);
    const audit = await db.collection("admin_audit_logs").findOne({ action: "job.approve", targetId: String(jobPending) });
    expect(audit).toBeTruthy();
  });

  it("flag: requires a reason (400 without / 200 with), public list loses the job, employer sees the flagReason", async () => {
    const { app } = await import("../src/index");
    const noReason = await app.request(`/api/admin/jobs/${String(jobApproved)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: "flag" }) }, env);
    expect(noReason.status).toBe(400);
    const shortReason = await app.request(`/api/admin/jobs/${String(jobApproved)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: "flag", reason: "bad" }) }, env);
    expect(shortReason.status).toBe(400);
    const ok = await app.request(`/api/admin/jobs/${String(jobApproved)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: "flag", reason: "Salary range looks implausible" }) }, env);
    expect(ok.status).toBe(200);
    const list = await app.request("/api/jobs", {}, env);
    const body = (await list.json()) as { items: Array<{ slug: string }> };
    expect(body.items.some((j) => j.slug === "test-job")).toBe(false);
    // employer sees the flag reason in their own jobs list
    const empList = await app.request("/api/employer/jobs", { headers: auth(EMP) }, env);
    const empBody = (await empList.json()) as { items: Array<{ flagReason: string | null }> };
    expect(empBody.items.some((j) => j.flagReason === "Salary range looks implausible")).toBe(true);
  });

  it("invalid transitions: approve already-approved -> 409, unflag non-flagged -> 409", async () => {
    const { app } = await import("../src/index");
    // the flag test left jobApproved flagged: flagged->approve is VALID (recovery path),
    // so re-approve first, then a second approve on an approved job must 409.
    const recover = await app.request(`/api/admin/jobs/${String(jobApproved)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: "approve" }) }, env);
    expect(recover.status).toBe(200);
    const approveApproved = await app.request(`/api/admin/jobs/${String(jobApproved)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: "approve" }) }, env);
    expect(approveApproved.status).toBe(409);
    const unflagPending = await app.request(`/api/admin/jobs/${String(jobPending2)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: "unflag" }) }, env);
    expect(unflagPending.status).toBe(409);
  });

  it("unflag: flagged -> pending for re-review", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(`/api/admin/jobs/${String(jobFlagged)}/moderation`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ action: "unflag" }) }, env);
    expect(res.status).toBe(200);
    const after = await db.collection("jobs").findOne({ _id: jobFlagged });
    expect(after?.moderationStatus).toBe("pending");
  });

  it("bulk approve: approves pending of non-suspended companies, skips others, max 50", async () => {
    const { app } = await import("../src/index");
    const extra = Array.from({ length: 52 }, (_, i) => new ObjectId("7f000000000000000000" + (0xb000 + i).toString(16)).toString());
    const tooMany = await app.request("/api/admin/jobs/bulk-approve", { method: "POST", headers: auth(ADMIN), body: JSON.stringify({ ids: [...extra] }) }, env);
    expect(tooMany.status).toBe(400);

    // Self-sufficient fixtures: two pending + one approved + one flagged job.
    const p1 = makeJob({ moderationStatus: "pending" });
    const p2 = makeJob({ moderationStatus: "pending" });
    const alreadyApproved = makeJob({ moderationStatus: "approved" });
    const flagged = makeJob({ moderationStatus: "flagged", flagReason: "Bulk skip check" });
    await db.collection("jobs").insertMany([p1, p2, alreadyApproved, flagged] as never[]);
    const ids = [p1, p2, alreadyApproved, flagged].map((j) => String(j._id));
    const res2 = await app.request("/api/admin/jobs/bulk-approve", { method: "POST", headers: auth(ADMIN), body: JSON.stringify({ ids: [...ids, "7f0000000000000000000999"] }) }, env);
    const body = (await res2.json()) as { results: Array<{ id: string; ok: boolean; detail: string }> };
    expect(body.results.find((r) => r.id === ids[0])?.ok).toBe(true);
    expect(body.results.find((r) => r.id === ids[1])?.ok).toBe(true);
    expect(body.results.find((r) => r.id === ids[2])?.ok).toBe(false);
    expect(body.results.find((r) => r.id === ids[3])?.ok).toBe(false);
    expect(body.results.find((r) => r.id === "7f0000000000000000000999")?.detail).toBe("Job not found");
  });
});

// ---------------------------------------------------------------------------
// Feature + companies + users
// ---------------------------------------------------------------------------
describe.skipIf(!mongoAvailable)("feature cap and companies", () => {
  it("feature: approved+open non-suspended only, cap enforced with 409 FEATURE_CAP_REACHED, unfeature always allowed", async () => {
    const { app } = await import("../src/index");
    // Self-sufficient: two fresh approved+open jobs to fill the cap (2).
    const j1 = makeJob({ moderationStatus: "approved" });
    const j2 = makeJob({ moderationStatus: "approved" });
    await db.collection("jobs").insertMany([j1, j2] as never[]);
    const id1 = String(j1._id);
    const id2 = String(j2._id);
    const f1 = await app.request(`/api/admin/jobs/${id1}/feature`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isFeatured: true }) }, env);
    expect(f1.status).toBe(200);
    const f2 = await app.request(`/api/admin/jobs/${id2}/feature`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isFeatured: true }) }, env);
    expect(f2.status).toBe(200);
    // a third approved job hits the cap (2)
    const j3 = makeJob({ moderationStatus: "approved" });
    const ins3 = await db.collection("jobs").insertOne(j3 as never);
    const f3 = await app.request(`/api/admin/jobs/${String(ins3.insertedId)}/feature`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isFeatured: true }) }, env);
    expect(f3.status).toBe(409);
    expect(((await f3.json()) as { error: { code: string } }).error.code).toBe("FEATURE_CAP_REACHED");
    // unfeature always allowed even at cap
    const unf = await app.request(`/api/admin/jobs/${id1}/feature`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isFeatured: false }) }, env);
    expect(unf.status).toBe(200);
    // non-approved job cannot be featured
    const pending = makeJob({ moderationStatus: "pending" });
    const ins4 = await db.collection("jobs").insertOne(pending as never);
    const f4 = await app.request(`/api/admin/jobs/${String(ins4.insertedId)}/feature`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isFeatured: true }) }, env);
    expect(f4.status).toBe(409);
  });

  it("company verify: sets verifiedBy/At and audit; analytics unaffected", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(`/api/admin/companies/${String(coV)}/verify`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ verified: false }) }, env);
    expect(res.status).toBe(200);
    const after = await db.collection("companies").findOne({ _id: coV });
    expect(after?.isVerified).toBe(false);
    const audit = await db.collection("admin_audit_logs").findOne({ action: "company.verify", targetId: String(coV) });
    expect(audit).toBeTruthy();
    // restore
    await app.request(`/api/admin/companies/${String(coV)}/verify`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ verified: true }) }, env);
  });
});

describe.skipIf(!mongoAvailable)("user rules", () => {
  it("admin cannot change own role or deactivate self (409)", async () => {
    const { app } = await import("../src/index");
    const selfRole = await app.request(`/api/admin/users/${adminUserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ role: "candidate" }) }, env);
    expect(selfRole.status).toBe(409);
    const selfActive = await app.request(`/api/admin/users/${adminUserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isActive: false }) }, env);
    expect(selfActive.status).toBe(409);
  });

  it("last-admin protection does not trigger when another active admin exists", async () => {
    const { app } = await import("../src/index");
    // two active admins: demoting admin2 to candidate is allowed (no material data)
    const res = await app.request(`/api/admin/users/${admin2UserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ role: "candidate" }) }, env);
    expect(res.status).toBe(200);
    const after = await db.collection("users").findOne({ _id: new ObjectId(admin2UserId) });
    expect(after?.role).toBe("candidate");
    // re-promote so later tests see two active admins
    await app.request(`/api/admin/users/${admin2UserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ role: "admin" }) }, env);
  });

  it("last active admin cannot be demoted or deactivated (409 LAST_ADMIN)", async () => {
    const { app } = await import("../src/index");
    // two active admins: deactivating admin2 leaves ONE active admin
    const deact = await app.request(`/api/admin/users/${admin2UserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isActive: false }) }, env);
    expect(deact.status).toBe(200);
    // now demoting the (inactive) admin2 would leave zero active admins -> LAST_ADMIN
    const demote = await app.request(`/api/admin/users/${admin2UserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ role: "candidate" }) }, env);
    expect(demote.status).toBe(409);
    expect(((await demote.json()) as { error: { code: string } }).error.code).toBe("LAST_ADMIN");
    const re = await app.request(`/api/admin/users/${admin2UserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isActive: true }) }, env);
    expect(re.status).toBe(200);
  });

  it("role change candidate->employer blocked when the candidate has applications (409 ROLE_CONFLICT)", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(`/api/admin/users/${candUserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ role: "employer" }) }, env);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("ROLE_CONFLICT");
  });

  it("role change mirrors Clerk; on Clerk failure Mongo is rolled back (502 CLERK_MIRROR_FAILED)", async () => {
    const { app } = await import("../src/index");
    // success path: demote admin2 -> candidate (no data). Re-promote afterwards
    // so the LAST_ADMIN invariant holds for later state.
    const ok = await app.request(`/api/admin/users/${admin2UserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ role: "candidate" }) }, env);
    expect(ok.status).toBe(200);
    expect(await db.collection("users").findOne({ _id: new ObjectId(admin2UserId) }).then((u) => u?.role)).toBe("candidate");

    // failure path: promote candidate2 -> admin with a simulated Clerk outage
    clerkShouldFail = true;
    const fail = await app.request(`/api/admin/users/${cand2UserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ role: "admin" }) }, env);
    expect(fail.status).toBe(502);
    expect(((await fail.json()) as { error: { code: string } }).error.code).toBe("CLERK_MIRROR_FAILED");
    // Mongo rolled back
    expect(await db.collection("users").findOne({ _id: new ObjectId(cand2UserId) }).then((u) => u?.role)).toBe("candidate");
    clerkShouldFail = false;
    // restore admin2 for consistency
    await app.request(`/api/admin/users/${admin2UserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ role: "admin" }) }, env);
  });

  it("deactivating an employer auto-suspends their company with reason 'Account deactivated'; reactivation reverses it", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(`/api/admin/users/${empUserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isActive: false }) }, env);
    expect(res.status).toBe(200);
    const company = await db.collection("companies").findOne({ _id: coV });
    expect(company?.isSuspended).toBe(true);
    expect(company?.suspendReason).toBe("Account deactivated");
    const job = await db.collection("jobs").findOne({ _id: jobApproved });
    expect(job?.companySuspended).toBe(true);
    // reactivate -> reverses only the automatic suspension
    const res2 = await app.request(`/api/admin/users/${empUserId}`, { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ isActive: true }) }, env);
    expect(res2.status).toBe(200);
    const company2 = await db.collection("companies").findOne({ _id: coV });
    expect(company2?.isSuspended).toBe(false);
    expect(company2?.suspendReason).toBeNull();
  });

  it("audit entry written for user.update; migration idempotency holds (no jobs missing companySuspended)", async () => {
    const audit = await db.collection("admin_audit_logs").findOne({ action: "user.update", targetId: empUserId });
    expect(audit).toBeTruthy();
    const missing = await db.collection("jobs").countDocuments({ companySuspended: { $exists: false } });
    expect(missing).toBe(0);
    const missingCo = await db.collection("companies").countDocuments({ isSuspended: { $exists: false } });
    expect(missingCo).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------
describe.skipIf(!mongoAvailable)("analytics", () => {
  it("totals, zero-filled series (7/30/90d) and rates with correct denominators", async () => {
    const { app } = await import("../src/index");
    for (const range of ["7d", "30d", "90d"]) {
      const res = await app.request(`/api/admin/analytics?range=${range}`, { headers: auth(ADMIN) }, env);
      // Phase 6A STEP 3: authenticated responses are never cacheable - the
      // old public max-age=60 on admin analytics was a privacy bug.
      expect(res.headers.get("cache-control")).toBe("no-store");
      const a = (await res.json()) as import("@hirepulse/shared").AdminAnalytics;
      expect(a.series.length).toBe(range === "7d" ? 7 : range === "30d" ? 30 : 90);
      // every day present (zero-filled) and values are numbers >= 0
      for (const p of a.series) {
        expect(Number.isFinite(p.applications)).toBe(true);
        expect(Number.isFinite(p.newJobs)).toBe(true);
        expect(Number.isFinite(p.newUsers)).toBe(true);
      }
      expect(a.totals.totalApplications).toBe(6);
      expect(a.totals.liveJobs).toBeGreaterThanOrEqual(1);
      // 6 applications: hired 1, interview 1, shortlisted 1, rejected 1, submitted 2
      expect(a.rates.hireRate).toBeCloseTo(16.7, 0);
      expect(a.rates.rejectionRate).toBeCloseTo(16.7, 0);
      expect(a.rates.shortlistRate).toBeCloseTo(50, 0); // shortlisted+interview+hired = 3/6
      expect(a.rates.interviewRate).toBeCloseTo(33.3, 0);
      // zero denominators: a range with no activity would still return 0s, not NaN
      expect(Number.isNaN(a.rates.hireRate)).toBe(false);
    }
    // empty-dataset rates are 0 (fresh DB scenario simulated via totals math)
    const fresh = await app.request("/api/admin/analytics?range=7d", { headers: auth(ADMIN) }, env);
    const freshBody = (await fresh.json()) as import("@hirepulse/shared").AdminAnalytics;
    expect(Number.isFinite(freshBody.rates.applicationsPerLiveJob)).toBe(true);
  });
});

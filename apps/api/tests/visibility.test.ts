/**
 * Visibility rules (Phase 5 STEP 4): suspended companies are hidden from
 * public surfaces, employer writes are blocked with COMPANY_SUSPENDED, and
 * candidate applications remain readable. Also: audit logs are read-only.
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
    },
  }),
}));

let client: MongoClient;
let db: Db;
let mongoAvailable = false;
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017";
const TEST_DB = "hirepulse_test_vis";

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[visibility.test] MongoDB not reachable - tests SKIPPED.");
}

const ADMIN = "tok-admin";
const EMP_V = "tok-emp-v";
const EMP_S = "tok-emp-s";
const CAND = "tok-cand";

const users = [
  { _id: new ObjectId(), clerkId: "user_admin", email: "admin@t.com", fullName: "Admin", role: "admin", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId(), clerkId: "user_emp_v", email: "v@t.com", fullName: "Employer V", role: "employer", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId(), clerkId: "user_emp_s", email: "s@t.com", fullName: "Employer S", role: "employer", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId(), clerkId: "user_cand", email: "c@t.com", fullName: "Candidate C", role: "candidate", headline: "Dev", skills: ["React"], experienceSummary: "Summary", portfolioUrl: "https://c.example.com", resumeUrl: "https://c.example.com/cv.pdf", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
];
const candUserId = String(users[3]!._id);
const coV = new ObjectId();
const coS = new ObjectId();
const jobLive = new ObjectId();
const jobSuspended = new ObjectId();

const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
  AUTO_APPROVE_VERIFIED: "true",
};

const auth = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });

beforeAll(async () => {
  if (!mongoAvailable) return;
  tokenOwners[ADMIN] = "user_admin";
  tokenOwners[EMP_V] = "user_emp_v";
  tokenOwners[EMP_S] = "user_emp_s";
  tokenOwners[CAND] = "user_cand";
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);
  await db.collection("users").insertMany(users as never[]);
  const now = new Date();
  await db.collection("companies").insertMany([
    { _id: coV, ownerId: "user_emp_v", name: "Visible Co", slug: "visible-co", website: "", description: "", logoUrl: "", location: "", isVerified: true, isSuspended: false, suspendReason: null, suspendedAt: null, suspendedBy: null, verifiedBy: null, verifiedAt: null, createdAt: now, updatedAt: now },
    { _id: coS, ownerId: "user_emp_s", name: "Susp Co", slug: "susp-co", website: "", description: "", logoUrl: "", location: "", isVerified: true, isSuspended: true, suspendReason: "Posted misleading ads", suspendedAt: now, suspendedBy: "user_admin", verifiedBy: null, verifiedAt: null, createdAt: now, updatedAt: now },
  ] as never[]);
  await db.collection("jobs").insertMany([
    { _id: jobLive, companyId: String(coV), postedBy: "user_emp_v", title: "Live Frontend Engineer", slug: "live-frontend", category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", location: "Remote", salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null, description: "A live job that stays visible for the whole test run.", requirements: "", status: "open", moderationStatus: "approved", isFeatured: false, flagReason: null, moderatedBy: "user_admin", moderatedAt: now, companySuspended: false, createdAt: now, updatedAt: now },
    { _id: jobSuspended, companyId: String(coS), postedBy: "user_emp_s", title: "Hidden ML Engineer", slug: "hidden-ml", category: "Data", techStack: [], jobType: "full_time", workMode: "remote", location: "Remote", salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null, description: "A job of a suspended company that must be invisible publicly.", requirements: "", status: "open", moderationStatus: "approved", isFeatured: false, flagReason: null, moderatedBy: "user_admin", moderatedAt: now, companySuspended: true, createdAt: now, updatedAt: now },
  ] as never[]);
  // Candidate has an EXISTING application to the suspended company's job.
  await db.collection("applications").insertOne({
    jobId: String(jobSuspended),
    candidateId: candUserId,
    companyId: String(coS),
    jobTitle: "Hidden ML Engineer",
    companyName: "Susp Co",
    stage: "submitted",
    coverNote: "Existing application that must survive suspension.",
    portfolioUrl: "",
    resumeUrl: "https://c.example.com/cv.pdf",
    createdAt: now,
    updatedAt: now,
  } as never);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

describe.skipIf(!mongoAvailable)("visibility rules (suspended company)", () => {
  it("public list excludes suspended-company jobs", async () => {
    const { app } = await import("../src/index");
    const res = await app.request("/api/jobs", {}, env);
    const body = (await res.json()) as { items: Array<{ slug: string }> };
    expect(body.items.some((j) => j.slug === "live-frontend")).toBe(true);
    expect(body.items.some((j) => j.slug === "hidden-ml")).toBe(false);
  });

  it("public job detail of a suspended company is 404 (id and slug)", async () => {
    const { app } = await import("../src/index");
    expect((await app.request(`/api/jobs/${String(jobSuspended)}`, {}, env)).status).toBe(404);
    expect((await app.request("/api/jobs/hidden-ml", {}, env)).status).toBe(404);
    expect((await app.request("/api/jobs/live-frontend", {}, env)).status).toBe(200);
  });

  it("public company page of a suspended company is 404", async () => {
    const { app } = await import("../src/index");
    expect((await app.request("/api/companies/susp-co", {}, env)).status).toBe(404);
    expect((await app.request("/api/companies/visible-co", {}, env)).status).toBe(200);
  });

  it("applying to a suspended company's job is 404; candidate keeps existing applications", async () => {
    const { app } = await import("../src/index");
    const apply = await app.request(`/api/jobs/${String(jobSuspended)}/apply`, { method: "POST", headers: auth(CAND), body: JSON.stringify({ coverNote: "Trying to apply to a suspended company job with a long enough note." }) }, env);
    expect(apply.status).toBe(404);
    const mine = await app.request("/api/applications/mine", { headers: auth(CAND) }, env);
    const mineBody = (await mine.json()) as { items: Array<{ stage: string }> };
    expect(mineBody.items.length).toBe(1); // existing application still readable
  });

  it("suspended employer can read but every write returns 403 COMPANY_SUSPENDED with the reason", async () => {
    const { app } = await import("../src/index");
    const reads = await Promise.all([
      app.request("/api/employer/company", { headers: auth(EMP_S) }, env),
      app.request("/api/employer/jobs", { headers: auth(EMP_S) }, env),
      app.request(`/api/employer/jobs/${String(jobSuspended)}/applications`, { headers: auth(EMP_S) }, env),
    ]);
    for (const r of reads) expect(r.status).toBe(200);

    const writes = [
      app.request("/api/employer/company", { method: "PATCH", headers: auth(EMP_S), body: JSON.stringify({ name: "New Name" }) }, env),
      app.request("/api/employer/jobs", { method: "POST", headers: auth(EMP_S), body: JSON.stringify({ title: "Should Not Work", category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", description: "This job must never be created because the company is suspended.", requirements: "" }) }, env),
      app.request(`/api/employer/jobs/${String(jobSuspended)}`, { method: "PATCH", headers: auth(EMP_S), body: JSON.stringify({ title: "Edited Title", category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", description: "This edit must never land because the company is suspended.", requirements: "" }) }, env),
      app.request(`/api/employer/jobs/${String(jobSuspended)}/status`, { method: "PATCH", headers: auth(EMP_S), body: JSON.stringify({ status: "paused" }) }, env),
    ];
    for (const w of writes) {
      const res = await w;
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: { code: string; message: string; details: { reason: string } } };
      expect(body.error.code).toBe("COMPANY_SUSPENDED");
      expect(body.error.details.reason).toContain("misleading");
    }
  });

  it("audit logs are read-only: PATCH/DELETE are 404, admin GET works", async () => {
    const { app } = await import("../src/index");
    const list = await app.request("/api/admin/audit-logs", { headers: auth(ADMIN) }, env);
    expect(list.status).toBe(200);
    const patch = await app.request("/api/admin/audit-logs/whatever", { method: "PATCH", headers: auth(ADMIN), body: JSON.stringify({ summary: "tampered" }) }, env);
    expect(patch.status).toBe(404);
    const del = await app.request("/api/admin/audit-logs/whatever", { method: "DELETE", headers: auth(ADMIN) }, env);
    expect(del.status).toBe(404);
  });
});

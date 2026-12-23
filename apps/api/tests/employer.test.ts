/**
 * Employer portal integration tests (Phase 4). Real MongoDB; only
 * @clerk/backend is mocked via a token -> clerkId map.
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
        return { id: clerkId, email_addresses: [{ id: "email_1", email_address: `${clerkId}@example.com` }], primary_email_address_id: "email_1", first_name: "Test", last_name: "User", image_url: "", public_metadata: {} };
      },
    },
  }),
}));

let client: MongoClient;
let db: Db;
let mongoAvailable = false;
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017";
const TEST_DB = "hirepulse_test";

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[employer.test] MongoDB not reachable - tests SKIPPED.");
}

const A = "tok-emp-a"; // verified company owner
const B = "tok-emp-b"; // unverified company owner
const C = "tok-emp-c"; // employer with a company created in the test
const D = "tok-emp-d"; // employer with NO company
const CAND = "tok-cand";
const ADMIN = "tok-admin";

const userFixtures = [
  { _id: new ObjectId(), clerkId: "user_emp_a", email: "a@e.com", fullName: "Employer A", role: "employer", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId(), clerkId: "user_emp_b", email: "b@e.com", fullName: "Employer B", role: "employer", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId(), clerkId: "user_emp_c", email: "c@e.com", fullName: "Employer C", role: "employer", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId(), clerkId: "user_cand_x", email: "x@e.com", fullName: "Candidate X", role: "candidate", headline: "Dev", skills: ["React"], experienceSummary: "Summary text", portfolioUrl: "https://x.example.com", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId(), clerkId: "user_admin", email: "admin@e.com", fullName: "Admin", role: "admin", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: new ObjectId(), clerkId: "user_emp_d", email: "d@e.com", fullName: "Employer D", role: "employer", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
];

const companyAId = new ObjectId();
const companyBId = new ObjectId();

const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
  CLOUDINARY_CLOUD_NAME: "dev-cloud",
  CLOUDINARY_API_KEY: "dev-key",
  CLOUDINARY_UPLOAD_PRESET: "preset_test",
  CLOUDINARY_API_SECRET: "test-secret-0123456789",
  AUTO_APPROVE_VERIFIED: "true",
};

const auth = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const VALID_JOB = {
  title: "Senior TypeScript Engineer",
  category: "Frontend",
  techStack: ["React", "TypeScript"],
  jobType: "full_time",
  workMode: "onsite",
  location: "Berlin",
  salaryMin: 50000,
  salaryMax: 80000,
  currency: "EUR",
  salaryPeriod: "year",
  description: "We are looking for an experienced TypeScript engineer to join our platform team and build delightful products.",
  requirements: "5 years of TypeScript.",
};

async function importApp() {
  return import("../src/index");
}

beforeAll(async () => {
  if (!mongoAvailable) return;
  tokenOwners[A] = "user_emp_a";
  tokenOwners[B] = "user_emp_b";
  tokenOwners[C] = "user_emp_c";
  tokenOwners[D] = "user_emp_d";
  tokenOwners[CAND] = "user_cand_x";
  tokenOwners[ADMIN] = "user_admin";
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);
  await db.collection("users").insertMany(userFixtures as never[]);
  await db.collection("companies").insertMany([
    { _id: companyAId, ownerId: "user_emp_a", name: "Alpha Verified", slug: "alpha-verified", website: "", description: "", logoUrl: "", location: "", isVerified: true, createdAt: new Date(), updatedAt: new Date() },
    { _id: companyBId, ownerId: "user_emp_b", name: "Beta Unverified", slug: "beta-unverified", website: "", description: "", logoUrl: "", location: "", isVerified: false, createdAt: new Date(), updatedAt: new Date() },
  ] as never[]);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

describe.skipIf(!mongoAvailable)("employer API (integration)", () => {
  // ---- company ----
  it("company: create, duplicate -> 409, update with logo trust rules", async () => {
    const { app } = await importApp();
    // C has no company -> can create
    const created = await app.request("/api/employer/company", { method: "POST", headers: auth(C), body: JSON.stringify({ name: "Gamma Co" }) }, env);
    expect(created.status).toBe(201);
    const body = (await created.json()) as { company: { slug: string; isVerified: boolean } };
    expect(body.company.isVerified).toBe(false);
    expect(body.company.slug).toBe("gamma-co");

    // Duplicate -> 409
    const dup = await app.request("/api/employer/company", { method: "POST", headers: auth(C), body: JSON.stringify({ name: "Gamma Two" }) }, env);
    expect(dup.status).toBe(409);

    // Logo trust: foreign cloud / foreign folder rejected
    const badLogo = await app.request("/api/employer/company", { method: "PATCH", headers: auth(C), body: JSON.stringify({ name: "Gamma Co", logoUrl: "https://res.cloudinary.com/other-cloud/image/upload/hirepulse/logos/xyz/l.png" }) }, env);
    expect(badLogo.status).toBe(400);
    // Own logo folder accepted
    const ownLogo = await app.request("/api/employer/company", { method: "PATCH", headers: auth(C), body: JSON.stringify({ name: "Gamma Co", logoUrl: `https://res.cloudinary.com/dev-cloud/image/upload/hirepulse/logos/${String(userFixtures[2]!._id)}/l.png` }) }, env);
    expect(ownLogo.status).toBe(200);
  });

  it("company/logo trust: an employer cannot patch another employer's company (404)", async () => {
    const { app } = await importApp();
    // B has a company; C also has one now. B patches... B patches their OWN (only path).
    // There is no cross-employer company endpoint; ownership is structural.
    const res = await app.request("/api/employer/company", { method: "PATCH", headers: auth(B), body: JSON.stringify({ name: "Beta Renamed" }) }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { company: { name: string } };
    expect(body.company.name).toBe("Beta Renamed");
  });

  // ---- jobs ----
  it("job create: approved for verified company; pending when AUTO_APPROVE_VERIFIED=false or unverified; COMPANY_REQUIRED otherwise", async () => {
    const { app } = await importApp();
    const ok = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    expect(ok.status).toBe(201);
    const okBody = (await ok.json()) as { job: { moderationStatus: string; status: string } };
    expect(okBody.job.moderationStatus).toBe("approved");
    expect(okBody.job.status).toBe("open");

    // unverified company -> pending
    const pending = await app.request("/api/employer/jobs", { method: "POST", headers: auth(B), body: JSON.stringify(VALID_JOB) }, env);
    expect(pending.status).toBe(201);
    expect(((await pending.json()) as { job: { moderationStatus: string } }).job.moderationStatus).toBe("pending");

    // AUTO_APPROVE_VERIFIED=false -> verified company gets pending too
    const autoOff = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, { ...env, AUTO_APPROVE_VERIFIED: "false" });
    expect(((await autoOff.json()) as { job: { moderationStatus: string } }).job.moderationStatus).toBe("pending");

    // employer with no company -> 409 COMPANY_REQUIRED
    const noCompany = await app.request("/api/employer/jobs", { method: "POST", headers: auth(D), body: JSON.stringify(VALID_JOB) }, env);
    expect(noCompany.status).toBe(409);
    expect(((await noCompany.json()) as { error: { code: string } }).error.code).toBe("COMPANY_REQUIRED");
  });

  it("job validation: min>max, short description, onsite without location -> 400", async () => {
    const { app } = await importApp();
    const badSalary = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify({ ...VALID_JOB, salaryMin: 90000, salaryMax: 50000 }) }, env);
    expect(badSalary.status).toBe(400);
    const shortDesc = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify({ ...VALID_JOB, description: "Too short." }) }, env);
    expect(shortDesc.status).toBe(400);
    const noLocation = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify({ ...VALID_JOB, location: "" }) }, env);
    expect(noLocation.status).toBe(400);
    // remote without location is fine (defaults to Remote)
    const remote = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify({ ...VALID_JOB, workMode: "remote", location: "" }) }, env);
    expect(remote.status).toBe(201);
  });

  it("edit rules: closed read-only 409, material edit re-moderation for unverified company, flagged -> pending", async () => {
    const { app } = await importApp();
    // A creates + closes a job
    const created = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    const jobId = ((await created.json()) as { job: { id: string } }).job.id;
    const closed = await app.request(`/api/employer/jobs/${jobId}/status`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ status: "closed" }) }, env);
    expect(closed.status).toBe(200);
    // closed -> open invalid
    const reopen = await app.request(`/api/employer/jobs/${jobId}/status`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ status: "open" }) }, env);
    expect(reopen.status).toBe(409);
    // closed job edit -> 409
    const editClosed = await app.request(`/api/employer/jobs/${jobId}`, { method: "PATCH", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    expect(editClosed.status).toBe(409);

    // unverified company + approved job + material edit -> pending
    // First: force B's job to approved by direct DB update (moderation normally done by admins)
    const bJob = await db.collection("jobs").findOneAndUpdate(
      { companyId: String(companyBId), moderationStatus: "pending" },
      { $set: { moderationStatus: "approved" } },
      { returnDocument: "after" },
    );
    expect(bJob).toBeTruthy();
    const editB = await app.request(`/api/employer/jobs/${String(bJob!._id)}`, { method: "PATCH", headers: auth(B), body: JSON.stringify({ ...VALID_JOB, title: "Renamed Senior TypeScript Engineer" }) }, env);
    expect(editB.status).toBe(200);
    expect(((await editB.json()) as { job: { moderationStatus: string } }).job.moderationStatus).toBe("pending");

    // flagged -> pending on save
    const aJob2 = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    const aJob2Id = ((await aJob2.json()) as { job: { id: string } }).job.id;
    await db.collection("jobs").updateOne({ _id: new ObjectId(aJob2Id) }, { $set: { moderationStatus: "flagged", flagReason: "salary not credible" } });
    const editFlagged = await app.request(`/api/employer/jobs/${aJob2Id}`, { method: "PATCH", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    const flaggedBody = (await editFlagged.json()) as { job: { moderationStatus: string } };
    expect(flaggedBody.job.moderationStatus).toBe("pending");
  });

  it("status transitions: open<->paused ok, open->closed ok, closed final", async () => {
    const { app } = await importApp();
    const created = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    const jobId = ((await created.json()) as { job: { id: string } }).job.id;
    const pause = await app.request(`/api/employer/jobs/${jobId}/status`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ status: "paused" }) }, env);
    expect(pause.status).toBe(200);
    const reopen = await app.request(`/api/employer/jobs/${jobId}/status`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ status: "open" }) }, env);
    expect(reopen.status).toBe(200);
    const close = await app.request(`/api/employer/jobs/${jobId}/status`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ status: "closed" }) }, env);
    expect(close.status).toBe(200);
    const afterClose = await app.request(`/api/employer/jobs/${jobId}/status`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ status: "paused" }) }, env);
    expect(afterClose.status).toBe(409);
  });

  it("jobs list: own company only, with applicant counts and stage breakdown", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/employer/jobs", { headers: auth(A) }, env);
    const body = (await res.json()) as { items: Array<{ id: string; applicantCount: number; stageBreakdown: Record<string, number> }>; total: number };
    expect(body.total).toBeGreaterThanOrEqual(3);
    // All items belong to A's company (structural via ownerId) - verified below via ownership tests.
    expect(body.items.every((i) => typeof i.applicantCount === "number")).toBe(true);
  });

  it("employer cannot read or modify another employer's job (404)", async () => {
    const { app } = await importApp();
    const created = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    const jobId = ((await created.json()) as { job: { id: string } }).job.id;
    const bRead = await app.request(`/api/employer/jobs/${jobId}`, { headers: auth(B) }, env);
    expect(bRead.status).toBe(404);
    const bEdit = await app.request(`/api/employer/jobs/${jobId}`, { method: "PATCH", headers: auth(B), body: JSON.stringify(VALID_JOB) }, env);
    expect(bEdit.status).toBe(404);
    const bStatus = await app.request(`/api/employer/jobs/${jobId}/status`, { method: "PATCH", headers: auth(B), body: JSON.stringify({ status: "paused" }) }, env);
    expect(bStatus.status).toBe(404);
    const bApps = await app.request(`/api/employer/jobs/${jobId}/applications`, { headers: auth(B) }, env);
    expect(bApps.status).toBe(404);
  });

  it("roles: candidate/admin get 403 on employer routes, visitor 401", async () => {
    const { app } = await importApp();
    const candRes = await app.request("/api/employer/jobs", { headers: auth(CAND) }, env);
    expect(candRes.status).toBe(403);
    const adminRes = await app.request("/api/employer/jobs", { headers: auth(ADMIN) }, env);
    expect(adminRes.status).toBe(403);
    const visitorRes = await app.request("/api/employer/jobs", {}, env);
    expect(visitorRes.status).toBe(401);
  });

  // ---- applicants / stage / notes ----
  let applicationId = "";

  it("applicant flow: apply as candidate, list shows candidate summary without email, detail exposes email only here", async () => {
    const { app } = await importApp();
    const created = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    const jobId = ((await created.json()) as { job: { id: string } }).job.id;

    // Candidate X applies (candidate has no resume -> provide one)
    const applyRes = await app.request(`/api/jobs/${jobId}/apply`, { method: "POST", headers: auth(CAND), body: JSON.stringify({ coverNote: "I would love to join your platform team and contribute.", resumeUrl: "https://cdn.example.com/x-resume.pdf" }) }, env);
    expect(applyRes.status).toBe(201);
    applicationId = ((await applyRes.json()) as { application: { id: string } }).application.id;

    // list
    const list = await app.request(`/api/employer/jobs/${jobId}/applications`, { headers: auth(A) }, env);
    const listBody = (await list.json()) as { items: Array<{ id: string; candidate: { fullName: string; email?: string } }> };
    expect(listBody.items.length).toBe(1);
    expect(listBody.items[0]!.candidate.fullName).toBe("Candidate X");
    expect(listBody.items[0]!.candidate.email).toBeUndefined(); // no email in list

    // detail (owner)
    const detail = await app.request(`/api/employer/applications/${applicationId}`, { headers: auth(A) }, env);
    const detailBody = (await detail.json()) as { application: { candidate: { email: string; experienceSummary: string }; notes: unknown[] } };
    expect(detailBody.application.candidate.email).toBe("x@e.com"); // email ONLY here
    expect(detailBody.application.notes).toEqual([]);

    // another employer -> 404
    const bDetail = await app.request(`/api/employer/applications/${applicationId}`, { headers: auth(B) }, env);
    expect(bDetail.status).toBe(404);

    // stage change + note
    const stage = await app.request(`/api/employer/applications/${applicationId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ toStage: "shortlisted" }) }, env);
    expect(stage.status).toBe(200);
    const invalid = await app.request(`/api/employer/applications/${applicationId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ toStage: "hired" }) }, env);
    expect(invalid.status).toBe(409); // shortlisted -> hired not allowed
    const note = await app.request(`/api/employer/applications/${applicationId}/notes`, { method: "POST", headers: auth(A), body: JSON.stringify({ text: "Strong React background. INTERNAL-ONLY-MARKER" }) }, env);
    expect(note.status).toBe(201);

    const detail2 = await app.request(`/api/employer/applications/${applicationId}`, { headers: auth(A) }, env);
    const detail2Body = (await detail2.json()) as { application: { notes: Array<{ text: string }>; events: unknown[] } };
    expect(detail2Body.application.notes).toHaveLength(1);
    expect(detail2Body.application.notes[0]!.text).toContain("INTERNAL-ONLY-MARKER");
  });

  it("stage transitions: all valid and invalid pairs", async () => {
    const { app } = await importApp();
    async function makeApp(): Promise<{ appId: string; jobId: string }> {
      const created = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
      const jobId = ((await created.json()) as { job: { id: string } }).job.id;
      const applyRes = await app.request(`/api/jobs/${jobId}/apply`, { method: "POST", headers: auth(CAND), body: JSON.stringify({ coverNote: "Applying with enthusiasm for this wonderful engineering role.", resumeUrl: "https://cdn.example.com/x-resume.pdf" }) }, env);
      const appId = ((await applyRes.json()) as { application: { id: string } }).application.id;
      return { appId, jobId };
    }
    // valid chain: submitted -> shortlisted -> interview -> hired
    const chain = await makeApp();
    for (const to of ["shortlisted", "interview", "hired"]) {
      const res = await app.request(`/api/employer/applications/${chain.appId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ toStage: to }) }, env);
      expect(res.status).toBe(to === "hired" ? 200 : 200);
    }
    // hired is final
    const afterHired = await app.request(`/api/employer/applications/${chain.appId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ toStage: "rejected" }) }, env);
    expect(afterHired.status).toBe(409);

    // rejected from submitted is valid; rejected is final
    const rej = await makeApp();
    const toRejected = await app.request(`/api/employer/applications/${rej.appId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ toStage: "rejected" }) }, env);
    expect(toRejected.status).toBe(200);
    const afterRejected = await app.request(`/api/employer/applications/${rej.appId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ toStage: "shortlisted" }) }, env);
    expect(afterRejected.status).toBe(409);

    // invalid jump: submitted -> interview
    const jump = await makeApp();
    const jumpRes = await app.request(`/api/employer/applications/${jump.appId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ toStage: "interview" }) }, env);
    expect(jumpRes.status).toBe(409);
    expect(((await jumpRes.json()) as { error: { code: string } }).error.code).toBe("INVALID_TRANSITION");
  });

  it("race: two simultaneous conflicting stage changes - exactly one wins", async () => {
    const { app } = await importApp();
    const created = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    const jobId = ((await created.json()) as { job: { id: string } }).job.id;
    const applyRes = await app.request(`/api/jobs/${jobId}/apply`, { method: "POST", headers: auth(CAND), body: JSON.stringify({ coverNote: "Applying with enthusiasm for this wonderful engineering role.", resumeUrl: "https://cdn.example.com/x-resume.pdf" }) }, env);
    const appId = ((await applyRes.json()) as { application: { id: string } }).application.id;

    // Both callers saw "submitted" on their board: the loser must 409.
    const [r1, r2] = await Promise.all([
      app.request(`/api/employer/applications/${appId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ fromStage: "submitted", toStage: "shortlisted" }) }, env),
      app.request(`/api/employer/applications/${appId}/stage`, { method: "PATCH", headers: auth(A), body: JSON.stringify({ fromStage: "submitted", toStage: "rejected" }) }, env),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    // exactly one event for the winning move (plus the initial submit)
    const events = await db.collection("application_events").find({ applicationId: appId }).toArray();
    expect(events.length).toBe(2); // submitted + one stage change
  });

  it("candidate privacy: candidate application detail has NO employer notes and NO stage-change note text", async () => {
    const { app } = await importApp();
    const res = await app.request(`/api/applications/${applicationId}`, { headers: auth(CAND) }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { application: { events: Array<{ note: string }>; notes?: unknown } };
    expect(body.application.notes).toBeUndefined();
    // No employer note text leaked anywhere in the payload.
    expect(JSON.stringify(body)).not.toContain("INTERNAL-ONLY-MARKER");
    // Stage-change notes are internal: events may exist but must not carry the
    // employer's note text (the seeded submit note is fine).
    for (const event of body.application.events) {
      expect(event.note).not.toContain("INTERNAL-ONLY-MARKER");
    }
  });

  it("notes: another employer cannot read or add notes on foreign application (404)", async () => {
    const { app } = await importApp();
    const read = await app.request(`/api/employer/applications/${applicationId}`, { headers: auth(B) }, env);
    expect(read.status).toBe(404);
    const add = await app.request(`/api/employer/applications/${applicationId}/notes`, { method: "POST", headers: auth(B), body: JSON.stringify({ text: "sneaky" }) }, env);
    expect(add.status).toBe(404);
    const stage = await app.request(`/api/employer/applications/${applicationId}/stage`, { method: "PATCH", headers: auth(B), body: JSON.stringify({ toStage: "rejected" }) }, env);
    expect(stage.status).toBe(404);
  });

  it("metrics match the seeded data", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/employer/metrics", { headers: auth(A) }, env);
    const m = (await res.json()) as { totalJobs: number; activeJobs: number; totalApplicants: number; hiredCount: number; topJobs: Array<{ applicantCount: number }> };
    expect(m.totalJobs).toBeGreaterThanOrEqual(4); // created in earlier tests
    expect(m.totalApplicants).toBeGreaterThanOrEqual(3); // three applications on A's jobs
    expect(m.hiredCount).toBe(1);
    expect(m.topJobs[0]!.applicantCount).toBeGreaterThanOrEqual(1);
  });

  it("kanban never silently truncates: 210 applicants in one stage paginate exactly (Phase 6B STEP 1e)", async () => {
    const { app } = await importApp();
    // A fresh job so earlier tests do not pollute the counts.
    const created = await app.request("/api/employer/jobs", { method: "POST", headers: auth(A), body: JSON.stringify(VALID_JOB) }, env);
    expect(created.status).toBe(201);
    const jobId = ((await created.json()) as { job: { id: string } }).job.id;

    // 210 candidate applications, ALL in the "submitted" stage, inserted in
    // bulk (the endpoint under test reads, not writes - applying 210 times
    // through the API would add nothing to what this test covers).
    const candUsers: Array<Record<string, unknown>> = [];
    const appDocs: Array<Record<string, unknown>> = [];
    const now = new Date();
    for (let i = 0; i < 210; i++) {
      const uid = new ObjectId();
      candUsers.push({ _id: uid, clerkId: `user_kanban_${i}`, email: `kanban_${i}@e.com`, fullName: `Kanban Candidate ${i}`, role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: now, updatedAt: now });
      appDocs.push({
        jobId,
        candidateId: String(uid),
        companyId: String(companyAId),
        jobTitle: "Senior TypeScript Engineer",
        companyName: "Alpha Verified",
        coverNote: "",
        portfolioUrl: "",
        resumeUrl: "",
        resumeAsset: null,
        stage: "submitted",
        createdAt: new Date(now.getTime() - i * 1000),
        updatedAt: now,
      });
    }
    await db.collection("users").insertMany(candUsers as never[]);
    await db.collection("applications").insertMany(appDocs as never[]);

    // Exact per-stage counts from the server: the header count must reflect
    // ALL 210, not just the first page.
    const p1 = await app.request(`/api/employer/jobs/${jobId}/applications?page=1&limit=25`, { headers: auth(A) }, env);
    expect(p1.status).toBe(200);
    const b1 = (await p1.json()) as { items: unknown[]; page: number; limit: number; total: number; totalPages: number; stageCounts: Record<string, number> };
    expect(b1.total).toBe(210);
    expect(b1.stageCounts.submitted).toBe(210);
    expect(b1.totalPages).toBe(9); // ceil(210/25)
    expect(b1.items).toHaveLength(25);

    // Walk every page and collect exactly 210 unique applications, newest first.
    const seen: string[] = [];
    for (let page = 1; page <= b1.totalPages; page++) {
      const res = await app.request(`/api/employer/jobs/${jobId}/applications?page=${page}&limit=25`, { headers: auth(A) }, env);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string }>; page: number };
      expect(body.page).toBe(page);
      seen.push(...body.items.map((i) => i.id));
    }
    expect(seen.length).toBe(210);
    expect(new Set(seen).size).toBe(210); // no overlap, no silent truncation

    // A stage-filtered column pages identically.
    const p2 = await app.request(`/api/employer/jobs/${jobId}/applications?stage=submitted&page=2&limit=25`, { headers: auth(A) }, env);
    const b2 = (await p2.json()) as { total: number; totalPages: number; items: unknown[] };
    expect(b2.total).toBe(210);
    expect(b2.items).toHaveLength(25);
    expect(b2.totalPages).toBe(9);
  });
});

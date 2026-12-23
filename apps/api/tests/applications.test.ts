/**
 * Integration tests for the applications flow + uploads signing (Phase 3).
 * Real MongoDB (hirepulse_test); ONLY @clerk/backend is mocked (token ->
 * clerkId map), so handler logic, indexes, uniqueness and ownership rules
 * all run against the real database.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { MongoClient, ObjectId, type Db } from "mongodb";

// ---- Clerk mock: token -> clerkId map (auth layer only) --------------------
const tokenOwners: Record<string, string> = {};
vi.mock("@clerk/backend", () => ({
  verifyToken: async (token: string) => {
    const sub = tokenOwners[token];
    if (!sub) {
      const err = new Error("Token is invalid") as Error & { name: string };
      err.name = "TokenVerificationError";
      throw err;
    }
    return {
      sub,
      sid: "sess_test",
      iss: "https://clerk.example.com",
      azp: "http://localhost:5173",
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
      nbf: Math.floor(Date.now() / 1000),
    };
  },
  createClerkClient: () => ({
    users: {
      async getUser(clerkId: string) {
        return {
          id: clerkId,
          email_addresses: [{ id: "email_1", email_address: `${clerkId}@example.com` }],
          primary_email_address_id: "email_1",
          first_name: "Test",
          last_name: "User",
          image_url: "",
          public_metadata: {},
        };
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
  console.warn("[applications.test] MongoDB not reachable - integration tests SKIPPED.");
}

const userIds = {
  candidateA: new ObjectId(),
  candidateB: new ObjectId(),
  employer: new ObjectId(),
};
const companyId = new ObjectId();
const jobId = new ObjectId();

const users = [
  { _id: userIds.candidateA, clerkId: "user_cand_a", email: "a@example.com", fullName: "Candidate A", role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "https://example.com/a-resume.pdf", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: userIds.candidateB, clerkId: "user_cand_b", email: "b@example.com", fullName: "Candidate B", role: "candidate", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
  { _id: userIds.employer, clerkId: "user_employer", email: "e@example.com", fullName: "Employer", role: "employer", headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "", isActive: true, createdAt: new Date(), updatedAt: new Date() },
];

const baseJob = (over: Record<string, unknown> = {}) => ({
  _id: jobId,
  companyId: String(companyId),
  postedBy: "user_employer",
  title: "React Frontend Engineer",
  slug: "apply-react-frontend",
  category: "Frontend",
  techStack: ["React"],
  jobType: "full_time",
  workMode: "remote",
  location: "Remote",
  salaryMin: 60000,
  salaryMax: 80000,
  currency: "EUR",
  salaryPeriod: "year",
  description: "Test job",
  requirements: "",
  status: "open",
  moderationStatus: "approved",
  isFeatured: false,
  flagReason: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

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
};

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const A = "tok-a";
const B = "tok-b";
const E = "tok-e";

async function importApp() {
  return import("../src/index");
}

beforeAll(async () => {
  if (!mongoAvailable) return;
  tokenOwners[A] = "user_cand_a";
  tokenOwners[B] = "user_cand_b";
  tokenOwners[E] = "user_employer";
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);
  await db.collection("users").insertMany(users as never[]);
  await db.collection("companies").insertOne({
    _id: companyId, ownerId: "user_employer", name: "Alpha Corp", slug: "alpha-corp",
    website: "", description: "", logoUrl: "", location: "", isVerified: true,
    createdAt: new Date(), updatedAt: new Date(),
  });
  await db.collection("jobs").insertMany([
    baseJob(),
    baseJob({ _id: new ObjectId(), slug: "apply-paused", title: "Paused Job", status: "paused" }),
    baseJob({ _id: new ObjectId(), slug: "apply-closed", title: "Closed Job", status: "closed" }),
    baseJob({ _id: new ObjectId(), slug: "apply-pending", title: "Pending Job", moderationStatus: "pending" }),
    baseJob({ _id: new ObjectId(), slug: "apply-flagged", title: "Flagged Job", moderationStatus: "flagged", flagReason: "x" }),
    baseJob({ _id: new ObjectId(), slug: "apply-backend", title: "Node Backend Engineer", category: "Backend", techStack: ["Node.js"], isFeatured: true }),
  ]);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

const VALID_APPLY = {
  coverNote: "I have five years of React experience and would love to join.",
};

describe.skipIf(!mongoAvailable)("applications API (integration)", () => {
  it("apply happy path: creates application + initial event + snapshots, returns PublicApplication", async () => {
    const { app } = await importApp();
    const res = await app.request(
      `/api/jobs/${String(jobId)}/apply`,
      { method: "POST", headers: { ...auth(A), "Content-Type": "application/json" }, body: JSON.stringify(VALID_APPLY) },
      env,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { application: { id: string; jobTitle: string; companyName: string; stage: string; jobId: string } };
    expect(body.application.stage).toBe("submitted");
    expect(body.application.jobTitle).toBe("React Frontend Engineer"); // snapshot
    expect(body.application.companyName).toBe("Alpha Corp"); // snapshot

    const events = await db.collection("application_events").find({ applicationId: body.application.id }).toArray();
    expect(events).toHaveLength(1);
    expect(events[0]!.toStage).toBe("submitted");
    expect(events[0]!.fromStage).toBeNull();

    const doc = await db.collection("applications").findOne({ _id: new ObjectId(body.application.id) });
    expect(doc!.resumeUrl).toBe("https://example.com/a-resume.pdf"); // profile default
    expect(doc!.candidateId).toBe(String(userIds.candidateA));
  });

  it("duplicate apply -> 409 DUPLICATE_APPLICATION", async () => {
    const { app } = await importApp();
    const res = await app.request(
      `/api/jobs/${String(jobId)}/apply`,
      { method: "POST", headers: { ...auth(A), "Content-Type": "application/json" }, body: JSON.stringify(VALID_APPLY) },
      env,
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("DUPLICATE_APPLICATION");
  });

  it("two simultaneous apply requests -> exactly one application exists", async () => {
    const { app } = await importApp();
    const res = await Promise.all(
      [1, 2].map(() =>
        app.request(
          `/api/jobs/apply-backend/apply`,
          { method: "POST", headers: { ...auth(B), "Content-Type": "application/json" }, body: JSON.stringify({ ...VALID_APPLY, resumeUrl: "https://cdn.example.com/b-resume.pdf" }) },
          env,
        ),
      ),
    );
    const statuses = res.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    const count = await db.collection("applications").countDocuments({ jobId: String((await db.collection("jobs").findOne({ slug: "apply-backend" }))!._id), candidateId: String(userIds.candidateB) });
    expect(count).toBe(1);
  });

  it("paused and closed jobs -> 409 JOB_NOT_ACCEPTING; pending, flagged, missing -> 404", async () => {
    const { app } = await importApp();
    const req = (slug: string, token: string) =>
      app.request(`/api/jobs/${slug}/apply`, { method: "POST", headers: { ...auth(token), "Content-Type": "application/json" }, body: JSON.stringify(VALID_APPLY) }, env);
    // candidateB already applied to apply-backend; use A for these (they will 404/409 before duplicate check)
    const paused = (await (await req("apply-paused", A)).json()) as { error: { code: string } };
    expect(paused.error.code).toBe("JOB_NOT_ACCEPTING");
    const closed = (await (await req("apply-closed", A)).json()) as { error: { code: string } };
    expect(closed.error.code).toBe("JOB_NOT_ACCEPTING");
    for (const slug of ["apply-pending", "apply-flagged", "no-such-job"]) {
      const res = await req(slug, A);
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("NOT_FOUND");
    }
  });

  it("employer -> 403; visitor -> 401", async () => {
    const { app } = await importApp();
    const employerRes = await app.request(
      `/api/jobs/${String(jobId)}/apply`,
      { method: "POST", headers: { ...auth(E), "Content-Type": "application/json" }, body: JSON.stringify(VALID_APPLY) },
      env,
    );
    expect(employerRes.status).toBe(403);
    const visitorRes = await app.request(
      `/api/jobs/${String(jobId)}/apply`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(VALID_APPLY) },
      env,
    );
    expect(visitorRes.status).toBe(401);
  });

  it("resume resolution: body beats profile; profile default used; none -> validation error", async () => {
    const { app } = await importApp();
    // B has no profile resume and no body resume -> 400 "A resume is required".
    // apply-fresh is created below (an open job neither candidate has applied to).
    const freshJob = baseJob({ _id: new ObjectId(), slug: "apply-fresh", title: "Fresh Job" });
    await db.collection("jobs").insertOne(freshJob);
    const res = await app.request(
      `/api/jobs/apply-fresh/apply`,
      { method: "POST", headers: { ...auth(B), "Content-Type": "application/json" }, body: JSON.stringify({ coverNote: VALID_APPLY.coverNote }) },
      env,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { message: string; details: { field: string } } };
    expect(body.error.message).toContain("A resume is required");
    expect(body.error.details.field).toBe("resumeUrl");

    // body resume wins over profile default (A applies with a new URL to fresh job)
    const res2 = await app.request(
      `/api/jobs/apply-fresh/apply`,
      { method: "POST", headers: { ...auth(A), "Content-Type": "application/json" }, body: JSON.stringify({ ...VALID_APPLY, resumeUrl: "https://cdn.example.com/other-resume.pdf" }) },
      env,
    );
    expect(res2.status).toBe(201);
    const doc = await db.collection("applications").findOne({ jobId: String(freshJob._id), candidateId: String(userIds.candidateA) });
    expect(doc!.resumeUrl).toBe("https://cdn.example.com/other-resume.pdf");
  });

  it("URL validation: javascript:, data:, http:, credentials, foreign Cloudinary URLs rejected", async () => {
    const { app } = await importApp();
    const cases = [
      "javascript:alert(1)",
      "data:text/html,hi",
      "http://insecure.example.com/x.pdf",
      "https://user:pass@example.com/x.pdf",
      "https://res.cloudinary.com/other-cloud/raw/upload/hirepulse/resumes/x/f.pdf",
      "https://res.cloudinary.com/dev-cloud/raw/upload/hirepulse/resumes/NOT-ME/f.pdf",
    ];
    for (const resumeUrl of cases) {
      const res = await app.request(
        `/api/jobs/apply-fresh/apply`,
        { method: "POST", headers: { ...auth(B), "Content-Type": "application/json" }, body: JSON.stringify({ ...VALID_APPLY, resumeUrl }) },
        env,
      );
      expect(res.status, resumeUrl).toBe(400);
    }
    // A valid-but-foreign URL would create an application (201) before the
    // trust-rule fix; make sure none leaked and pollute later assertions.
    await db.collection("applications").deleteMany({
      candidateId: String(userIds.candidateB),
      jobId: String((await db.collection("jobs").findOne({ slug: "apply-fresh" }))!._id),
    });
  });

  it("ownership: another candidate reading my application -> 404; /mine pagination and stage filter", async () => {
    const { app } = await importApp();
    const mine = (await (
      await app.request("/api/applications/mine", { headers: auth(A) }, env)
    ).json()) as { items: Array<{ id: string }>; total: number };
    expect(mine.total).toBeGreaterThanOrEqual(2);

    const foreign = await app.request(`/api/applications/${mine.items[0]!.id}`, { headers: auth(B) }, env);
    expect(foreign.status).toBe(404);

    const own = await app.request(`/api/applications/${mine.items[0]!.id}`, { headers: auth(A) }, env);
    expect(own.status).toBe(200);
    const detail = (await own.json()) as { application: { events: unknown[]; coverNote: string } };
    expect(detail.application.events.length).toBeGreaterThanOrEqual(1);
    expect(detail.application.coverNote).toBeTruthy();

    // stage filter + pagination
    const filtered = (await (
      await app.request("/api/applications/mine?stage=submitted&limit=1&page=2", { headers: auth(A) }, env)
    ).json()) as { total: number; page: number; totalPages: number };
    expect(filtered.total).toBeGreaterThanOrEqual(2);
    expect(filtered.totalPages).toBeGreaterThanOrEqual(2);
    // invalid params
    const bad = await app.request("/api/applications/mine?stage=quantum", { headers: auth(A) }, env);
    expect(bad.status).toBe(400);
  });

  it("GET /jobs/:id/my-application reflects states", async () => {
    const { app } = await importApp();
    const applied = (await (
      await app.request(`/api/jobs/${String(jobId)}/my-application`, { headers: auth(A) }, env)
    ).json()) as { applied: boolean; stage?: string; applicationId?: string; appliedAt?: string };
    expect(applied.applied).toBe(true);
    expect(applied.stage).toBe("submitted");
    expect(applied.applicationId).toBeTruthy();
    expect(applied.appliedAt).toBeTruthy();

    const notApplied = (await (
      await app.request(`/api/jobs/apply-fresh/my-application`, { headers: auth(B) }, env)
    ).json()) as { applied: boolean };
    expect(notApplied.applied).toBe(false);
  });

  it("cover note validation: too short -> 400", async () => {
    const { app } = await importApp();
    const res = await app.request(
      `/api/jobs/apply-fresh/apply`,
      { method: "POST", headers: { ...auth(B), "Content-Type": "application/json" }, body: JSON.stringify({ coverNote: "too short" }) },
      env,
    );
    expect(res.status).toBe(400);
  });

  it("/uploads/sign: 401 unauthenticated, 400 invalid purpose, server-scoped folder, correct signature, no secret leak", async () => {
    const { app } = await importApp();
    const unauth = await app.request("/api/uploads/sign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purpose: "resume" }) }, env);
    expect(unauth.status).toBe(401);

    // Phase 4: company_logo is now supported (logos folder, image type).
    const logoSign = await app.request("/api/uploads/sign", { method: "POST", headers: { ...auth(A), "Content-Type": "application/json" }, body: JSON.stringify({ purpose: "company_logo" }) }, env);
    expect(logoSign.status).toBe(200);
    const logo = (await logoSign.json()) as { folder: string; resourceType: string; allowedFormats: string[] };
    expect(logo.folder).toBe(`hirepulse/logos/${String(userIds.candidateA)}`);
    expect(logo.resourceType).toBe("image");
    expect(logo.allowedFormats).toEqual(["jpg", "png", "webp"]);

    const res = await app.request("/api/uploads/sign", { method: "POST", headers: { ...auth(A), "Content-Type": "application/json" }, body: JSON.stringify({ purpose: "resume" }) }, env);
    expect(res.status).toBe(200);
    const sign = (await res.json()) as { folder: string; publicId: string; signature: string; timestamp: number; apiKey: string; cloudName: string; uploadPreset: string; resourceType: string; deliveryType: string };
    expect(sign.folder).toBe(`hirepulse/resumes/${String(userIds.candidateA)}`);
    // Phase 6A STEP 6: resumes are private - authenticated delivery, and the
    // delivery type IS part of the signed params.
    expect(sign.deliveryType).toBe("authenticated");
    expect(sign.resourceType).toBe("raw");
    expect(sign.cloudName).toBe("dev-cloud");
    // Privacy: public_id is a server-generated UUID, never derived from filenames.
    expect(sign.publicId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(JSON.stringify(sign)).not.toContain("test-secret-0123456789");

    // Reference signature: SHA-1 of sorted params + secret (Cloudinary
    // algorithm). Resume signs folder, public_id, upload_preset AND type.
    const expected = createHash("sha1")
      .update(`folder=${sign.folder}&public_id=${sign.publicId}&type=authenticated&upload_preset=${sign.uploadPreset}${env.CLOUDINARY_API_SECRET}`)
      .digest("hex");
    expect(sign.signature).toBe(expected);

    // A second sign call yields a different public_id (unguessable, unique).
    const res2 = await app.request("/api/uploads/sign", { method: "POST", headers: { ...auth(A), "Content-Type": "application/json" }, body: JSON.stringify({ purpose: "resume" }) }, env);
    const sign2 = (await res2.json()) as { publicId: string };
    expect(sign2.publicId).not.toBe(sign.publicId);

    // Different user -> different folder
    const resB = await app.request("/api/uploads/sign", { method: "POST", headers: { ...auth(B), "Content-Type": "application/json" }, body: JSON.stringify({ purpose: "avatar" }) }, env);
    const signB = (await resB.json()) as { folder: string; resourceType: string };
    expect(signB.folder).toBe(`hirepulse/avatars/${String(userIds.candidateB)}`);
    expect(signB.resourceType).toBe("image");
  });
});

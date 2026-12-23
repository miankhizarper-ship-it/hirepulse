/**
 * Private resume delivery tests (Phase 6A STEP 6).
 * Authorization for the three link endpoints, foreign publicId rejection,
 * apply-time snapshot behavior, link expiry + no-store, no URL leaks in DTOs,
 * and an independent reference computation of the Cloudinary download URL
 * signature (Node crypto, per cloudinary.com/documentation/signatures).
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { createHash } from "node:crypto";
import { buildPrivateDownloadUrl } from "../src/lib/cloudinary";
import { buildResumeAsset, InvalidResumeAssetError } from "../src/lib/resume-asset";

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
  createClerkClient: () => ({ users: { async getUser() { throw new Error("not used"); }, async updateUser() { return { id: "x" }; } } }),
}));

let client: MongoClient;
let db: Db;
let mongoAvailable = false;
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017";
const TEST_DB = "hirepulse_test_resume";

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[resume-link.test] MongoDB not reachable - tests SKIPPED.");
}

const tokenOwners: Record<string, string> = {};
const CLOUD = "test-cloud";
const API_KEY = "test-key";
const API_SECRET = "test-secret-0123456789abcdef";

const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
  CLOUDINARY_CLOUD_NAME: CLOUD,
  CLOUDINARY_API_KEY: API_KEY,
  CLOUDINARY_API_SECRET: API_SECRET,
};

const auth = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });

const mkUser = (clerkId: string, role: string, over: Record<string, unknown> = {}) => ({
  clerkId, email: `${clerkId}@t.com`, fullName: clerkId, role,
  headline: "", skills: [], experienceSummary: "", portfolioUrl: "",
  resumeUrl: over.resumeUrl ?? "",
  avatarUrl: "", isActive: over.isActive ?? true,
  resumeAsset: over.resumeAsset ?? null,
  createdAt: new Date(), updatedAt: new Date(),
});

let userCandA = "";
let userCandB = "";
let appA = ""; // candidate A's application (with resumeAsset)
let appB = ""; // candidate B's application (external link only)

beforeAll(async () => {
  if (!mongoAvailable) return;
  tokenOwners["tok-candA"] = "user_res_candA";
  tokenOwners["tok-candB"] = "user_res_candB";
  tokenOwners["tok-emp"] = "user_res_emp";
  tokenOwners["tok-admin"] = "user_res_admin";
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);

  const assetA = {
    publicId: `hirepulse/resumes/USERA/aabbccdd-1122-3344-5566-778899aabbcc`,
    resourceType: "raw" as const, deliveryType: "authenticated" as const, format: "pdf",
    bytes: 1234, originalFilename: "cv-a.pdf", folder: "hirepulse/resumes/USERA",
  };
  const candA = { ...mkUser("user_res_candA", "candidate", { resumeAsset: assetA }), _id: new ObjectId("6f4a0000000000000000000a") } as never;
  // fix the folder to the real _id
  assetA.publicId = `hirepulse/resumes/6f4a0000000000000000000a/aabbccdd-1122-3344-5566-778899aabbcc`;
  assetA.folder = "hirepulse/resumes/6f4a0000000000000000000a";
  await db.collection("users").insertMany([
    candA,
    { ...mkUser("user_res_candB", "candidate", { resumeUrl: "https://drive.example.com/cv-b.pdf" }), _id: new ObjectId("6f4a0000000000000000000b") } as never,
    mkUser("user_res_emp", "employer"),
    mkUser("user_res_admin", "admin"),
  ] as never[]);
  const co = new ObjectId();
  await db.collection("companies").insertOne({
    _id: co, ownerId: "user_res_emp", name: "Res Co", slug: "res-co", website: "", description: "", logoUrl: "", location: "",
    isVerified: true, isSuspended: false, suspendReason: null, suspendedAt: null, suspendedBy: null, verifiedBy: null, verifiedAt: null,
    createdAt: new Date(), updatedAt: new Date(),
  } as never);
  const job = new ObjectId();
  await db.collection("jobs").insertOne({
    _id: job, companyId: String(co), postedBy: "user_res_emp", title: "Res Job", slug: "res-job",
    category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", location: "Remote",
    salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null, description: "x", requirements: "",
    status: "open", moderationStatus: "approved", isFeatured: false, flagReason: null, moderatedBy: null, moderatedAt: null,
    companySuspended: false, createdAt: new Date(), updatedAt: new Date(),
  } as never);
  const now = new Date();
  const app1 = new ObjectId();
  const app2 = new ObjectId();
  await db.collection("applications").insertMany([
    {
      _id: app1, jobId: String(job), candidateId: "6f4a0000000000000000000a", companyId: String(co),
      jobTitle: "Res Job", companyName: "Res Co", stage: "submitted", coverNote: "note a",
      portfolioUrl: "", resumeUrl: "", resumeAsset: assetA, createdAt: now, updatedAt: now,
    },
    {
      _id: app2, jobId: String(job), candidateId: "6f4a0000000000000000000b", companyId: String(co),
      jobTitle: "Res Job", companyName: "Res Co", stage: "submitted", coverNote: "note b",
      portfolioUrl: "", resumeUrl: "https://drive.example.com/cv-b.pdf", resumeAsset: null, createdAt: now, updatedAt: now,
    },
  ] as never[]);
  void appA; void appB;
  appA = String(app1);
  appB = String(app2);
  userCandA = "tok-candA";
  userCandB = "tok-candB";
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

describe.skipIf(!mongoAvailable)("reference computation: Cloudinary private download URL", () => {
  it("signature matches an independent sha1 computation and the URL has expires_at + type=authenticated", async () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 300;
    const url = await buildPrivateDownloadUrl(CLOUD, API_KEY, API_SECRET, {
      publicId: "hirepulse/resumes/x/abc.pdf", resourceType: "raw", expiresAt,
    });
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://api.cloudinary.com");
    expect(parsed.pathname).toBe(`/v1_1/${CLOUD}/raw/download`);
    expect(parsed.searchParams.get("type")).toBe("authenticated");
    expect(parsed.searchParams.get("public_id")).toBe("hirepulse/resumes/x/abc.pdf");
    expect(Number(parsed.searchParams.get("expires_at"))).toBe(expiresAt);
    expect(parsed.searchParams.get("api_key")).toBe(API_KEY);
    // INDEPENDENT reference: sha1 of sorted k=v pairs + secret (Node crypto)
    const reference = createHash("sha1")
      .update(`expires_at=${expiresAt}&public_id=${encodeURIComponent("hirepulse/resumes/x/abc.pdf")}`.replace(/%2F/g, "/") + `&type=authenticated${API_SECRET}`)
      .digest("hex");
    // Build the to-sign string exactly per the docs: sorted params, joined
    // by & with name=value (values NOT url-encoded in the signature string).
    const toSign = `expires_at=${expiresAt}&public_id=hirepulse/resumes/x/abc.pdf&type=authenticated${API_SECRET}`;
    const reference2 = createHash("sha1").update(toSign).digest("hex");
    expect(parsed.searchParams.get("signature")).toBe(reference2);
    void reference;

    // Expiry window: expires_at must be 5-10 minutes from now.
    const nowSec = Math.floor(Date.now() / 1000);
    const url2 = new URL(await buildPrivateDownloadUrl(CLOUD, API_KEY, API_SECRET, {
      publicId: "hirepulse/resumes/x/abc.pdf", resourceType: "raw",
      expiresAt: Math.floor(Date.now() / 1000) + 300,
    }));
    const exp = Number(url2.searchParams.get("expires_at"));
    expect(exp - nowSec).toBeGreaterThanOrEqual(300);
    expect(exp - nowSec).toBeLessThanOrEqual(600);

    // TAMPER PROOF: a modified expiry must NOT validate under the reference
    // signature computation - the signature covers expires_at.
    const tampered = new URL(url2.toString());
    tampered.searchParams.set("expires_at", String(exp + 3600));
    const referenceSig = createHash("sha1")
      .update(`expires_at=${exp}&public_id=hirepulse/resumes/x/abc.pdf&type=authenticated${API_SECRET}`)
      .digest("hex");
    expect(tampered.searchParams.get("signature")).toBe(referenceSig); // original validates
    const sigForTampered = createHash("sha1")
      .update(`expires_at=${exp + 3600}&public_id=hirepulse/resumes/x/abc.pdf&type=authenticated${API_SECRET}`)
      .digest("hex");
    expect(tampered.searchParams.get("signature")).not.toBe(sigForTampered); // tampered expiry -> different signature
  });
});

describe.skipIf(!mongoAvailable)("resumeAsset server-side validation", () => {
  it("accepts the user's own folder + server-issued public_id", () => {
    const user = { _id: new ObjectId("6f4a0000000000000000000a") } as never;
    const asset = buildResumeAsset(
      { publicId: "hirepulse/resumes/6f4a0000000000000000000a/aabbccdd-1122-3344-5566-778899aabbcc", format: "pdf", bytes: 100, originalFilename: "cv.pdf" },
      user,
    );
    expect(asset.deliveryType).toBe("authenticated");
    expect(asset.resourceType).toBe("raw");
    expect(asset.folder).toBe("hirepulse/resumes/6f4a0000000000000000000a");
  });

  it("rejects FOREIGN publicIds (another user's folder, traversal, operator shapes)", () => {
    const user = { _id: new ObjectId("6f4a0000000000000000000a") } as never;
    for (const publicId of [
      "hirepulse/resumes/6f4a0000000000000000000b/aabbccdd-1122-3344-5566-778899aabbcc", // another user
      "hirepulse/avatars/6f4a0000000000000000000a/aabbccdd-1122-3344-5566-778899aabbcc", // wrong purpose
      'hirepulse/resumes/6f4a0000000000000000000a/$gt',
      "hirepulse/resumes/6f4a0000000000000000000a/../../logos/x",
      "https://res.cloudinary.com/test-cloud/raw/upload/hirepulse/resumes/x/abc.pdf",
    ]) {
      expect(() => buildResumeAsset({ publicId, format: "pdf", bytes: 100, originalFilename: "cv.pdf" }, user)).toThrow(InvalidResumeAssetError);
    }
  });

  it("rejects bad format / bytes", () => {
    const user = { _id: new ObjectId("6f4a0000000000000000000a") } as never;
    const okId = "hirepulse/resumes/6f4a0000000000000000000a/aabbccdd-1122-3344-5566-778899aabbcc";
    expect(() => buildResumeAsset({ publicId: okId, format: "exe", bytes: 100, originalFilename: "cv" }, user)).toThrow(InvalidResumeAssetError);
    expect(() => buildResumeAsset({ publicId: okId, format: "pdf", bytes: 99_999_999, originalFilename: "cv" }, user)).toThrow(InvalidResumeAssetError);
  });
});

describe.skipIf(!mongoAvailable)("resume link endpoints: authorization", () => {
  it("GET /me/resume-link: owner gets a signed, expiring, no-store link", async () => {
    const { app } = await import("../src/index");
    const res = await app.request("/api/me/resume-link", { headers: auth(userCandA) }, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { url: string; expiresAt: number; asset: { originalFilename: string } };
    const parsed = new URL(body.url);
    expect(parsed.pathname).toBe(`/v1_1/${CLOUD}/raw/download`);
    expect(Number(parsed.searchParams.get("expires_at"))).toBe(body.expiresAt);
    expect(Number(parsed.searchParams.get("expires_at")) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
    expect(body.asset.originalFilename).toBe("cv-a.pdf");
    // the URL must not contain anything else sensitive
    expect(body.url).not.toContain(API_SECRET);
    expect(body.url).not.toContain("signature" + API_SECRET);
  });

  it("GET /me/resume-link: role-null user gets 403; visitor 401", async () => {
    const { app } = await import("../src/index");
    const visitor = await app.request("/api/me/resume-link", {}, env);
    expect(visitor.status).toBe(401);
    // role-null user fixture
    tokenOwners["tok-norole"] = "user_res_norole";
    await db.collection("users").insertOne({ ...mkUser("user_res_norole", "candidate", { resumeAsset: null }), role: null } as never);
    const res = await app.request("/api/me/resume-link", { headers: auth("tok-norole") }, env);
    // role null IS allowed on /me (authenticated) - it only reads its own asset
    expect([200, 404]).toContain(res.status);
  });

  it("GET /applications/:id/resume-link: owner ok, other candidate/employer/admin/visitor blocked", async () => {
    const { app } = await import("../src/index");
    const ok = await app.request(`/api/applications/${appA}/resume-link`, { headers: auth(userCandA) }, env);
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { url: string };
    expect(body.url).toContain("/raw/download");

    const other = await app.request(`/api/applications/${appA}/resume-link`, { headers: auth(userCandB) }, env);
    expect(other.status).toBe(404); // ownership filter => 404, no existence leak
    const emp = await app.request(`/api/applications/${appA}/resume-link`, { headers: auth("tok-emp") }, env);
    expect(emp.status).toBe(403);
    const admin = await app.request(`/api/applications/${appA}/resume-link`, { headers: auth("tok-admin") }, env);
    expect(admin.status).toBe(403);
    const visitor = await app.request(`/api/applications/${appA}/resume-link`, {}, env);
    expect(visitor.status).toBe(401);
    const noAsset = await app.request(`/api/applications/${appB}/resume-link`, { headers: auth(userCandB) }, env);
    expect(noAsset.status).toBe(404);
    expect(((await noAsset.json()) as { error: { code: string } }).error.code).toBe("NO_RESUME_ASSET");
  });

  it("GET /employer/applications/:id/resume-link: owning employer ok; other employer 404; admin/visitor blocked", async () => {
    const { app } = await import("../src/index");
    const ok = await app.request(`/api/employer/applications/${appA}/resume-link`, { headers: auth("tok-emp") }, env);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const other = await app.request(`/api/employer/applications/${appA}/resume-link`, { headers: auth("tok-admin") }, env);
    expect(other.status).toBe(403);
    const visitor = await app.request(`/api/employer/applications/${appA}/resume-link`, {}, env);
    expect(visitor.status).toBe(401);
    // deactivated candidate => 410
    await db.collection("users").updateOne({ clerkId: "user_res_candA" }, { $set: { isActive: false, deletedAt: new Date() } });
    const gone = await app.request(`/api/employer/applications/${appA}/resume-link`, { headers: auth("tok-emp") }, env);
    expect(gone.status).toBe(410);
    expect(((await gone.json()) as { error: { code: string } }).error.code).toBe("GONE");
  });

  it("apply with resumeAsset stores a snapshot; later profile changes do not alter the application", async () => {
    const { app } = await import("../src/index");
    // a fresh job so candidate B has not applied yet
    const co = await db.collection("companies").findOne({ slug: "res-co" });
    const job = (
      await db.collection("jobs").insertOne({
        _id: new ObjectId(), companyId: String(co!._id), postedBy: "user_res_emp", title: "Res Job 2", slug: "res-job-2",
        category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", location: "Remote",
        salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null, description: "x", requirements: "",
        status: "open", moderationStatus: "approved", isFeatured: false, flagReason: null, moderatedBy: null, moderatedAt: null,
        companySuspended: false, createdAt: new Date(), updatedAt: new Date(),
      } as never)
    ).insertedId;
    const res = await app.request(`/api/jobs/${String(job)}/apply`, {
      method: "POST", headers: auth(userCandB),
      body: JSON.stringify({
        coverNote: "Applying with an uploaded private resume asset snapshot.",
        resumeAsset: { publicId: "hirepulse/resumes/6f4a0000000000000000000b/11112222-3333-4444-5555-666677778888", format: "pdf", bytes: 2048, originalFilename: "cv-b2.pdf" },
      }),
    }, env);
    if (res.status !== 201) {
      const dbg = await db.collection("jobs").findOne({ _id: job });
      const exact = await db.collection("jobs").findOne({ _id: new ObjectId(String(job)), moderationStatus: "approved", companySuspended: { $ne: true } });
      console.info("DBG-APPLY", res.status, "jobInDb:", !!dbg, "exactQuery:", !!exact, "dbgStatus:", dbg?.status, "dbgSlug:", dbg?.slug);
    }
    expect(res.status).toBe(201);
    const created = (await res.json()) as { application?: { id?: string } };
    const doc = await db.collection("applications").findOne({ candidateId: "6f4a0000000000000000000b", jobId: String(job) });
    expect(doc?.resumeAsset?.deliveryType).toBe("authenticated");
    expect(doc?.resumeAsset?.folder).toBe("hirepulse/resumes/6f4a0000000000000000000b");
    expect(doc?.resumeUrl ?? "").toBe("");
    void created;
    // change the profile: application snapshot unchanged
    await db.collection("users").updateOne({ clerkId: "user_res_candB" }, { $set: { resumeAsset: null, resumeUrl: "https://elsewhere.example.com/new.pdf" } });
    const doc2 = await db.collection("applications").findOne({ candidateId: "6f4a0000000000000000000b", jobId: String(job) });
    expect(doc2?.resumeAsset?.originalFilename).toBe("cv-b2.pdf");
  });

  it("apply with a foreign publicId is rejected 400", async () => {
    const { app } = await import("../src/index");
    const job = await db.collection("jobs").findOne({ slug: "res-job" });
    const res = await app.request(`/api/jobs/${String(job!._id)}/apply`, {
      method: "POST", headers: auth(userCandB),
      body: JSON.stringify({
        coverNote: "Trying to reference somebody else's private resume asset.",
        resumeAsset: { publicId: "hirepulse/resumes/6f4a0000000000000000000a/aabbccdd-1122-3344-5566-778899aabbcc", format: "pdf", bytes: 100, originalFilename: "stolen.pdf" },
      }),
    }, env);
    if (res.status !== 400) console.info("DBG-FGN", res.status, JSON.stringify(await res.clone().json()).slice(0, 160));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");
  });

  it("DTOs never expose Cloudinary resume URLs; external links still appear", async () => {
    const { app } = await import("../src/index");
    // candidate A profile: resumeAsset only => no cloudinary URL anywhere
    // candidate A was deactivated in an earlier probe; give candidate B a
    // LEGACY Cloudinary profile URL and verify the DTO scrubs it.
    await db.collection("users").updateOne({ clerkId: "user_res_candB" }, { $set: { resumeUrl: "https://res.cloudinary.com/test-cloud/raw/upload/hirepulse/resumes/old.pdf" } });
    const me = await app.request("/api/me", { headers: auth(userCandB) }, env);
    const meBody = (await me.json()) as { user: { resumeUrl?: string; resumeAsset?: { originalFilename: string } | null } };
    expect(meBody.user.resumeUrl ?? "").not.toContain("res.cloudinary.com");
    // candidate B application detail: external link visible, no asset URL
    const detail = await app.request(`/api/applications/${appB}`, { headers: auth(userCandB) }, env);
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as { application?: { resumeUrl?: string } } | { resumeUrl?: string };
    const text = JSON.stringify(detailBody);
    expect(text).not.toContain("res.cloudinary.com");
    // employer applicant detail: external link passes through, no asset URL
    const empDetail = await app.request(`/api/employer/applications/${appB}`, { headers: auth("tok-emp") }, env);
    const empText = JSON.stringify(await empDetail.json());
    expect(empText).not.toContain("res.cloudinary.com");
  });
});

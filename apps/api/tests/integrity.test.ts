/**
 * Data integrity tests (Phase 6A STEP 8).
 * 1. Unique indexes exist for every invariant the code relies on.
 * 2. Last-admin protection survives concurrent demotion/deactivation of the
 *    last two admins (Promise.all race) - at least one active admin remains.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";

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
const TEST_DB = "hirepulse_test_integrity";

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[integrity.test] MongoDB not reachable - tests SKIPPED.");
}

const tokenOwners: Record<string, string> = {};
const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
};
const auth = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });

const mkUser = (clerkId: string, role: string, over: Record<string, unknown> = {}) => ({
  clerkId, email: `${clerkId}@t.com`, fullName: clerkId, role,
  headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "",
  isActive: over.isActive ?? true, createdAt: new Date(), updatedAt: new Date(),
});

beforeAll(async () => {
  if (!mongoAvailable) return;
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

describe.skipIf(!mongoAvailable)("unique indexes for every invariant", () => {
  it("clerkId, company slug, job slug, application jobId+candidateId, webhook svix-id", async () => {
    const expected: Array<[string, string]> = [
      ["users", "users_clerkId_unique"],
      ["companies", "companies_slug_unique"],
      ["jobs", "jobs_slug_unique"],
      ["applications", "applications_job_candidate_unique"],
      ["webhook_events", "webhook_events_svixId_unique"],
    ];
    for (const [coll, name] of expected) {
      const idxs = await db.collection(coll).listIndexes().toArray();
      const idx = idxs.find((i) => i.name === name);
      expect(idx, `missing unique index ${name} on ${coll}`).toBeDefined();
      expect(idx?.unique, `${name} must be unique`).toBe(true);
    }
  });

  it("webhook_events has the 7-day TTL index", async () => {
    const idxs = await db.collection("webhook_events").listIndexes().toArray();
    const ttl = idxs.find((i) => i.name === "webhook_events_expiresAt_ttl");
    expect(ttl).toBeDefined();
    expect(ttl?.expireAfterSeconds).toBe(0);
  });
});

describe.skipIf(!mongoAvailable)("last-admin race (Promise.all concurrent demotions)", () => {
  it("two concurrent demotions of the last two admins leave at least one active admin", async () => {
    tokenOwners["tok-race-admin1"] = "user_race_admin1";
    tokenOwners["tok-race-admin2"] = "user_race_admin2";
    const a1 = { ...mkUser("user_race_admin1", "admin"), _id: new ObjectId() };
    const a2 = { ...mkUser("user_race_admin2", "admin"), _id: new ObjectId() };
    await db.collection("users").insertMany([a1, a2] as never[]);

    const { app } = await import("../src/index");
    const demote = (targetId: string, adminToken: string) =>
      app.request(`/api/admin/users/${targetId}`, { method: "PATCH", headers: auth(adminToken), body: JSON.stringify({ isActive: false }) }, env);

    const [r1, r2] = await Promise.all([
      demote(String(a2._id), "tok-race-admin1"),
      demote(String(a1._id), "tok-race-admin2"),
    ]);
    // each admin demotes the OTHER one (self-protection prevents self-deactivation)
    const statuses = [r1.status, r2.status].sort();
    expect(statuses.every((s) => [200, 409].includes(s))).toBe(true);

    const remaining = await db.collection("users").countDocuments({ role: "admin", isActive: true, deletedAt: null });
    expect(remaining, "at least one active admin must always remain").toBeGreaterThanOrEqual(1);
    // cleanup state for later assertions in this file
    await db.collection("users").updateMany({ clerkId: { $in: ["user_race_admin1", "user_race_admin2"] } }, { $set: { isActive: true } });
  });

  it("sequential demotion of the last remaining admin is blocked with LAST_ADMIN", async () => {
    tokenOwners["tok-seq-admin"] = "user_seq_admin";
    const a = { ...mkUser("user_seq_admin", "admin"), _id: new ObjectId() };
    const victim = { ...mkUser("user_seq_victim", "admin"), _id: new ObjectId() };
    await db.collection("users").insertMany([a, victim] as never[]);
    const { app } = await import("../src/index");
    const r1 = await app.request(`/api/admin/users/${String(victim._id)}`, { method: "PATCH", headers: auth("tok-seq-admin"), body: JSON.stringify({ isActive: false }) }, env);
    expect(r1.status).toBe(200);
    const r2 = await app.request(`/api/admin/users/${String(a._id)}`, { method: "PATCH", headers: auth("tok-seq-admin"), body: JSON.stringify({ isActive: false }) }, env);
    // self-protection OR last-admin block; either way the last admin survives
    expect([409]).toContain(r2.status);
    const remaining = await db.collection("users").countDocuments({ role: "admin", isActive: true, deletedAt: null });
    expect(remaining).toBeGreaterThanOrEqual(1);
  });
});

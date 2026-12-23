/**
 * Mock-auth bypass hardening tests (Phase 4 STEP 2a).
 * The bypass activates ONLY when ALL of: MOCK_CLERK_AUTH=1, the Clerk secret
 * key is the known placeholder, and the request host is localhost/127.0.0.1.
 * Real MongoDB; @clerk/backend is mocked (mock tokens never reach it).
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";

vi.mock("@clerk/backend", () => ({
  verifyToken: async () => {
    const err = new Error("Token is invalid") as Error & { name: string };
    err.name = "TokenVerificationError";
    throw err;
  },
  createClerkClient: () => ({ users: { getUser: async () => ({}) } }),
}));

let client: MongoClient;
let db: Db;
let mongoAvailable = false;

const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017";
const TEST_DB = "hirepulse_test";
const CANDIDATE_ID = new ObjectId();
const CLERK_ID = "user_cand_hardening";
const candidate = {
  _id: CANDIDATE_ID,
  clerkId: CLERK_ID,
  email: "hardening@example.com",
  fullName: "Hardening Candidate",
  role: "candidate",
  headline: "",
  skills: [],
  experienceSummary: "",
  portfolioUrl: "",
  resumeUrl: "",
  avatarUrl: "",
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const baseEnv = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_local_placeholder",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
  MOCK_CLERK_AUTH: "1",
};

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[mock-auth.test] MongoDB not reachable - tests SKIPPED.");
}

beforeAll(async () => {
  if (!mongoAvailable) return;
  await db.collection("users").deleteMany({ clerkId: CLERK_ID });
  await db.collection("users").insertOne(candidate as never);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

describe.skipIf(!mongoAvailable)("mock auth bypass hardening", () => {
  it("activates when ALL conditions hold (flag + placeholder key + localhost)", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(
      "http://localhost:8787/api/me",
      { headers: { Authorization: `Bearer mock:${CLERK_ID}` } },
      baseEnv,
    );
    expect(res.status).toBe(200);
  });

  it("activates for 127.0.0.1 as well", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(
      "http://127.0.0.1:8787/api/me",
      { headers: { Authorization: `Bearer mock:${CLERK_ID}` } },
      baseEnv,
    );
    expect(res.status).toBe(200);
  });

  it("is rejected when MOCK_CLERK_AUTH is unset", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(
      "http://localhost:8787/api/me",
      { headers: { Authorization: `Bearer mock:${CLERK_ID}` } },
      { ...baseEnv, MOCK_CLERK_AUTH: undefined },
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string; details: { reason: string } } };
    expect(body.error.code).toBe("INVALID_TOKEN");
    expect(body.error.details.reason).toBe("mock auth disabled");
  });

  it("is rejected when the Clerk secret key is not the known placeholder", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(
      "http://localhost:8787/api/me",
      { headers: { Authorization: `Bearer mock:${CLERK_ID}` } },
      { ...baseEnv, CLERK_SECRET_KEY: "sk_test_aRealSecretFromClerkDashboard" },
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_TOKEN");
  });

  it("is rejected when the Clerk secret key is a live key", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(
      "http://localhost:8787/api/me",
      { headers: { Authorization: `Bearer mock:${CLERK_ID}` } },
      { ...baseEnv, CLERK_SECRET_KEY: "sk_live_productionkey" },
    );
    expect(res.status).toBe(401);
  });

  it("is rejected when the request host is not localhost", async () => {
    const { app } = await import("../src/index");
    const res = await app.request(
      "https://hirepulse.example.com/api/me",
      { headers: { Authorization: `Bearer mock:${CLERK_ID}` } },
      baseEnv,
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_TOKEN");
  });
});

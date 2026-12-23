/**
 * Authorization matrix test (Phase 6A STEP 1).
 *
 * 1. Route registry: enumerates every route registered on the Hono app and
 *    fails if it is missing from src/access-matrix.ts (or vice versa) - a new
 *    route cannot be added without declaring its access level.
 * 2. Role matrix: every route is probed with no token, each wrong role's
 *    token, a role-null user and a deactivated user; statuses must match the
 *    declared access level, never 500, never leak data.
 * 3. Uniform error bodies: every 401/403/404 uses {error:{code,message}}.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { ACCESS_MATRIX, matrixBody, type AccessLevel } from "../src/access-matrix";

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
const TEST_DB = "hirepulse_test_matrix";

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[access-matrix.test] MongoDB not reachable - tests SKIPPED.");
}

// Fixed ids referenced by the matrix so "valid-looking params" are stable.
const OID_JOB = "6f10000000000000000000a1";
const OID_APP = "6f20000000000000000000b1";
const OID_COMPANY = "6f30000000000000000000c1";
const SLUG = "matrix-job";
const COMPANY_SLUG = "matrix-company";

const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
};

const auth = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });

const user = (over: Record<string, unknown> & { _id?: ObjectId }) => ({
  headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "",
  isActive: true, createdAt: new Date(), updatedAt: new Date(), ...over,
});

beforeAll(async () => {
  if (!mongoAvailable) return;
  tokenOwners["tok-cand"] = "user_matrix_cand";
  tokenOwners["tok-emp"] = "user_matrix_emp";
  tokenOwners["tok-admin"] = "user_matrix_admin";
  tokenOwners["tok-norole"] = "user_matrix_norole";
  tokenOwners["tok-deact"] = "user_matrix_deact";
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);
  const users = [
    user({ _id: new ObjectId(), clerkId: "user_matrix_cand", email: "c@m.com", fullName: "Matrix Cand", role: "candidate" }),
    user({ _id: new ObjectId(), clerkId: "user_matrix_emp", email: "e@m.com", fullName: "Matrix Emp", role: "employer" }),
    user({ _id: new ObjectId(), clerkId: "user_matrix_admin", email: "a@m.com", fullName: "Matrix Admin", role: "admin" }),
    user({ _id: new ObjectId(), clerkId: "user_matrix_norole", email: "n@m.com", fullName: "No Role", role: null }),
    user({ _id: new ObjectId(), clerkId: "user_matrix_deact", email: "d@m.com", fullName: "Deactivated", role: "candidate", isActive: false }),
  ];
  await db.collection("users").insertMany(users as never[]);
  const now = new Date();
  const coId = new ObjectId(OID_COMPANY);
  await db.collection("companies").insertOne({
    _id: coId, ownerId: "user_matrix_emp", name: "Matrix Co", slug: COMPANY_SLUG, website: "", description: "", logoUrl: "", location: "",
    isVerified: true, isSuspended: false, suspendReason: null, suspendedAt: null, suspendedBy: null, verifiedBy: null, verifiedAt: null,
    createdAt: now, updatedAt: now,
  } as never);
  await db.collection("jobs").insertOne({
    _id: new ObjectId(OID_JOB), companyId: String(coId), postedBy: "user_matrix_emp", title: "Matrix Job", slug: SLUG,
    category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", location: "Remote",
    salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null,
    description: "Matrix fixture job used by the authorization registry tests.", requirements: "",
    status: "open", moderationStatus: "approved", isFeatured: false, flagReason: null,
    moderatedBy: null, moderatedAt: null, companySuspended: false, createdAt: now, updatedAt: now,
  } as never);
  await db.collection("applications").insertOne({
    _id: new ObjectId(OID_APP), jobId: OID_JOB, candidateId: String(users[0]!._id), companyId: String(coId),
    jobTitle: "Matrix Job", companyName: "Matrix Co", stage: "submitted", coverNote: "Matrix fixture.",
    portfolioUrl: "", resumeUrl: "https://c.example.com/cv.pdf", createdAt: now, updatedAt: now,
  } as never);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

// ---------------------------------------------------------------------------
// 1. Registry: app routes === matrix
// ---------------------------------------------------------------------------
describe("route registry", () => {
  it("every registered route is declared in the matrix (no undeclared routes)", async () => {
    const { app } = await import("../src/index");
    await app.request("/api/health", {}, env); // force sub-app resolution
    const routes = (app as unknown as { routes: Array<{ path: string; method: string }> }).routes;
    const registered = new Set(
      routes
        .filter((r) => !["ALL", "MIDDLEWARE"].includes(r.method))
        .map((r) => `${r.method} ${r.path}`),
    );
    const declared = new Set(ACCESS_MATRIX.map((e) => `${e.method} ${e.path}`));
    const undeclared = [...registered].filter((r) => !declared.has(r));
    expect(undeclared, `routes not in access-matrix.ts: ${undeclared.join(", ")}`).toEqual([]);
    expect(registered.size).toBeGreaterThan(30);
  });

  it("every matrix entry exists on the app (no stale declarations)", async () => {
    const { app } = await import("../src/index");
    await app.request("/api/health", {}, env);
    const routes = (app as unknown as { routes: Array<{ path: string; method: string }> }).routes;
    const registered = new Set(
      routes.filter((r) => !["ALL", "MIDDLEWARE"].includes(r.method)).map((r) => `${r.method} ${r.path}`),
    );
    const stale = ACCESS_MATRIX.map((e) => `${e.method} ${e.path}`).filter((r) => !registered.has(r));
    expect(stale, `matrix entries not registered: ${stale.join(", ")}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 2. Role matrix
// ---------------------------------------------------------------------------
const IDENTITIES: Array<{ label: string; token: string | null }> = [
  { label: "visitor", token: null },
  { label: "candidate", token: "tok-cand" },
  { label: "employer", token: "tok-emp" },
  { label: "admin", token: "tok-admin" },
  { label: "role-null", token: "tok-norole" },
  { label: "deactivated", token: "tok-deact" },
];

/** Declared expectation for (access level, identity label). */
function expectStatus(access: AccessLevel, identity: string, res: Response): { ok: boolean; why: string } {
  const s = res.status;
  if (s >= 500) return { ok: false, why: `500 on ${access}/${identity}` };
  switch (access) {
    case "public":
      if (s === 401 || s === 403) return { ok: false, why: `public route returned ${s} for ${identity}` };
      return { ok: true, why: "" };
    case "webhook":
      // signature-only: unsigned => 401; anything else must not be 500
      if (identity === "visitor") return { ok: s === 401, why: `webhook unsigned expected 401 got ${s}` };
      return { ok: true, why: "" };
    case "authenticated":
    case "anyRole": {
      if (identity === "visitor") return { ok: s === 401, why: `expected 401 got ${s}` };
      if (identity === "deactivated") return { ok: s === 403, why: `deactivated expected 403 got ${s}` };
      if (access === "anyRole" && identity === "role-null") return { ok: s === 403, why: `role-null on anyRole expected 403 got ${s}` };
      return { ok: s !== 401 && s !== 403, why: `authenticated user got ${s}` };
    }
    case "candidate":
    case "employer":
    case "admin": {
      if (identity === "visitor") return { ok: s === 401, why: `expected 401 got ${s}` };
      if (identity === "deactivated") return { ok: s === 403, why: `deactivated expected 403 got ${s}` };
      if (identity === "role-null") return { ok: s === 403, why: `role-null expected 403 got ${s}` };
      if (identity === access) return { ok: s !== 401 && s !== 403, why: `correct role got ${s}` };
      return { ok: s === 403, why: `wrong role expected 403 got ${s}` };
    }
  }
}

function fillParams(path: string, params?: Record<string, string>): string {
  return path.replace(/:(\w+)/g, (_m, name) => params?.[name] ?? "1");
}

describe("role matrix over every declared route", () => {
  it("public routes respond normally to every identity", async () => {
    const { app } = await import("../src/index");
    for (const entry of ACCESS_MATRIX.filter((e) => e.access === "public")) {
      const path = fillParams(entry.path, entry.params);
      for (const id of IDENTITIES) {
        const res = await app.request(path, { method: entry.method, headers: id.token ? auth(id.token) : undefined, body: matrixBody(entry.method, entry.path) ? JSON.stringify(matrixBody(entry.method, entry.path)) : undefined }, env);
        const verdict = expectStatus(entry.access, id.label, res);
        if (!verdict.ok) console.info("DEBUG", entry.method, path, id.label, res.status, JSON.stringify(await res.clone().json().catch(() => null)));
        expect(verdict.ok, `${entry.method} ${path} [${id.label}]: ${verdict.why}`).toBe(true);
      }
    }
  });

  it("webhook rejects unsigned deliveries with 401", async () => {
    const { app } = await import("../src/index");
    const res = await app.request("/api/webhooks/clerk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "user.created" }) }, env);
    expect(res.status).toBe(401);
  });

  it("authenticated/anyRole routes: 401 visitor, 403 deactivated, role rules as declared", async () => {
    const { app } = await import("../src/index");
    for (const entry of ACCESS_MATRIX.filter((e) => e.access === "authenticated" || e.access === "anyRole")) {
      const path = fillParams(entry.path, entry.params);
      for (const id of IDENTITIES) {
        const body = matrixBody(entry.method, entry.path);
        const res = await app.request(path, { method: entry.method, headers: id.token ? auth(id.token) : { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }, env);
        const verdict = expectStatus(entry.access, id.label, res);
        expect(verdict.ok, `${entry.method} ${path} [${id.label}]: ${verdict.why}`).toBe(true);
        // The onboard probe legitimately assigns role "candidate" to the
        // role-null fixture; restore it so later probes still see role null.
        if (entry.path === "/api/me/onboard" && id.label === "role-null") {
          await db.collection("users").updateOne({ clerkId: "user_matrix_norole" }, { $set: { role: null } });
        }
      }
    }
  });

  it("role-guarded routes: exact 401/403 grid, correct role never blocked, never 500", async () => {
    const { app } = await import("../src/index");
    // the /me/onboard probe legitimately set role "candidate" on the fixture
    await db.collection("users").updateOne({ clerkId: "user_matrix_norole" }, { $set: { role: null } });
    for (const entry of ACCESS_MATRIX.filter((e) => ["candidate", "employer", "admin"].includes(e.access))) {
      const path = fillParams(entry.path, entry.params);
      for (const id of IDENTITIES) {
        const body = matrixBody(entry.method, entry.path);
        const res = await app.request(path, { method: entry.method, headers: id.token ? auth(id.token) : { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }, env);
        const verdict = expectStatus(entry.access, id.label, res);
        expect(verdict.ok, `${entry.method} ${path} [${id.label}]: ${verdict.why} (status ${res.status})`).toBe(true);
        if (res.status >= 400) {
          const cloned = res.clone();
          const shape = (await cloned.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
          expect(shape?.error?.code, `${entry.method} ${path} [${id.label}] non-2xx must use the standard error shape`).toBeTruthy();
          expect(shape?.error?.message).toBeTruthy();
        }
      }
    }
  });

  it("invalid id path params give clean 404s for the correct role (no 500, standard shape)", async () => {
    const { app } = await import("../src/index");
    const probes: Array<[string, string, string]> = [
      ["GET", `/api/admin/jobs/not-an-id`, "tok-admin"],
      ["PATCH", `/api/admin/users/zzz`, "tok-admin"],
      ["GET", `/api/employer/applications/%20%20`, "tok-emp"],
      ["GET", `/api/applications/00000000000000000000000z`, "tok-cand"],
      ["GET", `/api/jobs/zzz-not-a-slug-or-id`, "tok-admin"],
    ];
    for (const [method, path, token] of probes) {
      const res = await app.request(path, { method, headers: auth(token), body: method !== "GET" ? JSON.stringify({}) : undefined }, env);
      expect(res.status, `${method} ${path}`).toBe(404);
      const shape = (await res.json()) as { error: { code: string; message: string } };
      expect(shape.error.code).toBeTruthy();
    }
  });

  it("401/403/404 bodies are uniform: error.code + error.message, no extra resource hints", async () => {
    const { app } = await import("../src/index");
    const samples = [
      await app.request("/api/admin/overview", {}, env), // 401
      await app.request("/api/admin/overview", { headers: auth("tok-cand") }, env), // 403
      await app.request(`/api/applications/${OID_APP}`, { headers: auth("tok-emp") }, env), // 403 (wrong role)
    ];
    const bodies = [];
    for (const res of samples) {
      const b = (await res.json()) as { error: { code: string; message: string } };
      expect(Object.keys(b)).toEqual(["error"]);
      expect(typeof b.error.code).toBe("string");
      expect(typeof b.error.message).toBe("string");
      bodies.push(b);
    }
    // 401 and 403 share exactly the same envelope keys
    expect(Object.keys(bodies[0]!.error).sort()).toEqual(Object.keys(bodies[1]!.error).sort());
  });
});

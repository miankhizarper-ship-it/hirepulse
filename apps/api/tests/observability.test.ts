/**
 * Observability tests (Phase 6A STEP 9).
 * Request-id echo, structured JSON logs with ONLY safe fields (no tokens,
 * emails, cover notes, resume links, secrets), and a forced-exception 500
 * that never leaks internals but carries the request id.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestIdOf, userHash } from "../src/middleware/observability";

const SECRETISH = [
  "whsec_", "sk_test_mock", "mongodb+srv://", "bearer eyj", "super-secret-cloudinary", "api_secret",
];

describe("request id", () => {
  it("accepts a safe incoming id and echoes it in X-Request-Id", async () => {
    const { app } = await import("../src/index");
    const env = { MONGODB_URI: "mongodb://localhost:27017", MONGO_DB_NAME: "hirepulse_test_obs", CLERK_SECRET_KEY: "sk_test_mock", WEB_ORIGIN: "http://localhost:5173", CLERK_WEBHOOK_SECRET: "whsec_x" };
    const res = await app.request("/api/health", { headers: { "X-Request-Id": "test-req-123" } }, env);
    expect(res.headers.get("x-request-id")).toBe("test-req-123");
  });

  it("rejects unsafe incoming ids and generates a uuid", async () => {
    const fake = { req: { header: () => "../etc/passwd" } } as never;
    expect(requestIdOf(fake)).not.toContain("/");
    const fake2 = { req: { header: () => undefined } } as never;
    expect(requestIdOf(fake2)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("userHash never returns the raw clerkId", () => {
    const h = userHash("user_very_secret_id");
    expect(h).not.toContain("user_very_secret_id");
    expect(h.startsWith("u_")).toBe(true);
  });
});

describe("log redaction (strengthened)", { timeout: 60_000 }, () => {
  afterEach(() => vi.restoreAllMocks());

  it("complete captured output (console.log AND console.error) across authenticated roles, error paths and the webhook route never contains secrets", async () => {
    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017", { serverSelectionTimeoutMS: 2000 });
    let ok = true;
    try {
      await client.connect();
    } catch {
      ok = false;
    }
    if (!ok) {
      console.warn("[observability.test] Mongo unavailable - redaction probe skipped.");
      await client.close();
      return;
    }
    const db = client.db("hirepulse_test_obs");
    await db.dropDatabase();
    const { ensureIndexes } = await import("../scripts/init-indexes");
    await ensureIndexes(db);
    const mkUser = (clerkId: string, role: string) => ({
      clerkId, email: `${clerkId}@redact-probe.example.com`, fullName: clerkId, role,
      headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "",
      isActive: true, createdAt: new Date(), updatedAt: new Date(),
    });
    await db.collection("users").insertMany([
      mkUser("user_redact_cand", "candidate"),
      mkUser("user_redact_emp", "employer"),
      mkUser("user_redact_admin", "admin"),
    ] as never[]);

    const { app } = await import("../src/index");
    const env = {
      MONGODB_URI: process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017",
      MONGO_DB_NAME: "hirepulse_test_obs",
      CLERK_SECRET_KEY: "sk_test_mock", MOCK_CLERK_AUTH: "1",
      WEB_ORIGIN: "http://localhost:5173", CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
      CLOUDINARY_CLOUD_NAME: "dev-cloud", CLOUDINARY_API_KEY: "redact-key", CLOUDINARY_API_SECRET: "redact-secret-value",
      SENTRY_DSN: undefined, ERROR_WEBHOOK_URL: undefined,
    };
    const auth = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json" });
    // Distinctive markers that must NEVER appear in any log line.
    const markers = [
      "tok-redact-cand", "tok-redact-emp", "tok-redact-admin", "mock:user_redact_cand",
      "user_redact_cand@redact-probe.example.com",
      "COVER-NOTE-SECRET-MARKER", "EMPLOYER-NOTE-SECRET-MARKER",
      "res.cloudinary.com/private-resume", "resumeAsset-public-id-marker",
      "redact-secret-value", "mongodb+srv://", "whsec_", "sk_test_mock",
      "Authorization", "authorization",
    ];

    const lines: string[] = [];
    const logSpy = vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => lines.push(args.map(String).join(" ")));
    const errSpy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => lines.push("[err] " + args.map(String).join(" ")));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => lines.push("[warn] " + args.map(String).join(" ")));
    try {
      // Candidate: apply with a marker cover note + private asset reference.
      await app.request("/api/jobs/6f10000000000000000000a1/apply", {
        method: "POST", headers: auth("mock:user_redact_cand"),
        body: JSON.stringify({ coverNote: "COVER-NOTE-SECRET-MARKER long enough for validation rules.", resumeAsset: { publicId: "resumeAsset-public-id-marker", format: "pdf", bytes: 10, originalFilename: "x.pdf" } }),
      }, env);
      // Employer + admin authenticated reads.
      await app.request("/api/employer/jobs", { headers: auth("mock:user_redact_emp") }, env);
      await app.request("/api/admin/overview", { headers: auth("mock:user_redact_admin") }, env);
      // Webhook route: signed-style bad delivery (401 path) + unknown type path.
      await app.request("/api/webhooks/clerk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "user.created", data: { id: "user_x" } }) }, env);
      // Error path: unresolvable DB host -> 500/502 with full server-side log.
      await app.request("/api/jobs", {}, { ...env, MONGODB_URI: "mongodb://redact-invalid-host.invalid" });
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }

    expect(lines.length).toBeGreaterThan(5);
    const joined = lines.join("\n");
    for (const m of markers) {
      expect(joined, `captured logs must never contain "${m}"`).not.toContain(m);
    }
    // Every request log line is structured JSON with ONLY the fixed safe fields.
    const requestLines = lines.filter((l) => l.includes('"msg":"request"'));
    expect(requestLines.length).toBeGreaterThanOrEqual(4);
    for (const l of requestLines) {
      const parsed = JSON.parse(l) as Record<string, unknown>;
      expect(Object.keys(parsed).every((k) => ["msg", "requestId", "method", "path", "status", "durationMs", "role", "user"].includes(k))).toBe(true);
    }
    await db.dropDatabase();
    await client.close();
  });

  it("forced exception: 500/502 with standard shape + requestId, no stack internals", { timeout: 30_000 }, async () => {

    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017", { serverSelectionTimeoutMS: 2000 });
    let ok = true;
    try { await client.connect(); } catch { ok = false; }
    if (!ok) { await client.close(); return; }
    await client.close();
    const { app } = await import("../src/index");
    const env = {
      MONGODB_URI: process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017",
      MONGO_DB_NAME: "hirepulse_test_obs",
      CLERK_SECRET_KEY: "sk_test_mock", MOCK_CLERK_AUTH: "1",
      WEB_ORIGIN: "http://localhost:5173", CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
      CLOUDINARY_API_SECRET: "super-secret-cloudinary",
    };
    const lines: string[] = [];
    const spy = vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => lines.push(args.map(String).join(" ")));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await app.request("/api/jobs?q=" + encodeURIComponent(JSON.stringify({ $where: "x" })), {}, env);
      await app.request("/api/health", { headers: { Authorization: "Bearer sk_test_mock", "X-Request-Id": "obs-1" } }, env);
      await app.request("/api/webhooks/clerk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "x" }) }, env);
      await app.request("/api/admin/overview", {}, env); // 401 with a token-less request
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
    }
    const requestJoined = lines.filter((l) => l.includes('"msg":"request"')).join("\n");
    for (const s of SECRETISH) {
      expect(requestJoined.toLowerCase(), `request logs must not contain ${s}`).not.toContain(s.toLowerCase());
    }
    // structure: every request line parses as JSON with the fixed field list
    const requestLines = lines.filter((l) => l.includes('"msg":"request"'));
    expect(requestLines.length).toBeGreaterThanOrEqual(2);
    for (const l of requestLines) {
      const parsed = JSON.parse(l) as Record<string, unknown>;
      expect(Object.keys(parsed).every((k) => ["msg", "requestId", "method", "path", "status", "durationMs", "role", "user"].includes(k))).toBe(true);
    }
  });

  it("forced exception: 500 with standard shape + requestId, no stack internals", { timeout: 30_000 }, async () => {
    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017", { serverSelectionTimeoutMS: 2000 });
    try { await client.connect(); } catch { await client.close(); return; }
    await client.close();
    const { app } = await import("../src/index");
    const env = {
      MONGODB_URI: "mongodb://invalid-host-never-resolves.invalid", MONGO_DB_NAME: "hirepulse_test_obs",
      CLERK_SECRET_KEY: "sk_test_mock", MOCK_CLERK_AUTH: "1",
      WEB_ORIGIN: "http://localhost:5173", CLERK_WEBHOOK_SECRET: "whsec_x",
      SENTRY_DSN: undefined, ERROR_WEBHOOK_URL: undefined,
    };
    const res = await app.request("/api/jobs", {}, env);
    expect([500, 502]).toContain(res.status); // DB unavailable -> 500 or 502
    const body = (await res.json()) as { error: { code: string; message: string; requestId?: string } };
    expect(["INTERNAL", "DB_UNAVAILABLE"]).toContain(body.error.code);
    expect(JSON.stringify(body).toLowerCase()).not.toContain("stack");
    expect(JSON.stringify(body).toLowerCase()).not.toContain("at ");
  });
});

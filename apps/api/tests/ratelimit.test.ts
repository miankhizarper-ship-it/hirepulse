/**
 * Rate limiting tests (Phase 6A STEP 4).
 * Tests exercise the FALLBACK (in-memory) path because Workers Rate Limiting
 * bindings only exist in a deployed Worker runtime. The binding path is unit
 * tested with a fake binding object.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, resetRateLimiter, type RateLimitBinding } from "../src/middleware/ratelimit";
import type { Env } from "../src/env";

const fakeEnv = { MONGODB_URI: "mongodb://localhost:27017" } as unknown as Env;

beforeEach(() => resetRateLimiter());

describe("checkRateLimit - memory fallback", () => {
  it("allows up to the limit then rejects with retryAfterSeconds", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await checkRateLimit(fakeEnv, "me_writes", "k1", { limit: 3, windowSeconds: 60 });
      expect(r.ok).toBe(true);
      expect(r.backend).toBe("memory");
    }
    const blocked = await checkRateLimit(fakeEnv, "me_writes", "k1", { limit: 3, windowSeconds: 60 });
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it("keys are isolated per key and per bucket", async () => {
    const a = await checkRateLimit(fakeEnv, "uploads_sign", "key-a", { limit: 1, windowSeconds: 60 });
    const b = await checkRateLimit(fakeEnv, "uploads_sign", "key-b", { limit: 1, windowSeconds: 60 });
    expect(a.ok && b.ok).toBe(true);
    const a2 = await checkRateLimit(fakeEnv, "uploads_sign", "key-a", { limit: 1, windowSeconds: 60 });
    expect(a2.ok).toBe(false);
    // different bucket, same key: independent counter
    const c = await checkRateLimit(fakeEnv, "apply", "key-a", { limit: 1, windowSeconds: 60 });
    expect(c.ok).toBe(true);
  });

  it("window reset allows again after the window passes (virtual clock)", async () => {
    const first = await checkRateLimit(fakeEnv, "company_writes", "w", { limit: 1, windowSeconds: 3600 });
    expect(first.ok).toBe(true);
    const second = await checkRateLimit(fakeEnv, "company_writes", "w", { limit: 1, windowSeconds: 3600 });
    expect(second.ok).toBe(false);
    // simulate window expiry with a virtual clock
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 3601_000);
    const third = await checkRateLimit(fakeEnv, "company_writes", "w", { limit: 1, windowSeconds: 3600 });
    vi.useRealTimers();
    expect(third.ok).toBe(true);
  });
});

describe("checkRateLimit - binding path (fake binding)", () => {
  it("uses the binding when configured and reports backend=binding", async () => {
    let calls = 0;
    const binding: RateLimitBinding = {
      async limit({ key }) {
        calls++;
        expect(key.startsWith("apply:")).toBe(true);
        return { success: calls <= 2 };
      },
    };
    const env = { ...fakeEnv, RL_APPLY: binding } as unknown as Env;
    const r1 = await checkRateLimit(env, "apply", "u1");
    const r2 = await checkRateLimit(env, "apply", "u1");
    const r3 = await checkRateLimit(env, "apply", "u1");
    expect(r1.ok && r2.ok).toBe(true);
    expect(r3.ok).toBe(false);
    expect(r3.backend).toBe("binding");
    expect(r3.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(calls).toBe(3);
  });

  it("falls back to memory when the binding throws (abuse protection must not fail requests)", async () => {
    const binding: RateLimitBinding = {
      async limit() {
        throw new Error("binding unavailable");
      },
    };
    const env = { ...fakeEnv, RL_JOB_CREATE: binding } as unknown as Env;
    const r = await checkRateLimit(env, "job_create", "u2");
    expect(r.ok).toBe(true);
    expect(r.backend).toBe("memory");
  });
});

describe("integration: route throttling over the abstraction", () => {
  it("apply bucket returns 429 with Retry-After and the standard error shape", async () => {
    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017", { serverSelectionTimeoutMS: 2000 });
    let available = true;
    try {
      await client.connect();
    } catch {
      available = false;
    }
    if (!available) {
      console.warn("[ratelimit.test] Mongo unavailable - skipping integration part.");
      await client.close();
      return;
    }
    const db = client.db("hirepulse_test_ratelimit");
    await db.dropDatabase();
    const { ensureIndexes } = await import("../scripts/init-indexes");
    await ensureIndexes(db);
    await db.collection("users").insertOne({
      clerkId: "user_rl_cand", email: "rl@t.com", fullName: "RL Cand", role: "candidate",
      headline: "", skills: [], experienceSummary: "", portfolioUrl: "", resumeUrl: "", avatarUrl: "",
      isActive: true, createdAt: new Date(), updatedAt: new Date(),
    } as never);
    const { app } = await import("../src/index");
    const env = {
      MONGODB_URI: process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017",
      MONGO_DB_NAME: "hirepulse_test_ratelimit",
      CLERK_SECRET_KEY: "sk_test_local_placeholder",
      MOCK_CLERK_AUTH: "1",
      CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
      WEB_ORIGIN: "http://localhost:5173",
      CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
    };
    const headers = { Authorization: "Bearer mock:user_rl_cand", "Content-Type": "application/json" };
    const body = JSON.stringify({ coverNote: "Rate limit probe note, long enough for validation." });
    let saw429: Response | null = null;
    for (let i = 0; i < 12; i++) {
      const res = await app.request("/api/jobs/6f10000000000000000000a1/apply", { method: "POST", headers, body }, env);
      if (res.status === 429) {
        saw429 = res;
        break;
      }
      const t = await res.clone().text();
      if (i === 0 || i === 11) console.info("DBG-RL", i, res.status, t.slice(0, 120));
      await res.body?.cancel().catch(() => undefined);
    }
    expect(saw429).not.toBeNull();
    expect(saw429!.headers.get("retry-after")).toBeTruthy();
    const shape = (await saw429!.json()) as { error: { code: string; message: string } };
    expect(shape.error.code).toBeTruthy();
    expect(shape.error.message).toBeTruthy();
    await db.dropDatabase();
    await client.close();
  });
});

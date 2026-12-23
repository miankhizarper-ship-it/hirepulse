/**
 * API tests. @clerk/backend and ./mongo are mocked; handler logic, guards and
 * validation run for real via Hono's app.request().
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/mongo", () => import("./mocks/mongo"));
vi.mock("@clerk/backend", () => import("./mocks/clerk"));

import type { UserDoc } from "@hirepulse/shared";

let mockUsers: UserDoc[];

const makeUser = (overrides: Partial<UserDoc> = {}): UserDoc => ({
  clerkId: "user_test123",
  email: "tester@example.com",
  fullName: "Test User",
  role: null,
  headline: "",
  skills: [],
  experienceSummary: "",
  portfolioUrl: "",
  resumeUrl: "",
  avatarUrl: "",
  isActive: true,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

const mockEnv = {
  MONGODB_URI: "mongodb://localhost:27017",
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  // svix requires a base64-encoded secret; this is base64 of 32 zero bytes.
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
};

/** Import after mocks are registered. */
async function setup() {
  const { app } = await import("../src/index");
  const mocks = await import("./mocks/mongo");
  const clerkMocks = await import("./mocks/clerk");
  return { app, mocks, clerkMocks };
}

const authHeader = (token = "good-token") => ({ Authorization: `Bearer ${token}` });

type Body = {
  error: { code: string; message: string; details?: unknown };
  user?: { clerkId: string; role: string | null; fullName: string; headline: string; skills: string[] };
  ok?: boolean;
};

const WHSEC = "whsec_" + btoa("0".repeat(32));

beforeEach(async () => {
  const { mocks, clerkMocks } = await setup();
  mocks.resetCollections();
  mockUsers = [makeUser()];
  mocks.__setUsers(mockUsers);
  clerkMocks.__setValidToken(true);
});

describe("authenticate middleware", () => {
  it("401 UNAUTHORIZED when the Authorization header is missing", async () => {
    const { app } = await setup();
    const res = await app.request("/api/me", { method: "GET" }, mockEnv);
    expect(res.status).toBe(401);
    const body = (await res.json()) as Body;
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("401 INVALID_TOKEN when the token fails Clerk verification", async () => {
    const { app, clerkMocks } = await setup();
    clerkMocks.__setValidToken(false);
    const res = await app.request("/api/me", { method: "GET", headers: authHeader("bad-token") }, mockEnv);
    expect(res.status).toBe(401);
    const body = (await res.json()) as Body;
    expect(body.error.code).toBe("INVALID_TOKEN");
  });

  it("403 USER_DEACTIVATED for deactivated users", async () => {
    const { app, mocks } = await setup();
    mocks.__setUsers([makeUser({ isActive: false })]);
    const res = await app.request("/api/me", { method: "GET", headers: authHeader() }, mockEnv);
    expect(res.status).toBe(403);
    const body = (await res.json()) as Body;
    expect(body.error.code).toBe("USER_DEACTIVATED");
  });

  it("200 and returns the profile when authenticated", async () => {
    const { app } = await setup();
    const res = await app.request("/api/me", { method: "GET", headers: authHeader() }, mockEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body.user!.clerkId).toBe("user_test123");
    expect(body.user!.role).toBeNull();
  });
});

describe("requireRole", () => {
  it("403 FORBIDDEN_ROLE when role is null (pre-onboarding)", async () => {
    const { app } = await setup();
    const res = await app.request("/api/candidate/ping", { method: "GET", headers: authHeader() }, mockEnv);
    expect(res.status).toBe(403);
    const body = (await res.json()) as Body;
    expect(body.error.code).toBe("FORBIDDEN_ROLE");
  });

  it("403 FORBIDDEN_ROLE when the role does not match", async () => {
    const { app, mocks } = await setup();
    mocks.__setUsers([makeUser({ role: "candidate" })]);
    const res = await app.request("/api/admin/ping", { method: "GET", headers: authHeader() }, mockEnv);
    expect(res.status).toBe(403);
    expect(((await res.json()) as Body).error.code).toBe("FORBIDDEN_ROLE");
  });

  it.each(["candidate", "employer", "admin"] as const)(
    "200 for GET /api/%s/ping when the role matches",
    async (role) => {
      const { app, mocks } = await setup();
      mocks.__setUsers([makeUser({ role })]);
      const res = await app.request(`/api/${role}/ping`, { method: "GET", headers: authHeader() }, mockEnv);
      expect(res.status).toBe(200);
      expect(((await res.json()) as Body).ok).toBe(true);
    },
  );
});

describe("PATCH /api/me", () => {
  it("rejects role / clerkId / email / isActive changes with 400", async () => {
    const { app, mocks } = await setup();
    const res = await app.request(
      "/api/me",
      {
        method: "PATCH",
        headers: { ...authHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({ role: "admin", clerkId: "user_evil", email: "evil@x.com", isActive: false }),
      },
      mockEnv,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as Body;
    expect(body.error.code).toBe("VALIDATION_ERROR");
    // The store was untouched.
    expect(mocks.__getUsers()[0]!.role).toBeNull();
    expect(mocks.__getUsers()[0]!.clerkId).toBe("user_test123");
    expect(mocks.__getUsers()[0]!.isActive).toBe(true);
  });

  it("updates whitelisted fields only", async () => {
    const { app, mocks } = await setup();
    const res = await app.request(
      "/api/me",
      {
        method: "PATCH",
        headers: { ...authHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: "New Name",
          headline: "Full-stack engineer",
          skills: ["react", "typescript"],
        }),
      },
      mockEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body.user!.fullName).toBe("New Name");
    expect(body.user!.headline).toBe("Full-stack engineer");
    expect(body.user!.skills).toEqual(["react", "typescript"]);
    expect(mocks.__getUsers()[0]!.role).toBeNull();
  });
});

describe("POST /api/me/onboard", () => {
  it("sets the role once and mirrors it to Clerk publicMetadata", async () => {
    const { app, clerkMocks } = await setup();
    const res = await app.request(
      "/api/me/onboard",
      {
        method: "POST",
        headers: { ...authHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({ role: "candidate" }),
      },
      mockEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body.user!.role).toBe("candidate");
    expect(clerkMocks.__getMirroredRole()).toBe("candidate");
  });

  it("409 CONFLICT on a second onboarding attempt", async () => {
    const { app, mocks } = await setup();
    mocks.__setUsers([makeUser({ role: "employer" })]);
    const res = await app.request(
      "/api/me/onboard",
      {
        method: "POST",
        headers: { ...authHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({ role: "candidate" }),
      },
      mockEnv,
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as Body).error.code).toBe("CONFLICT");
  });

  it("400 when body role is admin (admin can never self-onboard)", async () => {
    const { app, mocks } = await setup();
    const res = await app.request(
      "/api/me/onboard",
      {
        method: "POST",
        headers: { ...authHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({ role: "admin" }),
      },
      mockEnv,
    );
    expect(res.status).toBe(400);
    expect(mocks.__getUsers()[0]!.role).toBeNull();
  });

  it("400 on unknown/invalid payloads", async () => {
    const { app } = await setup();
    const res = await app.request(
      "/api/me/onboard",
      {
        method: "POST",
        headers: { ...authHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({ role: "astronaut" }),
      },
      mockEnv,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as Body).error.code).toBe("VALIDATION_ERROR");
  });
});

describe("POST /api/webhooks/clerk", () => {
  const payload = JSON.stringify({
    type: "user.created",
    data: {
      id: "user_webhook1",
      email_addresses: [{ id: "email_1", email_address: "web@example.com" }],
      primary_email_address_id: "email_1",
      first_name: "Web",
      last_name: "Hook",
      image_url: "https://img.clerk.com/x.png",
      public_metadata: {},
    },
  });

  const svixHeaders = { "svix-id": "msg_1", "svix-timestamp": String(Math.floor(Date.now() / 1000)) };

  it("401 when the svix signature is invalid", async () => {
    const { app, mocks } = await setup();
    const res = await app.request(
      "/api/webhooks/clerk",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...svixHeaders, "svix-signature": "v1,invalid" },
        body: payload,
      },
      mockEnv,
    );
    expect(res.status).toBe(401);
    expect(((await res.json()) as Body).error.code).toBe("UNAUTHORIZED");
    expect(mocks.__getUsers()).toHaveLength(1); // untouched
  });

  it("upserts the user on user.created with a valid signature", async () => {
    const { app, mocks, clerkMocks } = await setup();
    // Mock mongo/clerk use real svix Webhook with whsec_mock; signature must be produced by the same secret.
    const sig = await clerkMocks.svixSign(WHSEC, payload, svixHeaders["svix-id"], svixHeaders["svix-timestamp"]);
    const res = await app.request(
      "/api/webhooks/clerk",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...svixHeaders, "svix-signature": sig },
        body: payload,
      },
      mockEnv,
    );
    expect(res.status).toBe(200);
    const stored = mocks.__getUsers().find((u) => u.clerkId === "user_webhook1");
    expect(stored).toBeDefined();
    expect(stored?.email).toBe("web@example.com");
    expect(stored?.role).toBeNull();
  });

  it("sets role to admin on user.updated when publicMetadata.role is admin", async () => {
    const { app, mocks, clerkMocks } = await setup();
    mocks.__setUsers([makeUser(), makeUser({ clerkId: "user_webhook1", email: "web@example.com", fullName: "Web Hook" })]);
    const updatePayload = JSON.stringify({
      type: "user.updated",
      data: {
        id: "user_webhook1",
        email_addresses: [{ id: "email_1", email_address: "web@example.com" }],
        primary_email_address_id: "email_1",
        first_name: "Web",
        last_name: "Hook",
        public_metadata: { role: "admin" },
      },
    });
    const sig = await clerkMocks.svixSign(WHSEC, updatePayload, "msg_2", svixHeaders["svix-timestamp"]);
    const res = await app.request(
      "/api/webhooks/clerk",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...svixHeaders,
          "svix-signature": sig,
          "svix-id": "msg_2",
        },
        body: updatePayload,
      },
      mockEnv,
    );
    expect(res.status).toBe(200);
    const stored = mocks.__getUsers().find((u) => u.clerkId === "user_webhook1");
    expect(stored?.role).toBe("admin");
  });
});

describe("misc", () => {
  it("GET /api/health is public", async () => {
    const { app } = await setup();
    const res = await app.request("/api/health", { method: "GET" }, mockEnv);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Body).ok).toBe(true);
  });

  it("404 for unknown routes with the consistent error shape", async () => {
    const { app } = await setup();
    const res = await app.request("/totally/unknown", { method: "GET" }, mockEnv);
    expect(res.status).toBe(404);
    const body = (await res.json()) as Body;
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("429 when exceeding the write rate limit", async () => {
    const { app } = await setup();
    let last: Response | null = null;
    for (let i = 0; i < 25; i++) {
      last = await app.request(
        "/api/me",
        {
          method: "PATCH",
          headers: { ...authHeader(), "Content-Type": "application/json" },
          body: JSON.stringify({ headline: `h${i}` }),
        },
        mockEnv,
      );
      if (last.status === 429) break;
    }
    expect(last?.status).toBe(429);
    expect(((await last?.json()) as { error: { code: string } }).error.code).toBe("RATE_LIMITED");
  });
});

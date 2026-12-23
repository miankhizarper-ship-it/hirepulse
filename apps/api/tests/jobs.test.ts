/**
 * Integration tests for the public jobs API, run against a REAL MongoDB.
 * Uses the hirepulse_test database; skips cleanly if Mongo is unreachable.
 *   MONGODB_URI_TEST=mongodb://localhost:27017 npm test
 */
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";

let client: MongoClient;
let db: Db;
let mongoAvailable = false;

const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017";
const TEST_DB = "hirepulse_test";

const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: "whsec_" + btoa("0".repeat(32)),
};

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn(
    `[jobs.test] MongoDB not reachable at ${TEST_URI} - integration tests SKIPPED. ` +
      "Start a local mongod (mongodb://localhost:27017) to run them.",
  );
}

const companyIds = {
  alpha: new ObjectId(),
  beta: new ObjectId(),
};

const job = (over: Record<string, unknown>) => ({
  companyId: String(companyIds.alpha),
  postedBy: "user_seed_owner",
  title: "Engineer",
  slug: `job-${Math.random().toString(36).slice(2, 10)}`,
  category: "Frontend",
  techStack: ["React", "TypeScript"],
  jobType: "full_time",
  workMode: "remote",
  location: "Remote (EU)",
  salaryMin: 60000,
  salaryMax: 80000,
  currency: "EUR",
  salaryPeriod: "year",
  description: "A test job description.\n\n- bullet one\n- bullet two",
  requirements: "- three years experience\n- TypeScript",
  status: "open",
  moderationStatus: "approved",
  isFeatured: false,
  flagReason: null,
  moderatedBy: null,
  moderatedAt: null,
  companySuspended: false,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

beforeAll(async () => {
  if (!mongoAvailable) return;
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);

  await db.collection("companies").insertMany([
    {
      _id: companyIds.alpha,
      ownerId: "user_seed_owner",
      name: "Alpha Corp",
      slug: "alpha-corp",
      website: "https://alpha.example.com",
      description: "Alpha test company",
      logoUrl: "",
      location: "Remote",
      isVerified: true,
      isSuspended: false,
      suspendReason: null,
      suspendedAt: null,
      suspendedBy: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      _id: companyIds.beta,
      ownerId: "user_seed_owner",
      name: "Beta LLC",
      slug: "beta-llc",
      website: "",
      description: "Beta test company",
      logoUrl: "",
      location: "On-site",
      isVerified: false,
      isSuspended: false,
      suspendReason: null,
      suspendedAt: null,
      suspendedBy: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ]);

  const base = Date.now();
  const at = (daysAgo: number) => new Date(base - daysAgo * 86_400_000);
  await db.collection("jobs").insertMany([
    job({ slug: "open-react-frontend", title: "React Frontend Engineer", category: "Frontend", techStack: ["React", "TypeScript", "Vite"], workMode: "remote", jobType: "full_time", createdAt: at(2) }),
    job({ slug: "open-node-backend", title: "Node Backend Engineer", category: "Backend", techStack: ["Node.js", "MongoDB"], workMode: "hybrid", jobType: "full_time", createdAt: at(1), companyId: String(companyIds.beta) }),
    job({ slug: "open-react-contract", title: "React Contractor", category: "Frontend", techStack: ["React", "Vue"], workMode: "remote", jobType: "contract", createdAt: at(3) }),
    job({ slug: "open-intern-onsite", title: "QA Intern", category: "QA", techStack: ["Playwright"], workMode: "onsite", jobType: "internship", createdAt: at(5), isFeatured: true }),
    job({ slug: "paused-job", title: "Paused Platform Engineer", status: "paused", createdAt: at(4) }),
    job({ slug: "closed-job", title: "Closed Designer", status: "closed", createdAt: at(6) }),
    job({ slug: "pending-job", title: "Pending Whatever", moderationStatus: "pending", createdAt: at(1) }),
    job({ slug: "flagged-job", title: "Flagged Whatever", moderationStatus: "flagged", flagReason: "guidelines", createdAt: at(1) }),
    // Ranking fixtures: same term "react" in different weighted fields.
    job({ slug: "rank-title-react", title: "React Wizard", category: "Frontend", techStack: ["Vue"], createdAt: at(9) }),
    job({ slug: "rank-stack-react", title: "Backend Planner", category: "Backend", techStack: ["React"], createdAt: at(1) }),
  ]);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

describe.skipIf(!mongoAvailable)("public jobs API (integration)", () => {
  async function importApp() {
    return import("../src/index");
  }

  it("GET /api/jobs returns only approved+open jobs with pagination envelope", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs?limit=50", { method: "GET" }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<Record<string, unknown>>; total: number; page: number; limit: number; totalPages: number };
    expect(body.total).toBe(6);
    expect(body.items).toHaveLength(6);
    expect(body.page).toBe(1);
    expect(body.limit).toBe(50);
    expect(body.totalPages).toBe(1);
    const slugs = body.items.map((i) => i.slug);
    expect(slugs).not.toContain("paused-job");
    expect(slugs).not.toContain("closed-job");
    expect(slugs).not.toContain("pending-job");
    expect(slugs).not.toContain("flagged-job");
  });

  it("never leaks internal fields in list items", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs", { method: "GET" }, env);
    const body = (await res.json()) as { items: Array<Record<string, unknown>> };
    for (const item of body.items) {
      expect(item).not.toHaveProperty("postedBy");
      expect(item).not.toHaveProperty("flagReason");
      expect(item).not.toHaveProperty("moderationStatus");
      expect(item).not.toHaveProperty("companyId");
    }
  });

  it("filters by jobType (any-of)", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs?jobType=contract,internship", { method: "GET" }, env);
    const body = (await res.json()) as { items: Array<{ slug: string; jobType: string }> };
    expect(body.items).toHaveLength(2);
    for (const item of body.items) {
      expect(["contract", "internship"]).toContain(item.jobType);
    }
  });

  it("filters by workMode", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs?workMode=hybrid", { method: "GET" }, env);
    const body = (await res.json()) as { items: Array<{ slug: string }> };
    expect(body.items.map((i) => i.slug)).toEqual(["open-node-backend"]);
  });

  it("filters by category and techStack with AND across filters", async () => {
    const { app } = await importApp();
    // category=Frontend AND techStack contains Vue or Vite -> only open-react-frontend has Vite; open-react-contract has Vue but no Vite...
    const res = await app.request("/api/jobs?category=Frontend&techStack=Vue,TypeScript", { method: "GET" }, env);
    const body = (await res.json()) as { items: Array<{ slug: string }> };
    // open-react-frontend (TypeScript), open-react-contract (Vue) and
    // rank-title-react (Vue) all match
    expect(body.items.map((i) => i.slug).sort()).toEqual([
      "open-react-contract",
      "open-react-frontend",
      "rank-title-react",
    ]);

    const res2 = await app.request("/api/jobs?category=Frontend&techStack=Playwright", { method: "GET" }, env);
    const body2 = (await res2.json()) as { items: unknown[] };
    expect(body2.items).toHaveLength(0);
  });

  it("text search via q matches title/category/techStack", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs?q=node", { method: "GET" }, env);
    const body = (await res.json()) as { items: Array<{ slug: string }> };
    expect(body.items.map((i) => i.slug)).toContain("open-node-backend");
    expect(body.items.map((i) => i.slug)).not.toContain("open-intern-onsite");
  });

  it("sorts featured first, then newest; newest sort ignores featured", async () => {
    const { app } = await importApp();
    const featured = (await (await app.request("/api/jobs", { method: "GET" }, env)).json()) as { items: Array<{ slug: string }> };
    expect(featured.items[0]!.slug).toBe("open-intern-onsite"); // featured
    const newest = (await (await app.request("/api/jobs?sort=newest", { method: "GET" }, env)).json()) as { items: Array<{ slug: string }> };
    expect(newest.items[0]!.slug).toBe("open-node-backend"); // created 1d ago
  });

  it("paginates and caps limit at 50 (invalid limit -> 400)", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs?limit=100", { method: "GET" }, env);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");

    const page1 = (await (await app.request("/api/jobs?limit=2", { method: "GET" }, env)).json()) as { items: unknown[]; totalPages: number; total: number };
    expect(page1.items).toHaveLength(2);
    expect(page1.totalPages).toBe(3);
    expect(page1.total).toBe(6);
  });

  it("400 with the standard shape for invalid query params", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs?jobType=astronaut", { method: "GET" }, env);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; details?: unknown } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details).toBeDefined();
  });

  it("text relevance ranks a title match above a techStack match (textScore)", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs?q=react&limit=50", { method: "GET" }, env);
    const body = (await res.json()) as { items: Array<{ slug: string }> };
    const slugs = body.items.map((i) => i.slug);
    const titleIdx = slugs.indexOf("rank-title-react");
    const stackIdx = slugs.indexOf("rank-stack-react");
    expect(titleIdx).toBeGreaterThanOrEqual(0);
    expect(stackIdx).toBeGreaterThanOrEqual(0);
    expect(titleIdx).toBeLessThan(stackIdx);
  });

  it("detail: approved jobs in any status are viewable with their status", async () => {
    const { app } = await importApp();
    const paused = await app.request("/api/jobs/paused-job", { method: "GET" }, env);
    expect(paused.status).toBe(200);
    const pausedBody = (await paused.json()) as { job: { status: string; moderationStatus?: string; postedBy?: string; flagReason?: string } };
    expect(pausedBody.job.status).toBe("paused");
    expect(pausedBody.job).not.toHaveProperty("moderationStatus");
    expect(pausedBody.job).not.toHaveProperty("postedBy");
    expect(pausedBody.job).not.toHaveProperty("flagReason");

    const closed = await app.request("/api/jobs/closed-job", { method: "GET" }, env);
    expect(closed.status).toBe(200);
    expect(((await closed.json()) as { job: { status: string } }).job.status).toBe("closed");
  });

  it("detail: pending and flagged jobs 404", async () => {
    const { app } = await importApp();
    for (const slug of ["pending-job", "flagged-job"]) {
      const res = await app.request(`/api/jobs/${slug}`, { method: "GET" }, env);
      expect(res.status).toBe(404);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("NOT_FOUND");
    }
  });

  it("detail: invalid id or unknown slug -> 404 (never 500)", async () => {
    const { app } = await importApp();
    for (const bad of ["not-a-real-slug", "12345", "%20%21", "zzzzzzzzzzzzzzzzzzzzzzzz"]) {
      const res = await app.request(`/api/jobs/${bad}`, { method: "GET" }, env);
      expect(res.status).toBe(404);
    }
  });

  it("detail includes the company summary", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs/open-react-frontend", { method: "GET" }, env);
    const body = (await res.json()) as { job: { company: { name: string; slug: string; isVerified: boolean } } };
    expect(body.job.company.name).toBe("Alpha Corp");
    expect(body.job.company.isVerified).toBe(true);
  });

  it("GET /api/jobs/filters computes counts from public jobs only", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/jobs/filters", { method: "GET" }, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, s-maxage=120, max-age=0, must-revalidate");
    const body = (await res.json()) as {
      categories: Array<{ value: string; count: number }>;
      jobTypes: Array<{ value: string; count: number }>;
      workModes: Array<{ value: string; count: number }>;
      techStacks: Array<{ value: string; count: number }>;
    };
    const catCount = Object.fromEntries(body.categories.map((c) => [c.value, c.count]));
    expect(catCount["Frontend"]).toBe(3);
    expect(catCount["QA"]).toBe(1);
    // Pending/flagged categories must not appear
    expect(catCount["Whatever"]).toBeUndefined();
    const modeCount = Object.fromEntries(body.workModes.map((m) => [m.value, m.count]));
    expect(modeCount["remote"]).toBe(4); // open-react-frontend, open-react-contract, both rank fixtures
  });

  it("GET /api/companies/:slug returns the company and only its public open jobs", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/companies/alpha-corp", { method: "GET" }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      company: { name: string; isVerified: boolean };
      jobs: { total: number; items: Array<{ slug: string }> };
    };
    expect(body.company.name).toBe("Alpha Corp");
    expect(body.company.isVerified).toBe(true);
    expect(body.jobs.total).toBe(5); // alpha's open+approved jobs (paused excluded)
    const alphaSlugs = body.jobs.items.map((i) => i.slug).sort();
    expect(alphaSlugs).toEqual([
      "open-intern-onsite",
      "open-react-contract",
      "open-react-frontend",
      "rank-stack-react",
      "rank-title-react",
    ]);
  });

  it("GET /api/companies/:slug 404 for unknown company", async () => {
    const { app } = await importApp();
    const res = await app.request("/api/companies/does-not-exist", { method: "GET" }, env);
    expect(res.status).toBe(404);
  });
});

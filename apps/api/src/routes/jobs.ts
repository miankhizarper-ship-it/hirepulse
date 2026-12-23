/**
 * Public jobs discovery API (no auth required, IP rate limited).
 *
 * Visibility rule: LIST returns only moderationStatus="approved" AND
 * status="open". Detail returns approved jobs in any status (paused/closed
 * show "no longer accepting applications"); pending/flagged are 404.
 * Internal fields (postedBy, flagReason, moderationStatus) never leave the API.
 */
import { Hono } from "hono";
import { ObjectId, type Db, type Sort } from "mongodb";
import {
  CompanyJobsQuerySchema,
  JobListQuerySchema,
  jobListQueryFromSearchParams,
  type JobListQuery,
  toPublicCompany,
  toPublicJob,
  type CompanyDoc,
  type CompanySummary,
  type JobDoc,
  type JobListResponse,
} from "@hirepulse/shared";
import type { Env } from "../env";
import { getCollections, withDb } from "../mongo";
import { execCtx } from "../mongo-ctx";
import { rateLimit } from "../middleware/ratelimit";
import { ERROR_CODES, jsonError } from "../lib/errors";
import { parseObjectId } from "../lib/objectid";

/** Public list/detail rate limit (per IP+route, fixed window). */
const PUBLIC_LIMIT = { limit: 60, windowSeconds: 60 } as const;

/** Only needed fields in list responses - keeps the Worker CPU-light. */
const LIST_PROJECTION = {
  _id: 1,
  companyId: 1,
  title: 1,
  slug: 1,
  category: 1,
  techStack: 1,
  jobType: 1,
  workMode: 1,
  location: 1,
  salaryMin: 1,
  salaryMax: 1,
  currency: 1,
  salaryPeriod: 1,
  status: 1,
  isFeatured: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

const COMPANY_SUMMARY_PROJECTION = { name: 1, slug: 1, logoUrl: 1, isVerified: 1 } as const;

/** Jobs visible in every public list (Phase 5: never suspended companies). */
function publicListFilter(): Record<string, unknown> {
  return { moderationStatus: "approved", status: "open", companySuspended: false };
}

/** Build the query filter. Never constructs regex from user input. */
function buildFilter(query: ReturnType<typeof JobListQuerySchema.parse>): Record<string, unknown> {
  const filter: Record<string, unknown> = { ...publicListFilter() };
  if (query.q) {
    // $text search only - text index handles tokenization; nothing to escape.
    filter.$text = { $search: query.q };
  }
  if (query.jobType?.length) filter.jobType = { $in: query.jobType };
  if (query.workMode?.length) filter.workMode = { $in: query.workMode };
  if (query.category) filter.category = query.category;
  if (query.techStack?.length) filter.techStack = { $in: query.techStack };
  return filter;
}

function sortFor(sort: "featured" | "newest"): Record<string, 1 | -1> {
  return sort === "featured" ? { isFeatured: -1, createdAt: -1 } : { createdAt: -1 };
}

/**
 * With a text query, relevance wins: textScore (from the weighted text
 * index) first, then featured, then newest. Without "q" the existing sort
 * applies - $meta textScore is only defined for $text queries.
 */
function sortForQuery(sort: "featured" | "newest", hasQuery: boolean): Sort {
  return hasQuery
    ? { score: { $meta: "textScore" }, isFeatured: -1, createdAt: -1 }
    : sortFor(sort);
}

/**
 * Company summaries for a page of jobs: ONE batched query (no N+1).
 */
async function companySummaries(
  db: Db,
  companyIds: string[],
): Promise<Map<string, CompanySummary>> {
  const map = new Map<string, CompanySummary>();
  if (companyIds.length === 0) return map;
  const companies = db.collection<CompanyDoc>("companies");
  const docs = await companies
    .find({ _id: { $in: companyIds.map((id) => new ObjectId(id)) } }, { projection: { _id: 1, ...COMPANY_SUMMARY_PROJECTION } })
    .toArray();
  for (const doc of docs) {
    map.set(String(doc._id), {
      name: doc.name,
      slug: doc.slug,
      logoUrl: doc.logoUrl,
      isVerified: doc.isVerified,
    });
  }
  return map;
}

async function listJobs(
  env: Env,
  filter: Record<string, unknown>,
  sort: Sort,
  page: number,
  limit: number,
): Promise<JobListResponse> {
  return withDb(env, undefined, async (db) => {
    const jobs = db.collection<JobDoc>("jobs");
    const [docs, total] = await Promise.all([
      jobs
        .find(filter, { projection: { ...LIST_PROJECTION } })
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      jobs.countDocuments(filter),
    ]);

    const summaries = await companySummaries(db, [...new Set(docs.map((d) => d.companyId))]);
    // PublicJob in lists omits the full description/requirements (payload size).
    const items = docs.map((doc) => {
      const company = summaries.get(doc.companyId) ?? { name: "Unknown", slug: "", logoUrl: "", isVerified: false };
      return toPublicJob({ ...doc, description: "", requirements: "" } as JobDoc, company);
    });

    return { items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
  });
}

export const jobRoutes = new Hono<{ Bindings: Env }>();

// ---------------------------------------------------------------------------
// GET /api/jobs - public discovery with filters, search, sort, pagination
// ---------------------------------------------------------------------------
jobRoutes.get("/jobs", rateLimit("public_list", PUBLIC_LIMIT), async (c) => {
  let query: JobListQuery;
  try {
    query = jobListQueryFromSearchParams(new URL(c.req.url).searchParams);
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", {
      issues: (err as { issues?: unknown }).issues,
    });
  }

  const filter = buildFilter(query);
  const sort = sortForQuery(query.sort, Boolean(query.q));
  const result = await listJobs(c.env, filter, sort, query.page, query.limit);
  return c.json(result);
});

// ---------------------------------------------------------------------------
// GET /api/jobs/filters - aggregation over currently public jobs
// ---------------------------------------------------------------------------
jobRoutes.get("/jobs/filters", rateLimit("public_list", PUBLIC_LIMIT), async (c) => {
  const result = await withDb(c.env, execCtx(c), async (db) => {
    const jobs = db.collection<JobDoc>("jobs");
    const match = publicListFilter();

    const [categories, techStacks, jobTypes, workModes] = await Promise.all([
      jobs.aggregate([{ $match: match }, { $group: { _id: "$category", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 30 }]).toArray(),
      jobs.aggregate([{ $match: match }, { $unwind: "$techStack" }, { $group: { _id: "$techStack", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 40 }]).toArray(),
      jobs.aggregate([{ $match: match }, { $group: { _id: "$jobType", count: { $sum: 1 } } }, { $sort: { count: -1 } }]).toArray(),
      jobs.aggregate([{ $match: match }, { $group: { _id: "$workMode", count: { $sum: 1 } } }, { $sort: { count: -1 } }]).toArray(),
    ]);

    return {
      categories: categories.map((r) => ({ value: r._id as string, count: r.count })),
      techStacks: techStacks.map((r) => ({ value: r._id as string, count: r.count })),
      jobTypes: jobTypes.map((r) => ({ value: r._id as string, count: r.count })),
      workModes: workModes.map((r) => ({ value: r._id as string, count: r.count })),
    };
  });

  // Cache-friendly (Phase 6B STEP 1d): computed from public data only, so a
  // shared cache may serve it briefly. s-maxage=120 lets a CDN cache it for
  // two minutes; max-age=0 forces browsers to always revalidate so the user's
  // own cache never serves stale filters. Trade-off: after a job is approved/
  // closed/featured, the filter facet counts (and counts ONLY - never job
  // content) can lag up to 120 s. The job list and detail remain uncached so
  // moderation changes take effect immediately on the actual listings.
  c.header("Cache-Control", "public, s-maxage=120, max-age=0, must-revalidate");
  return c.json(result);
});

// ---------------------------------------------------------------------------
// GET /api/jobs/:idOrSlug - one approved job in any status
// ---------------------------------------------------------------------------
jobRoutes.get("/jobs/:idOrSlug", rateLimit("public_list", PUBLIC_LIMIT), async (c) => {
  const idOrSlug = c.req.param("idOrSlug");
  if (!idOrSlug || idOrSlug.length > 140) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  }

  const job = await withDb(c.env, execCtx(c), async (db) => {
    const jobs = db.collection<JobDoc>("jobs");
    // Only approved jobs are ever viewable; pending/flagged behave as 404.
    // Phase 5: jobs of suspended companies are 404 too.
    const idOid = parseObjectId(idOrSlug);
    if (idOid) {
      return jobs.findOne({ _id: idOid, moderationStatus: "approved", companySuspended: { $ne: true } });
    }
    return jobs.findOne({ slug: idOrSlug, moderationStatus: "approved", companySuspended: { $ne: true } });
  });

  if (!job) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  }

  const companySummary = await getCollections(c.env, execCtx(c), async ({ companies }) => {
    const company = await companies.findOne({ _id: new ObjectId(job.companyId) }, { projection: { name: 1, slug: 1, logoUrl: 1, isVerified: 1 } });
    if (!company) return null;
    return { name: company.name, slug: company.slug, logoUrl: company.logoUrl, isVerified: company.isVerified } satisfies CompanySummary;
  });
  if (!companySummary) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found for this job.");
  }
  return c.json({ job: toPublicJob(job, companySummary) });
});

// ---------------------------------------------------------------------------
// GET /api/companies/:slug - company profile + its public open jobs
// ---------------------------------------------------------------------------
export const companyRoutes = new Hono<{ Bindings: Env }>();

companyRoutes.get("/companies/:slug", rateLimit("public_list", PUBLIC_LIMIT), async (c) => {
  const slug = c.req.param("slug");
  if (!slug || slug.length > 140) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found.");
  }

  let page = 1;
  let limit = 12;
  try {
    const parsed = CompanyJobsQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
    page = parsed.page;
    limit = parsed.limit;
  } catch {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.");
  }

  return withDb(c.env, execCtx(c), async (db) => {
    const companies = db.collection<CompanyDoc>("companies");
    const companyDoc = await companies.findOne({ slug });
    if (!companyDoc || companyDoc.isSuspended) {
      // Phase 5: suspended companies have no public profile page.
      return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found.");
    }

    const jobsFilter = { ...publicListFilter(), companyId: String(companyDoc._id) };
    const jobs = db.collection<JobDoc>("jobs");
    const [docs, total] = await Promise.all([
      jobs
        .find(jobsFilter, { projection: { ...LIST_PROJECTION } })
        .sort(sortFor("featured"))
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      jobs.countDocuments(jobsFilter),
    ]);

    const companySummary: CompanySummary = {
      name: companyDoc.name,
      slug: companyDoc.slug,
      logoUrl: companyDoc.logoUrl,
      isVerified: companyDoc.isVerified,
    };
    const items = docs.map((doc) => toPublicJob({ ...doc, description: "", requirements: "" } as JobDoc, companySummary));

    return c.json({
      company: toPublicCompany(companyDoc),
      jobs: { items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  });
});

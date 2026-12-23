/**
 * Admin API (Phase 5). Router-level guard: every route below requires the
 * "admin" role (authenticate + requireRole mounted once at the top, so a new
 * admin route cannot be added without the role check). All mutations write
 * admin_audit_logs entries (transaction-wrapped when USE_TRANSACTIONS, else
 * inserted right after with a loud log on failure).
 */
import { Hono } from "hono";
import { ObjectId, type ClientSession, type WithId } from "mongodb";
import {
  AuditLogDoc,
  AuditLogEntry,
  AuditLogListResponse,
  AuditLogQuerySchema,
  AdminAnalytics,
  AdminAnalyticsQuerySchema,
  AdminCompanyItem,
  AdminCompanyListQuerySchema,
  AdminCompanyListResponse,
  AdminJobDetail,
  AdminJobListItem,
  AdminJobListQuerySchema,
  AdminJobListResponse,
  AdminOverview,
  AdminUserItem,
  AdminUserListQuerySchema,
  AdminUserListResponse,
  AdminUserUpdateInputSchema,
  BulkApproveInputSchema,
  BulkApproveResult,
  CompanySuspendInputSchema,
  CompanyVerifyInputSchema,
  FeatureInputSchema,
  ModerationActionInputSchema,
  ModerationAction,
  type CompanyDoc,
  type JobDoc,
  type UserDoc,
} from "@hirepulse/shared";
import { authenticate, requireRole } from "../middleware/auth";
import type { AuthContext } from "../middleware/auth";
import type { Env } from "../env";
import { rateLimit } from "../middleware/ratelimit";
import { ERROR_CODES, jsonError } from "../lib/errors";
import { parseObjectId } from "../lib/objectid";
import { parseJsonBody, validationError } from "../lib/validation";
import { execCtx } from "../mongo-ctx";
import { withDb, withDbSession } from "../mongo";
import { setCompanySuspension } from "../lib/suspension";
import { getClerkClient } from "../lib/clerk";
import { escapeRegex } from "../lib/slug";

const ADMIN_WRITE_LIMIT = { limit: 60, windowSeconds: 60 } as const;
const ADMIN_READ_LIMIT = { limit: 300, windowSeconds: 60 } as const;
const DEFAULT_MAX_FEATURED = 12;
const AUTO_SUSPEND_REASON = "Account deactivated";

export const adminRoutes = new Hono<AuthContext>();

// Router-level role guard: nothing below can be reached without it.
adminRoutes.use("*", authenticate);
adminRoutes.use("*", requireRole("admin"));

// ---------------------------------------------------------------------------
// Audit + transaction helpers
// ---------------------------------------------------------------------------

function featuredCap(env: { MAX_FEATURED_JOBS?: string }): number {
  const n = Number(env.MAX_FEATURED_JOBS);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MAX_FEATURED;
}

type AuditInput = Omit<AuditLogDoc, "_id" | "adminId" | "adminName" | "createdAt" | "reason"> & { reason?: string };


/** Write one audit entry (inside the session when transactions are used). */
async function writeAudit(
  db: import("mongodb").Db,
  session: ClientSession | null,
  admin: { id: string; name: string },
  entry: AuditInput,
): Promise<void> {
  const doc: Omit<AuditLogDoc, "_id"> = {
    adminId: admin.id,
    adminName: admin.name,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    summary: entry.summary,
    before: entry.before ?? null,
    after: entry.after ?? null,
    reason: entry.reason ?? null,
    createdAt: new Date(),
  };
  try {
    await db.collection<AuditLogDoc>("admin_audit_logs").insertOne(doc, { session: session ?? undefined });
  } catch (err) {
    console.error("[audit] FAILED to persist audit entry:", entry.action, entry.targetId, err instanceof Error ? err.message : err);
    throw err;
  }
}

function toAuditEntry(doc: WithId<AuditLogDoc>): AuditLogEntry {
  return {
    id: String(doc._id),
    adminId: doc.adminId,
    adminName: doc.adminName,
    action: doc.action,
    targetType: doc.targetType,
    targetId: doc.targetId,
    summary: doc.summary,
    before: doc.before,
    after: doc.after,
    reason: doc.reason,
    createdAt: doc.createdAt.toISOString(),
  };
}

/**
 * Run fn with a session when USE_TRANSACTIONS is enabled; standalone mongod
 * falls back to no session (audit inserted right after the mutation).
 */
async function withAdminTx<T>(
  env: Env,
  ctx: ReturnType<typeof execCtx>,
  fn: (db: import("mongodb").Db, session: ClientSession | null) => Promise<T>,
): Promise<T> {
  if (env.USE_TRANSACTIONS === "true") {
    try {
      return await withDbSession(env, ctx, async (db, session) =>
        session ? session.withTransaction(() => fn(db, session)) : fn(db, session),
      );
    } catch (err) {
      console.error("[admin] transaction failed, falling back:", err instanceof Error ? err.message : err);
    }
  }
  return withDb(env, ctx, (db) => fn(db, null));
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

adminRoutes.get("/admin/overview", rateLimit("admin_reads", ADMIN_READ_LIMIT), async (c) => {
  const overview = await withDb(c.env, execCtx(c), async (db) => {
    const jobsCol = db.collection<JobDoc>("jobs");
    const companiesCol = db.collection<CompanyDoc>("companies");
    const [pendingJobs, flaggedJobs, unverifiedCompanies, suspendedCompanies, activeUsers, liveJobs, totalApplications] =
      await Promise.all([
        jobsCol.countDocuments({ moderationStatus: "pending" }),
        jobsCol.countDocuments({ moderationStatus: "flagged" }),
        companiesCol.countDocuments({ isVerified: false, isSuspended: false }),
        companiesCol.countDocuments({ isSuspended: true }),
        db.collection<UserDoc>("users").countDocuments({ isActive: true }),
        jobsCol.countDocuments({ moderationStatus: "approved", status: "open", companySuspended: false }),
        db.collection("applications").countDocuments({}),
      ]);
    return {
      pendingJobs,
      flaggedJobs,
      unverifiedCompanies,
      suspendedCompanies,
      activeUsers,
      liveJobs,
      totalApplications,
    } satisfies AdminOverview;
  });
  return c.json(overview);
});

// ---------------------------------------------------------------------------
// Job moderation
// ---------------------------------------------------------------------------

adminRoutes.get("/admin/jobs", rateLimit("admin_reads", ADMIN_READ_LIMIT), async (c) => {
  let query: ReturnType<typeof AdminJobListQuerySchema.parse>;
  try {
    query = AdminJobListQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", { issues: (err as { issues?: unknown }).issues });
  }

  const filter: Record<string, unknown> = {};
  if (query.moderationStatus) filter.moderationStatus = query.moderationStatus;
  if (query.status) filter.status = query.status;
  if (query.jobType) filter.jobType = query.jobType;
  if (query.category) filter.category = query.category;
  if (query.isFeatured !== undefined) filter.isFeatured = query.isFeatured;

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const companiesCol = db.collection<CompanyDoc>("companies");
    const usersCol = db.collection<UserDoc>("users");

    // company name search -> company ids (escaped regex)
    let companyFilter: Record<string, unknown> | null = null;
    if (query.company) {
      companyFilter = { name: { $regex: escapeRegex(query.company), $options: "i" } };
    }

    // Sorted oldest-first for pending (moderation queue fairness), newest-first otherwise.
    const sort = query.moderationStatus === "pending" ? { createdAt: 1 as const } : { createdAt: -1 as const };

    const jobsCol = db.collection<JobDoc>("jobs");
    const baseFind = companyFilter
      ? async () => {
          const ids = await companiesCol.find(companyFilter!, { projection: { _id: 1 } }).toArray();
          return { docs: await jobsCol.find({ ...filter, companyId: { $in: ids.map(String) } }).sort(sort).skip((query.page - 1) * query.limit).limit(query.limit).toArray(), total: await jobsCol.countDocuments({ ...filter, companyId: { $in: ids.map(String) } }) };
        }
      : async () => ({
          docs: await jobsCol.find(filter).sort(sort).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
          total: await jobsCol.countDocuments(filter),
        });
    const { docs, total } = await baseFind();

    // Batched: company summaries, posters, applicant counts (no N+1).
    const companyIds = [...new Set(docs.map((d) => d.companyId))];
    const companies = companyIds.length
      ? await companiesCol.find({ _id: { $in: companyIds.map((cid) => new ObjectId(cid)) } }).toArray()
      : [];
    const companyById = new Map(companies.map((co) => [String(co._id), co]));
    const posterIds = [...new Set(docs.map((d) => d.postedBy))];
    const posters = posterIds.length ? await usersCol.find({ clerkId: { $in: posterIds } }).toArray() : [];
    const posterByClerkId = new Map(posters.map((u) => [u.clerkId, u]));
    const jobIds = docs.map((d) => String(d._id));
    const counts = jobIds.length
      ? await db
          .collection("applications")
          .aggregate<{ _id: string; count: number }>([
            { $match: { jobId: { $in: jobIds } } },
            { $group: { _id: "$jobId", count: { $sum: 1 } } },
          ])
          .toArray()
      : [];
    const countByJob = new Map(counts.map((r) => [r._id, r.count]));

    return { docs, total, companyById, posterByClerkId, countByJob };
  });

  const items: AdminJobListItem[] = result.docs.map((doc) => {
    const company = result.companyById.get(doc.companyId);
    const poster = result.posterByClerkId.get(doc.postedBy);
    return {
      id: String(doc._id),
      title: doc.title,
      slug: doc.slug,
      category: doc.category,
      techStack: doc.techStack,
      jobType: doc.jobType,
      workMode: doc.workMode,
      status: doc.status,
      moderationStatus: doc.moderationStatus,
      isFeatured: doc.isFeatured,
      flagReason: doc.flagReason,
      moderatedBy: doc.moderatedBy,
      moderatedAt: doc.moderatedAt?.toISOString() ?? null,
      companySuspended: doc.companySuspended,
      applicantCount: result.countByJob.get(String(doc._id)) ?? 0,
      createdAt: doc.createdAt.toISOString(),
      company: {
        id: doc.companyId,
        name: company?.name ?? "Unknown company",
        slug: company?.slug ?? "",
        isVerified: company?.isVerified ?? false,
        isSuspended: company?.isSuspended ?? false,
      },
      poster: poster
        ? {
            id: String(poster._id),
            clerkId: poster.clerkId,
            fullName: poster.fullName,
            email: poster.email,
            isActive: poster.isActive,
          }
        : null,
    };
  });

  return c.json({
    items,
    page: query.page,
    limit: query.limit,
    total: result.total,
    totalPages: Math.max(1, Math.ceil(result.total / query.limit)),
  } satisfies AdminJobListResponse);
});

adminRoutes.get("/admin/jobs/:id", rateLimit("admin_reads", ADMIN_READ_LIMIT), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  const result = await withDb(c.env, execCtx(c), async (db) => {
    const job = await db.collection<JobDoc>("jobs").findOne({ _id: idOid });
    if (!job) return null;
    const [company, poster, audit] = await Promise.all([
      db.collection<CompanyDoc>("companies").findOne({ _id: new ObjectId(job.companyId) }),
      db.collection<UserDoc>("users").findOne({ clerkId: job.postedBy }),
      db
        .collection<AuditLogDoc>("admin_audit_logs")
        .find({ targetType: "job", targetId: id })
        .sort({ createdAt: -1 })
        .limit(10)
        .toArray(),
    ]);
    return { job, company, poster, audit };
  });
  if (!result) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  const { job, company, poster, audit } = result;

  const item: AdminJobDetail = {
    id: String(job._id),
    title: job.title,
    slug: job.slug,
    category: job.category,
    techStack: job.techStack,
    jobType: job.jobType,
    workMode: job.workMode,
    status: job.status,
    moderationStatus: job.moderationStatus,
    isFeatured: job.isFeatured,
    flagReason: job.flagReason,
    moderatedBy: job.moderatedBy,
    moderatedAt: job.moderatedAt?.toISOString() ?? null,
    companySuspended: job.companySuspended,
    applicantCount: 0,
    createdAt: job.createdAt.toISOString(),
    description: job.description,
    requirements: job.requirements,
    location: job.location,
    salaryMin: job.salaryMin,
    salaryMax: job.salaryMax,
    currency: job.currency,
    salaryPeriod: job.salaryPeriod,
    company: {
      id: job.companyId,
      name: company?.name ?? "Unknown company",
      slug: company?.slug ?? "",
      isVerified: company?.isVerified ?? false,
      isSuspended: company?.isSuspended ?? false,
    },
    poster: poster
      ? { id: String(poster._id), clerkId: poster.clerkId, fullName: poster.fullName, email: poster.email, isActive: poster.isActive }
      : null,
    audit: audit.map(toAuditEntry),
  };
  return c.json({ job: item });
});

const VALID_TRANSITIONS: Record<ModerationAction, string[]> = {
  approve: ["pending", "flagged"],
  flag: ["pending", "approved"],
  unflag: ["flagged"],
};

adminRoutes.patch("/admin/jobs/:id/moderation", rateLimit("admin_writes", ADMIN_WRITE_LIMIT), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  const parsed = await parseJsonBody(c, ModerationActionInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const { action, reason } = parsed.data;
  const admin = { id: c.get("user").clerkId, name: c.get("user").fullName };

  const outcome = await withAdminTx(c.env, execCtx(c), async (db, session) => {
    const job = await db.collection<JobDoc>("jobs").findOne({ _id: idOid });
    if (!job) return { status: 404 as const };
    if (!VALID_TRANSITIONS[action].includes(job.moderationStatus)) {
      return { status: 409 as const, from: job.moderationStatus };
    }
    const now = new Date();
    const patch: Partial<JobDoc> =
      action === "approve"
        ? { moderationStatus: "approved", flagReason: null, moderatedBy: admin.id, moderatedAt: now }
        : action === "flag"
          ? { moderationStatus: "flagged", flagReason: reason ?? null, moderatedBy: admin.id, moderatedAt: now }
          : { moderationStatus: "pending", moderatedBy: admin.id, moderatedAt: now };
    await db.collection<JobDoc>("jobs").updateOne({ _id: job._id! }, { $set: patch }, { session: session ?? undefined });
    await writeAudit(db, session, admin, {
      action: `job.${action}`,
      targetType: "job",
      targetId: id,
      summary: `${action === "approve" ? "Approved" : action === "flag" ? "Flagged" : "Unflagged"} "${job.title}"`,
      before: { moderationStatus: job.moderationStatus, flagReason: job.flagReason },
      after: { moderationStatus: patch.moderationStatus, flagReason: patch.flagReason ?? null },
      reason: action === "flag" ? reason : undefined,
    });
    return { status: 200 as const, job, patch };
  });

  if (outcome.status === 404) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  if (outcome.status === 409) {
    return jsonError(c, 409, "INVALID_TRANSITION", `Cannot ${action} a job that is ${"from" in outcome ? outcome.from : ""}.`);
  }
  return c.json({ job: { id, moderationStatus: outcome.patch!.moderationStatus, flagReason: outcome.patch!.flagReason ?? null } });
});

adminRoutes.post("/admin/jobs/bulk-approve", rateLimit("admin_writes", ADMIN_WRITE_LIMIT), async (c) => {
  const parsed = await parseJsonBody(c, BulkApproveInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const admin = { id: c.get("user").clerkId, name: c.get("user").fullName };

  // Every bulk id is parsed through the safe helper; a bad one is a clean 400.
  const parsedOids = parsed.data.ids.map((v) => parseObjectId(v));
  if (parsedOids.some((v) => !v)) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "One or more job ids are not valid ObjectIds.");
  }
  const bulkOids: ObjectId[] = parsedOids.filter((v): v is ObjectId => v !== null);
  const results: BulkApproveResult[] = await withAdminTx(c.env, execCtx(c), async (db, session) => {
    const jobsCol = db.collection<JobDoc>("jobs");
    const docs = await db
      .collection<JobDoc>("jobs")
      .find({ _id: { $in: bulkOids } })
      .toArray();
    const out: BulkApproveResult[] = [];
    for (const id of parsed.data.ids) {
      const job = docs.find((d) => String(d._id) === id);
      if (!job) {
        out.push({ id, ok: false, status: 404, detail: "Job not found" });
        continue;
      }
      if (job.moderationStatus !== "pending") {
        out.push({ id, ok: false, status: 409, detail: `Not pending (currently ${job.moderationStatus})` });
        continue;
      }
      if (job.companySuspended) {
        out.push({ id, ok: false, status: 409, detail: "Company is suspended" });
        continue;
      }
      const now = new Date();
      await jobsCol.updateOne({ _id: job._id! }, { $set: { moderationStatus: "approved", flagReason: null, moderatedBy: admin.id, moderatedAt: now } }, { session: session ?? undefined });
      await writeAudit(db, session, admin, {
        action: "job.approve",
        targetType: "job",
        targetId: id,
        summary: `Approved "${job.title}" (bulk)`,
        before: { moderationStatus: job.moderationStatus },
        after: { moderationStatus: "approved" },
      });
      out.push({ id, ok: true, status: 200, detail: "Approved" });
    }
    return out;
  });
  return c.json({ results });
});

adminRoutes.patch("/admin/jobs/:id/feature", rateLimit("admin_writes", ADMIN_WRITE_LIMIT), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  const parsed = await parseJsonBody(c, FeatureInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const { isFeatured } = parsed.data;
  const admin = { id: c.get("user").clerkId, name: c.get("user").fullName };

  const outcome = await withAdminTx(c.env, execCtx(c), async (db, session) => {
    const job = await db.collection<JobDoc>("jobs").findOne({ _id: idOid });
    if (!job) return { status: 404 as const };
    if (isFeatured) {
      if (job.moderationStatus !== "approved" || job.status !== "open" || job.companySuspended) {
        return { status: 409 as const, detail: "Only approved, open jobs of non-suspended companies can be featured" };
      }
      if (!job.isFeatured) {
        const cap = featuredCap(c.env);
        const current = await db.collection<JobDoc>("jobs").countDocuments({ isFeatured: true, moderationStatus: "approved", status: "open", companySuspended: false });
        if (current >= cap) {
          return { status: 409 as const, cap: true as const, detail: `Featured job cap reached (${cap})` };
        }
      }
    }
    await db.collection<JobDoc>("jobs").updateOne({ _id: job._id! }, { $set: { isFeatured } }, { session: session ?? undefined });
    await writeAudit(db, session, admin, {
      action: "job.feature",
      targetType: "job",
      targetId: id,
      summary: `${isFeatured ? "Featured" : "Unfeatured"} "${job.title}"`,
      before: { isFeatured: job.isFeatured },
      after: { isFeatured },
    });
    return { status: 200 as const };
  });

  if (outcome.status === 404) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  if (outcome.status === 409) {
    return jsonError(c, 409, "cap" in outcome && outcome.cap ? "FEATURE_CAP_REACHED" : "INVALID_TRANSITION", outcome.detail);
  }
  return c.json({ isFeatured });
});

// ---------------------------------------------------------------------------
// Companies
// ---------------------------------------------------------------------------

adminRoutes.get("/admin/companies", rateLimit("admin_reads", ADMIN_READ_LIMIT), async (c) => {
  let query: ReturnType<typeof AdminCompanyListQuerySchema.parse>;
  try {
    query = AdminCompanyListQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", { issues: (err as { issues?: unknown }).issues });
  }

  const filter: Record<string, unknown> = {};
  if (query.verified) filter.isVerified = query.verified === "true";
  if (query.suspended) filter.isSuspended = query.suspended === "true";
  if (query.search) filter.name = { $regex: escapeRegex(query.search), $options: "i" };

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const companiesCol = db.collection<CompanyDoc>("companies");
    const [docs, total] = await Promise.all([
      companiesCol.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
      companiesCol.countDocuments(filter),
    ]);
    // Batched owner summaries + job/applicant totals.
    const ownerIds = [...new Set(docs.map((d) => d.ownerId))];
    const owners = ownerIds.length ? await db.collection<UserDoc>("users").find({ clerkId: { $in: ownerIds } }).toArray() : [];
    const ownerByClerkId = new Map(owners.map((u) => [u.clerkId, u]));
    const companyIds = docs.map((d) => String(d._id));
    const jobCounts = companyIds.length
      ? await db
          .collection<JobDoc>("jobs")
          .aggregate<{ _id: string; count: number }>([{ $match: { companyId: { $in: companyIds } } }, { $group: { _id: "$companyId", count: { $sum: 1 } } }])
          .toArray()
      : [];
    const appCounts = companyIds.length
      ? await db
          .collection("applications")
          .aggregate<{ _id: string; count: number }>([{ $match: { companyId: { $in: companyIds } } }, { $group: { _id: "$companyId", count: { $sum: 1 } } }])
          .toArray()
      : [];
    return { docs, total, ownerByClerkId, jobCounts: new Map(jobCounts.map((r) => [r._id, r.count])), appCounts: new Map(appCounts.map((r) => [r._id, r.count])) };
  });

  const items: AdminCompanyItem[] = result.docs.map((doc) => {
    const owner = result.ownerByClerkId.get(doc.ownerId);
    return {
      id: String(doc._id),
      name: doc.name,
      slug: doc.slug,
      website: doc.website,
      location: doc.location,
      isVerified: doc.isVerified,
      isSuspended: doc.isSuspended,
      suspendReason: doc.suspendReason,
      suspendedAt: doc.suspendedAt?.toISOString() ?? null,
      verifiedAt: doc.verifiedAt?.toISOString() ?? null,
      jobCount: result.jobCounts.get(String(doc._id)) ?? 0,
      applicantCount: result.appCounts.get(String(doc._id)) ?? 0,
      owner: owner
        ? { id: String(owner._id), clerkId: owner.clerkId, fullName: owner.fullName, email: owner.email, isActive: owner.isActive }
        : null,
      createdAt: doc.createdAt.toISOString(),
    };
  });
  return c.json({ items, page: query.page, limit: query.limit, total: result.total, totalPages: Math.max(1, Math.ceil(result.total / query.limit)) } satisfies AdminCompanyListResponse);
});

adminRoutes.patch("/admin/companies/:id/verify", rateLimit("admin_writes", ADMIN_WRITE_LIMIT), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found.");
  const parsed = await parseJsonBody(c, CompanyVerifyInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const { verified } = parsed.data;
  const admin = { id: c.get("user").clerkId, name: c.get("user").fullName };

  const outcome = await withAdminTx(c.env, execCtx(c), async (db, session) => {
    const company = await db.collection<CompanyDoc>("companies").findOne({ _id: idOid });
    if (!company) return { status: 404 as const };
    const now = new Date();
    await db
      .collection<CompanyDoc>("companies")
      .updateOne({ _id: company._id! }, { $set: { isVerified: verified, verifiedBy: verified ? admin.id : company.verifiedBy, verifiedAt: verified ? now : company.verifiedAt, updatedAt: now } }, { session: session ?? undefined });
    await writeAudit(db, session, admin, {
      action: "company.verify",
      targetType: "company",
      targetId: id,
      summary: `${verified ? "Verified" : "Unverified"} "${company.name}"`,
      before: { isVerified: company.isVerified },
      after: { isVerified: verified },
    });
    return { status: 200 as const };
  });
  if (outcome.status === 404) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found.");
  return c.json({ verified });
});

adminRoutes.patch("/admin/companies/:id/suspend", rateLimit("admin_writes", ADMIN_WRITE_LIMIT), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found.");
  const parsed = await parseJsonBody(c, CompanySuspendInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const { suspended, reason } = parsed.data;
  const admin = { id: c.get("user").clerkId, name: c.get("user").fullName };

  const outcome = await withAdminTx(c.env, execCtx(c), async (db, session) => {
    const company = await db.collection<CompanyDoc>("companies").findOne({ _id: idOid });
    if (!company) return { status: 404 as const };
    const before = { isSuspended: company.isSuspended };
    const result = await setCompanySuspension(db, id, suspended, reason ?? null, admin.id, admin.name);
    await writeAudit(db, session, admin, {
      action: suspended ? "company.suspend" : "company.unsuspend",
      targetType: "company",
      targetId: id,
      summary: `${suspended ? "Suspended" : "Unsuspended"} "${company.name}" (${result.affectedJobs} job(s) ${suspended ? "hidden" : "restored"})`,
      before,
      after: { isSuspended: suspended, affectedJobs: result.affectedJobs },
      reason: suspended ? (reason ?? undefined) : undefined,
    });
    return { status: 200 as const, affectedJobs: result.affectedJobs };
  });
  if (outcome.status === 404) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found.");
  return c.json({ suspended, affectedJobs: outcome.affectedJobs });
});

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

adminRoutes.get("/admin/users", rateLimit("admin_reads", ADMIN_READ_LIMIT), async (c) => {
  let query: ReturnType<typeof AdminUserListQuerySchema.parse>;
  try {
    query = AdminUserListQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", { issues: (err as { issues?: unknown }).issues });
  }

  const filter: Record<string, unknown> = {};
  if (query.role) filter.role = query.role;
  if (query.isActive) filter.isActive = query.isActive === "true";
  if (query.q) {
    const rx = { $regex: escapeRegex(query.q), $options: "i" };
    filter.$or = [{ fullName: rx }, { email: rx }];
  }

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const usersCol = db.collection<UserDoc>("users");
    const [docs, total] = await Promise.all([
      usersCol.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
      usersCol.countDocuments(filter),
    ]);
    // Batched activity counts: applications for candidates, jobs for employers.
    const ids = docs.map((d) => String(d._id));
    const appCounts = ids.length
      ? await db.collection("applications").aggregate<{ _id: string; count: number }>([{ $match: { candidateId: { $in: ids } } }, { $group: { _id: "$candidateId", count: { $sum: 1 } } }]).toArray()
      : [];
    const jobCounts = docs.length
      ? await db.collection<JobDoc>("jobs").aggregate<{ _id: string; count: number }>([{ $match: { postedBy: { $in: docs.map((d) => d.clerkId) } } }, { $group: { _id: "$postedBy", count: { $sum: 1 } } }]).toArray()
      : [];
    return { docs, total, apps: new Map(appCounts.map((r) => [r._id, r.count])), jobs: new Map(jobCounts.map((r) => [r._id, r.count])) };
  });

  const items: AdminUserItem[] = result.docs.map((doc) => ({
    id: String(doc._id),
    clerkId: doc.clerkId,
    email: doc.email,
    fullName: doc.fullName,
    role: doc.role,
    isActive: doc.isActive,
    createdAt: doc.createdAt.toISOString(),
    avatarUrl: doc.avatarUrl,
    activityCount: doc.role === "candidate" ? (result.apps.get(String(doc._id)) ?? 0) : doc.role === "employer" ? (result.jobs.get(doc.clerkId) ?? 0) : 0,
  }));
  return c.json({ items, page: query.page, limit: query.limit, total: result.total, totalPages: Math.max(1, Math.ceil(result.total / query.limit)) } satisfies AdminUserListResponse);
});

adminRoutes.patch("/admin/users/:id", rateLimit("admin_writes", ADMIN_WRITE_LIMIT), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "User not found.");
  const parsed = await parseJsonBody(c, AdminUserUpdateInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const { role, isActive } = parsed.data;
  const me = c.get("user");

  const outcome = await withAdminTx(c.env, execCtx(c), async (db, session) => {
    const usersCol = db.collection<UserDoc>("users");
    const target = await usersCol.findOne({ _id: idOid });
    if (!target) return { status: 404 as const };

    // Self-protection: never change own role / deactivate yourself.
    if (target.clerkId === me.clerkId && (role !== undefined || isActive === false)) {
      return { status: 409 as const, code: "SELF_PROTECTED", detail: "You cannot change your own role or deactivate yourself." };
    }

    // Last active admin can never be demoted or deactivated.
    if (target.role === "admin" && ((role && role !== "admin") || isActive === false)) {
      const activeAdmins = await usersCol.countDocuments({ role: "admin", isActive: true });
      if (activeAdmins <= 1) {
        return { status: 409 as const, code: "LAST_ADMIN", detail: "The last remaining active admin cannot be demoted or deactivated." };
      }
    }

    // Role conflicts: candidate <-> employer blocked when the user already has material.
    if (role !== undefined && role !== target.role) {
      if ((target.role === "candidate" && role === "employer") || (target.role === "employer" && role === "candidate")) {
        const [apps, companies, jobs] = await Promise.all([
          db.collection("applications").countDocuments({ candidateId: String(target._id) }),
          db.collection<CompanyDoc>("companies").countDocuments({ ownerId: target.clerkId }),
          db.collection<JobDoc>("jobs").countDocuments({ postedBy: target.clerkId }),
        ]);
        if (apps > 0 || companies > 0 || jobs > 0) {
          return {
            status: 409 as const,
            code: "ROLE_CONFLICT",
            detail: `This user already has ${[apps > 0 && `${apps} application(s)`, companies > 0 && "a company", jobs > 0 && `${jobs} job post(s)`].filter(Boolean).join(", ")}. Switching between candidate and employer is blocked to keep that data consistent.`,
          };
        }
      }
    }

    // Phase 4 rule: deactivating an employer suspends their company.
    let affectedJobs = 0;
    if (isActive !== undefined && isActive !== target.isActive) {
      const company = await db.collection<CompanyDoc>("companies").findOne({ ownerId: target.clerkId });
      if (company && target.role === "employer") {
        if (!isActive) {
          const res = await setCompanySuspension(db, String(company._id), true, AUTO_SUSPEND_REASON, me.clerkId, me.fullName);
          affectedJobs += res.affectedJobs;
        } else if (company.isSuspended && company.suspendReason === AUTO_SUSPEND_REASON) {
          // Reactivation reverses ONLY the automatic suspension.
          const res = await setCompanySuspension(db, String(company._id), false, null, me.clerkId, me.fullName);
          affectedJobs += res.affectedJobs;
        }
      }
    }

    const now = new Date();
    // STEP 8: compare-and-set on the observed (role, isActive) so concurrent
    // demotions of the same user cannot double-apply.
    const updated = await usersCol.findOneAndUpdate(
      {
        _id: target._id!,
        ...(role !== undefined ? { role: target.role } : {}),
        ...(isActive !== undefined ? { isActive: target.isActive } : {}),
      },
      {
        $set: {
          ...(role !== undefined ? { role } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
          updatedAt: now,
        },
      },
      { session: session ?? undefined, returnDocument: "after" },
    );
    if (!updated) return { status: 409 as const, code: "CONCURRENT_MODIFICATION", detail: "The user was just modified by another admin. Refresh and retry." };

    // STEP 8: last-admin race safety net. Two near-simultaneous demotions can
    // both pass the pre-check (each counts the OTHER admin still active), so
    // after every demotion/deactivation we re-count; if no active admin
    // remains, this update is compensated (reverted). At least one active
    // admin ALWAYS survives.
    if (target.role === "admin" && ((role !== undefined && role !== "admin") || isActive === false)) {
      const activeAdmins = await usersCol.countDocuments({ role: "admin", isActive: true, deletedAt: null, ...(session ? { session } : {}) });
      if (activeAdmins === 0) {
        await usersCol.updateOne({ _id: target._id! }, { $set: { role: target.role, isActive: target.isActive, updatedAt: now } }, { session: session ?? undefined });
        return { status: 409 as const, code: "LAST_ADMIN", detail: "The last remaining active admin cannot be demoted or deactivated." };
      }
    }

    await writeAudit(db, session, { id: me.clerkId, name: me.fullName }, {
      action: "user.update",
      targetType: "user",
      targetId: String(target._id),
      summary: `Updated ${target.fullName}: ${[role !== undefined ? `role -> ${role}` : null, isActive !== undefined ? (isActive ? "reactivated" : "deactivated") : null].filter(Boolean).join(", ")}`,
      before: { role: target.role, isActive: target.isActive },
      after: { role: role ?? target.role, isActive: isActive ?? target.isActive },
    });

    return { status: 200 as const, updated: updated!, affectedJobs, target };
  });

  if (outcome.status === 404) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "User not found.");
  if (outcome.status === 409) {
    return jsonError(c, 409, "code" in outcome ? outcome.code : "CONFLICT", outcome.detail);
  }

  // Mirror the role to Clerk publicMetadata AFTER the Mongo commit. On Clerk
  // failure we roll the Mongo change back and surface a clear error so the
  // two stores never silently diverge.
  //
  // DEV-ONLY mock auth skips the mirror entirely: MOCK_CLERK_AUTH=1 resolves
  // roles from MongoDB (see middleware/auth.ts) and the placeholder dev Clerk
  // key cannot call the real Clerk API. The same triple guard as the mock
  // auth path (flag + placeholder key + localhost) keeps this unreachable in
  // production.
  const mockAuthActive =
    c.env.MOCK_CLERK_AUTH === "1" && c.env.CLERK_SECRET_KEY === "sk_test_local_placeholder";
  if (role !== undefined && role !== outcome.target.role) {
    if (mockAuthActive) {
      console.warn(
        `[admin] MOCK_CLERK_AUTH=1: skipping Clerk role mirror for ${outcome.target.clerkId} (role now Mongo-only)`,
      );
    } else {
      try {
        const clerk = getClerkClient(c.env);
        await clerk.users.updateUser(outcome.target.clerkId, { publicMetadata: { role } });
      } catch (err) {
        await withDb(c.env, execCtx(c), (db) =>
          db.collection<UserDoc>("users").updateOne(
            { _id: outcome.updated._id! },
            { $set: { role: outcome.target.role, updatedAt: new Date() } },
          ),
        );
        console.error("[admin] Clerk role mirror failed, Mongo rolled back:", err instanceof Error ? err.message : err);
        return jsonError(c, 502, "CLERK_MIRROR_FAILED", "The role was not changed: Clerk could not be updated. MongoDB was rolled back to the previous role. Try again later.");
      }
    }
  }

  return c.json({
    user: { id: String(outcome.updated._id), role: outcome.updated.role, isActive: outcome.updated.isActive },
    affectedJobs: outcome.affectedJobs,
  });
});

// ---------------------------------------------------------------------------
// Audit log (read-only)
// ---------------------------------------------------------------------------

adminRoutes.get("/admin/audit-logs", rateLimit("admin_reads", ADMIN_READ_LIMIT), async (c) => {
  let query: ReturnType<typeof AuditLogQuerySchema.parse>;
  try {
    query = AuditLogQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", { issues: (err as { issues?: unknown }).issues });
  }

  const filter: Record<string, unknown> = {};
  if (query.targetType) filter.targetType = query.targetType;
  if (query.targetId) filter.targetId = query.targetId;
  if (query.action) filter.action = query.action;
  if (query.adminId) filter.adminId = query.adminId;
  if (query.from || query.to) {
    filter.createdAt = {
      ...(query.from ? { $gte: new Date(query.from) } : {}),
      ...(query.to ? { $lte: new Date(query.to) } : {}),
    };
  }

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const col = db.collection<AuditLogDoc>("admin_audit_logs");
    const [docs, total] = await Promise.all([
      col.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
      col.countDocuments(filter),
    ]);
    return { docs, total };
  });
  return c.json({
    items: result.docs.map(toAuditEntry),
    page: query.page,
    limit: query.limit,
    total: result.total,
    totalPages: Math.max(1, Math.ceil(result.total / query.limit)),
  } satisfies AuditLogListResponse);
});

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

adminRoutes.get("/admin/analytics", rateLimit("admin_reads", ADMIN_READ_LIMIT), async (c) => {
  let query: ReturnType<typeof AdminAnalyticsQuerySchema.parse>;
  try {
    query = AdminAnalyticsQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", { issues: (err as { issues?: unknown }).issues });
  }
  const days = query.range === "7d" ? 7 : query.range === "90d" ? 90 : 30;
  const rangeStart = new Date(Date.now() - days * 24 * 3600 * 1000);

  const analytics = await withDb(c.env, execCtx(c), async (db) => {
    const appsCol = db.collection("applications");
    const jobsCol = db.collection<JobDoc>("jobs");
    const usersCol = db.collection<UserDoc>("users");

    const [liveJobs, jobsByStatus, totalApplications, applicationsInRange, newUsersByRole, newJobsInRange, stageCounts, appsByCategory, liveByCategory, appsSeries, jobsSeries, usersSeries] =
      await Promise.all([
        jobsCol.countDocuments({ moderationStatus: "approved", status: "open", companySuspended: false }),
        jobsCol
          .aggregate<{ _id: string; count: number }>([{ $group: { _id: "$moderationStatus", count: { $sum: 1 } } }])
          .toArray(),
        appsCol.countDocuments({}),
        appsCol.countDocuments({ createdAt: { $gte: rangeStart } }),
        usersCol
          .aggregate<{ _id: string; count: number }>([
            { $match: { createdAt: { $gte: rangeStart } } },
            { $group: { _id: { $ifNull: ["$role", "none"] }, count: { $sum: 1 } } },
          ])
          .toArray(),
        jobsCol.countDocuments({ createdAt: { $gte: rangeStart } }),
        appsCol.aggregate<{ _id: string; count: number }>([{ $group: { _id: "$stage", count: { $sum: 1 } } }]).toArray(),
        appsCol
          .aggregate<{ _id: string; count: number }>([
            // Phase 6B STEP 1c: collapse applications to distinct jobs FIRST,
            // then look up only the distinct jobs' categories. The previous
            // shape ($lookup per application) ran 20k+ job lookups and took
            // ~220 ms at scale (COLLSCAN + 20000 examined); grouping first
            // runs one lookup per DISTINCT job (~4.6k) and drops the query
            // to single-digit ms. Same results (counts are preserved by
            // $sum: "$count" on the re-group).
            { $group: { _id: "$jobId", count: { $sum: 1 } } },
            { $lookup: { from: "jobs", localField: "_id", foreignField: "_id", as: "job" } },
            { $unwind: "$job" },
            { $group: { _id: "$job.category", count: { $sum: "$count" } } },
            { $sort: { count: -1 } },
            { $limit: 8 },
          ])
          .toArray(),
        jobsCol
          .aggregate<{ _id: string; count: number }>([
            { $match: { moderationStatus: "approved", status: "open", companySuspended: false } },
            { $group: { _id: "$category", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 8 },
          ])
          .toArray(),
        appsCol
          .aggregate<{ _id: string; count: number }>([
            { $match: { createdAt: { $gte: rangeStart } } },
            { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ])
          .toArray(),
        jobsCol
          .aggregate<{ _id: string; count: number }>([
            { $match: { createdAt: { $gte: rangeStart } } },
            { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ])
          .toArray(),
        usersCol
          .aggregate<{ _id: string; count: number }>([
            { $match: { createdAt: { $gte: rangeStart } } },
            { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ])
          .toArray(),
      ]);

    // Merge category lists (applications + live jobs) into one top-8 view.
    const categoryMap = new Map<string, { applications: number; liveJobs: number }>();
    for (const row of appsByCategory) categoryMap.set(row._id, { applications: row.count, liveJobs: 0 });
    for (const row of liveByCategory) {
      const existing = categoryMap.get(row._id) ?? { applications: 0, liveJobs: 0 };
      existing.liveJobs = row.count;
      categoryMap.set(row._id, existing);
    }
    const topCategories = [...categoryMap.entries()]
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.applications + b.liveJobs - (a.applications + a.liveJobs))
      .slice(0, 8);

    // Zero-filled daily series.
    const appsByDay = new Map(appsSeries.map((r) => [r._id, r.count]));
    const jobsByDay = new Map(jobsSeries.map((r) => [r._id, r.count]));
    const usersByDay = new Map(usersSeries.map((r) => [r._id, r.count]));
    const series = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = new Date(Date.now() - i * 24 * 3600 * 1000).toISOString().slice(0, 10);
      series.push({
        date,
        applications: appsByDay.get(date) ?? 0,
        newJobs: jobsByDay.get(date) ?? 0,
        newUsers: usersByDay.get(date) ?? 0,
      });
    }

    const stage = (s: string) => stageCounts.find((r) => r._id === s)?.count ?? 0;
    const total = totalApplications;
    const shortlistedOrLater = stage("shortlisted") + stage("interview") + stage("hired");
    const rate = (n: number) => (total === 0 ? 0 : Math.round((n / total) * 1000) / 10); // percent, 1dp

    return {
      range: query.range,
      totals: {
        liveJobs,
        jobsByModerationStatus: Object.fromEntries(jobsByStatus.map((r) => [r._id, r.count])),
        totalApplications: total,
        applicationsInRange,
        newUsersInRange: [...newUsersByRole.values()].reduce((a, r) => a + r.count, 0),
        newUsersByRole: Object.fromEntries(newUsersByRole.map((r) => [r._id, r.count])),
        newJobsInRange,
      },
      topCategories,
      rates: {
        applicationsPerLiveJob: liveJobs === 0 ? 0 : Math.round((total / liveJobs) * 100) / 100,
        shortlistRate: rate(shortlistedOrLater),
        interviewRate: rate(stage("interview") + stage("hired")),
        hireRate: rate(stage("hired")),
        rejectionRate: rate(stage("rejected")),
      },
      series,
    } satisfies AdminAnalytics;
  });

  return c.json(analytics, { headers: { "Cache-Control": "private, max-age=60" } });
});


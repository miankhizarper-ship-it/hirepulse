/**
 * Employer portal API (Phase 4). Every route requires role "employer";
 * ownership is enforced INSIDE every query (the company is resolved from the
 * authenticated user first, and jobId/companyId filters ride along in each
 * query), so another employer's resources always return 404.
 *
 * Moderation rules:
 *  - POST job: approved when the company isVerified AND AUTO_APPROVE_VERIFIED
 *    is "true" (default "true"); otherwise pending.
 *  - PATCH job: closed jobs are read-only. For an UNverified company, a
 *    material edit (title/description/requirements/category/jobType/workMode/
 *    salary) on an approved job sends it back to pending. A saved flagged job
 *    always returns to pending for re-review.
 *  - Employers can never set isFeatured, moderationStatus, isVerified or
 *    flagReason directly (not part of any input schema).
 *
 * Stage changes are race-safe: findOneAndUpdate with the expected current
 * stage in the filter, so two simultaneous changes cannot both succeed.
 */
import { Hono } from "hono";
import { ObjectId, type ClientSession, type WithId } from "mongodb";
import {
  ApplicationStage,
  CompanyDTO,
  EmployerApplicantQuery,
  EmployerApplicantQuerySchema,
  CompanyInputSchema,
  EmployerApplicantDetail,
  EmployerApplicantListItem,
  EmployerApplicantListResponse,
  EmployerJobDetail,
  EmployerJobListItem,
  EmployerJobListResponse,
  EmployerMetrics,
  EmployerNote,
  JobInputSchema,
  JobStatusInputSchema,
  NoteInputSchema,
  StageChangeInputSchema,
  canTransition,
  isOwnCloudinaryUrl,
  type ApplicationDoc,
  type ApplicationEventDoc,
  type CompanyDoc,
  type EmployerNoteDoc,
  type JobDoc,
  type UserDoc,
} from "@hirepulse/shared";
import { z } from "zod";
import { authenticate, requireRole, type AuthContext } from "../middleware/auth";
import { rateLimit } from "../middleware/ratelimit";
import { ERROR_CODES, jsonError } from "../lib/errors";
import { resumeDownloadUrl } from "../lib/resume-asset";
import { parseObjectId } from "../lib/objectid";
import { parseJsonBody, validationError } from "../lib/validation";
import { execCtx } from "../mongo-ctx";
import { withDb, withDbSession } from "../mongo";
import { escapeRegex, randomSuffix, slugify, uniqueSlug } from "../lib/slug";
import { companyWriteBlock } from "../lib/suspension";
import type { Env } from "../env";

const COMPANY_LIMIT = { limit: 5, windowSeconds: 3600 } as const;
const JOB_CREATE_LIMIT = { limit: 20, windowSeconds: 86_400 } as const;
const WRITE_LIMIT = { limit: 60, windowSeconds: 60 } as const;
const JOB_LIST_LIMIT = { limit: 100, windowSeconds: 60 } as const;

export const employerRoutes = new Hono<AuthContext>();

employerRoutes.use("*", authenticate);

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * The authenticated employer's company, or null. Ownership by construction:
 * companies.ownerId stores the Clerk user id (seed + webhook convention).
 */
async function ownCompany(env: Env, clerkId: string, ctx: ReturnType<typeof execCtx>): Promise<CompanyDoc | null> {
  return withDb(env, ctx, (db) =>
    db.collection<CompanyDoc>("companies").findOne({ ownerId: clerkId }),
  );
}

function toCompanyDTO(doc: CompanyDoc): CompanyDTO {
  return {
    id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    website: doc.website,
    description: doc.description,
    location: doc.location,
    logoUrl: doc.logoUrl,
    isVerified: doc.isVerified,
    isSuspended: doc.isSuspended,
    suspendReason: doc.suspendReason,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function toEmployerJobListItem(doc: JobDoc, applicantCount: number, stageBreakdown: Partial<Record<ApplicationStage, number>>): EmployerJobListItem {
  return {
    id: String(doc._id),
    title: doc.title,
    slug: doc.slug,
    category: doc.category,
    techStack: doc.techStack,
    jobType: doc.jobType,
    workMode: doc.workMode,
    location: doc.location,
    salaryMin: doc.salaryMin,
    salaryMax: doc.salaryMax,
    currency: doc.currency,
    salaryPeriod: doc.salaryPeriod,
    status: doc.status,
    moderationStatus: doc.moderationStatus,
    flagReason: doc.flagReason,
    applicantCount,
    stageBreakdown,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function toEmployerNote(doc: EmployerNoteDoc): EmployerNote {
  return {
    id: String(doc._id),
    text: doc.text,
    authorId: doc.authorId,
    createdAt: doc.createdAt.toISOString(),
  };
}

/**
 * Race-safe stage change: findOneAndUpdate with the EXPECTED current stage in
 * the filter, so exactly one of two simultaneous changes succeeds (the loser
 * gets 409). The event row is written in the same MongoDB transaction when
 * USE_TRANSACTIONS is "true"; otherwise it is inserted right after the update
 * with one retry and a loud log on failure (README documents the trade-off).
 */
async function applyStageChange(
  env: Env,
  ctx: ReturnType<typeof execCtx>,
  params: {
    applicationId: string;
    applicationOid: ObjectId;
    companyId: string;
    fromStage: ApplicationStage;
    /** Snapshot of updatedAt captured when the current stage was read. */
    expectedUpdatedAt: Date;
    toStage: ApplicationStage;
    note: string;
    changedBy: string;
  },
): Promise<"changed" | "conflict" | "missing"> {
  const now = new Date();
  const event: Omit<ApplicationEventDoc, "_id"> = {
    applicationId: params.applicationId,
    fromStage: params.fromStage,
    toStage: params.toStage,
    note: params.note,
    changedBy: params.changedBy,
    createdAt: now,
  };

  if (env.USE_TRANSACTIONS === "true") {
    try {
      return await withDbSession(env, ctx, async (db, session) => {
        const apps = db.collection<ApplicationDoc>("applications");
        const events = db.collection<ApplicationEventDoc>("application_events");
        const result = await session
          ? (session as ClientSession).withTransaction(async () => {
              const updated = await apps.findOneAndUpdate(
                { _id: params.applicationOid, companyId: params.companyId, stage: params.fromStage, updatedAt: params.expectedUpdatedAt },
                { $set: { stage: params.toStage, updatedAt: now } },
                { session: session as ClientSession },
              );
              if (!updated) return "conflict" as const;
              await events.insertOne({ ...event } as ApplicationEventDoc, { session: session as ClientSession });
              return "changed" as const;
            })
          : (async () => {
              const updated = await apps.findOneAndUpdate(
                { _id: params.applicationOid, companyId: params.companyId, stage: params.fromStage, updatedAt: params.expectedUpdatedAt },
                { $set: { stage: params.toStage, updatedAt: now } },
              );
              if (!updated) return "conflict" as const;
              await events.insertOne({ ...event } as ApplicationEventDoc);
              return "changed" as const;
            })();
        return result;
      });
    } catch (err) {
      // Standalone mongod / older deployments reject transactions; fall back.
      console.error("[stage-change] transaction path failed, falling back:", err instanceof Error ? err.message : err);
    }
  }

  // Non-transactional path: atomic stage update first, then the event row
  // with one retry (update already succeeded - the event must not be lost).
  return withDb(env, ctx, async (db) => {
    const apps = db.collection<ApplicationDoc>("applications");
    const events = db.collection<ApplicationEventDoc>("application_events");
    const updated = await apps.findOneAndUpdate(
      {
        _id: params.applicationOid,
        companyId: params.companyId,
        stage: params.fromStage,
        // Snapshot match: if another change committed after our read, the
        // updatedAt moved and this update loses (409 refresh-and-retry).
        updatedAt: params.expectedUpdatedAt,
      },
      { $set: { stage: params.toStage, updatedAt: now } },
    );
    if (!updated) return "conflict" as const;
    try {
      await events.insertOne({ ...event } as ApplicationEventDoc);
    } catch (firstErr) {
      console.error("[stage-change] event insert failed, retrying once:", firstErr instanceof Error ? firstErr.message : firstErr);
      try {
        await events.insertOne({ ...event } as ApplicationEventDoc);
      } catch (secondErr) {
        console.error("[stage-change] event insert FAILED twice - stage moved without history:", {
          applicationId: params.applicationId,
          error: secondErr instanceof Error ? secondErr.message : secondErr,
        });
      }
    }
    return "changed" as const;
  });
}

/** Batch candidate summaries for applicant lists (one query, no N+1). */
async function candidateSummaries(
  db: import("mongodb").Db,
  candidateIds: string[],
): Promise<Map<string, Pick<UserDoc, "fullName" | "headline" | "avatarUrl" | "skills">>> {
  const ids = [...new Set(candidateIds)].map((cid) => new ObjectId(cid));
  const docs = ids.length
    ? await db
        .collection<UserDoc>("users")
        .find({ _id: { $in: ids } }, { projection: { fullName: 1, headline: 1, avatarUrl: 1, skills: 1 } })
        .toArray()
    : [];
  return new Map(docs.map((d) => [String(d._id), { fullName: d.fullName, headline: d.headline, avatarUrl: d.avatarUrl, skills: d.skills }]));
}

// ---------------------------------------------------------------------------
// Company (one per employer in the MVP)
// ---------------------------------------------------------------------------

employerRoutes.get("/employer/company", requireRole("employer"), async (c) => {
  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  return c.json({ company: company ? toCompanyDTO(company) : null });
});

employerRoutes.post("/employer/company", rateLimit("company_writes", COMPANY_LIMIT), requireRole("employer"), async (c) => {
  const parsed = await parseJsonBody(c, CompanyInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const input = parsed.data;
  const clerkId = c.get("user").clerkId;

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const companies = db.collection<CompanyDoc>("companies");
    const existing = await companies.findOne({ ownerId: clerkId });
    if (existing) return { conflict: true as const };

    const base = slugify(input.name);
    const slug = await uniqueSlug(db, "companies", base);
    const now = new Date();
    const doc: CompanyDoc = {
      ownerId: clerkId,
      name: input.name,
      slug,
      website: input.website ?? "",
      description: input.description ?? "",
      location: input.location ?? "",
      logoUrl: "",
      isVerified: false, // only admins verify companies
      isSuspended: false,
      suspendReason: null,
      suspendedAt: null,
      suspendedBy: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const inserted = await companies.insertOne(doc);
    return { conflict: false as const, company: toCompanyDTO({ ...doc, _id: inserted.insertedId }) };
  });

  if (result.conflict) {
    return jsonError(c, 409, ERROR_CODES.CONFLICT, "You already have a company. Each employer account has exactly one company in this MVP.");
  }
  return c.json({ company: result.company }, 201);
});

employerRoutes.patch("/employer/company", rateLimit("company_writes", COMPANY_LIMIT), requireRole("employer"), async (c) => {
  const parsed = await parseJsonBody(c, CompanyInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const input = parsed.data;
  const user = c.get("user");
  const userId = String(user._id);
  const clerkId = user.clerkId;

  // Phase 5: suspended companies cannot edit their profile.
  const ownCompanyDoc = await withDb(c.env, execCtx(c), (db) =>
    db.collection<CompanyDoc>("companies").findOne({ ownerId: clerkId }),
  );
  if (!ownCompanyDoc) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found. Create one first.");
  const blocked = companyWriteBlock(ownCompanyDoc);
  if (blocked) return jsonError(c, 403, "COMPANY_SUSPENDED", blocked, { reason: blocked });

  // Trust rule: logoUrl must be a Cloudinary URL in the user's own logo folder.
  if (input.logoUrl && input.logoUrl !== "") {
    const cloudName = c.env.CLOUDINARY_CLOUD_NAME;
    const folder = `hirepulse/logos/${userId}`;
    if (!cloudName || !isOwnCloudinaryUrl(input.logoUrl, cloudName, folder)) {
      return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Logo images must be uploaded through HirePulse (a Cloudinary URL in your own logo folder).", {
        field: "logoUrl",
        expectedFolder: folder,
      });
    }
  }

  const updated = await withDb(c.env, execCtx(c), async (db) =>
    db.collection<CompanyDoc>("companies").findOneAndUpdate(
      { ownerId: clerkId },
      {
        $set: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.website !== undefined ? { website: input.website } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.location !== undefined ? { location: input.location } : {}),
          ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    ),
  );

  if (!updated) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Company not found. Create one first.");
  return c.json({ company: toCompanyDTO(updated) });
});

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

const EmployerJobQuerySchema = z.strictObject({
  status: z.enum(["open", "paused", "closed"]).optional(),
  q: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

employerRoutes.get("/employer/jobs", rateLimit("employer_reads", JOB_LIST_LIMIT), requireRole("employer"), async (c) => {
  let query: z.infer<typeof EmployerJobQuerySchema>;
  try {
    query = EmployerJobQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", { issues: (err as { issues?: unknown }).issues });
  }

  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  if (!company) return c.json({ items: [], page: 1, limit: query.limit, total: 0, totalPages: 1 } satisfies EmployerJobListResponse);

  const companyId = String(company._id);
  const filter: Record<string, unknown> = { companyId };
  if (query.status) filter.status = query.status;
  if (query.q) filter.title = { $regex: escapeRegex(query.q), $options: "i" };

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const jobsCol = db.collection<JobDoc>("jobs");
    const [docs, total] = await Promise.all([
      jobsCol.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
      jobsCol.countDocuments(filter),
    ]);
    // One aggregation for counts + stage breakdown across ALL the company's
    // jobs (no per-job queries).
    const byJobStage = await db
      .collection<ApplicationDoc>("applications")
      .aggregate<{ _id: { jobId: string; stage: ApplicationStage }; count: number }>([
        { $match: { companyId } },
        { $group: { _id: { jobId: "$jobId", stage: "$stage" }, count: { $sum: 1 } } },
      ])
      .toArray();
    const breakdownByJob = new Map<string, { total: number; stages: Partial<Record<ApplicationStage, number>> }>();
    for (const row of byJobStage) {
      const entry = breakdownByJob.get(row._id.jobId) ?? { total: 0, stages: {} };
      entry.total += row.count;
      entry.stages[row._id.stage] = row.count;
      breakdownByJob.set(row._id.jobId, entry);
    }
    return { docs, total, breakdownByJob };
  });

  const items = result.docs.map((doc) => {
    const breakdown = result.breakdownByJob.get(String(doc._id));
    return toEmployerJobListItem(doc, breakdown?.total ?? 0, breakdown?.stages ?? {});
  });
  return c.json({ items, page: query.page, limit: query.limit, total: result.total, totalPages: Math.max(1, Math.ceil(result.total / query.limit)) } satisfies EmployerJobListResponse);
});

employerRoutes.post("/employer/jobs", rateLimit("job_create", JOB_CREATE_LIMIT), requireRole("employer"), async (c) => {
  const parsed = await parseJsonBody(c, JobInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const input = parsed.data;
  const clerkId = c.get("user").clerkId;

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const company = await db.collection<CompanyDoc>("companies").findOne({ ownerId: clerkId });
    if (!company) return { companyRequired: true as const };
    const suspensionBlock = companyWriteBlock(company);
    if (suspensionBlock) return { suspended: suspensionBlock as string };

    const jobs = db.collection<JobDoc>("jobs");
    // Title slugs collide easily: always add a short random suffix, then
    // verify uniqueness with the collision-safe loop.
    let slug = `${slugify(input.title)}-${randomSuffix()}`;
    for (let n = 0; ; n++) {
      const exists = await jobs.findOne({ slug }, { projection: { _id: 1 } });
      if (!exists) break;
      slug = `${slugify(input.title)}-${randomSuffix()}`;
      if (n > 5) {
        slug = await uniqueSlug(db, "jobs", slugify(input.title));
        break;
      }
    }

    const autoApprove = c.env.AUTO_APPROVE_VERIFIED !== "false"; // default "true"
    const now = new Date();
    const doc: JobDoc = {
      companyId: String(company._id),
      postedBy: clerkId,
      title: input.title,
      slug,
      category: input.category,
      techStack: input.techStack,
      jobType: input.jobType,
      workMode: input.workMode,
      location: input.workMode === "remote" ? (input.location ?? "Remote") : (input.location ?? ""),
      salaryMin: input.salaryMin ?? null,
      salaryMax: input.salaryMax ?? null,
      currency: input.currency ?? null,
      salaryPeriod: input.salaryPeriod ?? null,
      description: input.description,
      requirements: input.requirements,
      status: "open",
      moderationStatus: company.isVerified && autoApprove ? "approved" : "pending",
      isFeatured: false,
      flagReason: null,
      moderatedBy: null, // set by admins on moderation actions
      moderatedAt: null,
      companySuspended: company.isSuspended,
      createdAt: now,
      updatedAt: now,
    };
    const inserted = await jobs.insertOne(doc);
    return {
      companyRequired: false as const,
      job: toEmployerJobListItem({ ...doc, _id: inserted.insertedId }, 0, {}),
    };
  });

  if (result.companyRequired) {
    return jsonError(c, 409, "COMPANY_REQUIRED", "Create your company profile before posting a job.");
  }
  if ("suspended" in result && result.suspended) {
    return jsonError(c, 403, "COMPANY_SUSPENDED", result.suspended, { reason: result.suspended });
  }
  return c.json({ job: result.job }, 201);
});

employerRoutes.get("/employer/jobs/:id", requireRole("employer"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  if (!company) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const job = await db.collection<JobDoc>("jobs").findOne({ _id: idOid, companyId: String(company._id) });
    if (!job) return null;
    const stages = await db
      .collection<ApplicationDoc>("applications")
      .aggregate<{ _id: ApplicationStage; count: number }>([
        { $match: { jobId: id } },
        { $group: { _id: "$stage", count: { $sum: 1 } } },
      ])
      .toArray();
    return { job, stages };
  });
  if (!result) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");

  const stages: Partial<Record<ApplicationStage, number>> = {};
  let count = 0;
  for (const row of result.stages) {
    stages[row._id] = row.count;
    count += row.count;
  }
  const item = toEmployerJobListItem(result.job, count, stages);
  const detail: EmployerJobDetail = { ...item, description: result.job.description, requirements: result.job.requirements };
  return c.json({ job: detail });
});

employerRoutes.patch("/employer/jobs/:id", rateLimit("employer_writes", WRITE_LIMIT), requireRole("employer"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  const parsed = await parseJsonBody(c, JobInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const input = parsed.data;
  const clerkId = c.get("user").clerkId;

  type EditJobResult =
    | { notFound: true }
    | { notFound: false; closed: true }
    | { notFound: false; closed: false; suspended: string }
    | { notFound: false; closed: false; suspended: null; updated: WithId<JobDoc> };
  const result = await withDb(c.env, execCtx(c), async (db): Promise<EditJobResult> => {
    const company = await db.collection<CompanyDoc>("companies").findOne({ ownerId: clerkId }, { projection: { _id: 1, isVerified: 1, isSuspended: 1, suspendReason: 1 } });
    if (!company) return { notFound: true };
    const suspensionBlock = companyWriteBlock(company);
    if (suspensionBlock) return { notFound: false, closed: false, suspended: suspensionBlock };
    const job = await db.collection<JobDoc>("jobs").findOne({ _id: idOid, companyId: String(company._id) });
    if (!job) return { notFound: true };
    if (job.status === "closed") return { notFound: false, closed: true };

    // Moderation: unverified companies lose approval on material edits;
    // flagged jobs always go back to pending on save.
    const material =
      input.title !== job.title ||
      input.description !== job.description ||
      input.requirements !== job.requirements ||
      input.category !== job.category ||
      input.jobType !== job.jobType ||
      input.workMode !== job.workMode ||
      input.salaryMin !== job.salaryMin ||
      input.salaryMax !== job.salaryMax ||
      input.currency !== job.currency ||
      input.salaryPeriod !== job.salaryPeriod;
    let moderationStatus = job.moderationStatus;
    if (job.moderationStatus === "flagged") moderationStatus = "pending";
    else if (!company.isVerified && job.moderationStatus === "approved" && material) moderationStatus = "pending";

    const updated = await db.collection<JobDoc>("jobs").findOneAndUpdate(
      { _id: job._id! },
      {
        $set: {
          title: input.title,
          category: input.category,
          techStack: input.techStack,
          jobType: input.jobType,
          workMode: input.workMode,
          location: input.workMode === "remote" ? (input.location ?? "Remote") : (input.location ?? ""),
          salaryMin: input.salaryMin ?? null,
          salaryMax: input.salaryMax ?? null,
          currency: input.currency ?? null,
          salaryPeriod: input.salaryPeriod ?? null,
          description: input.description,
          requirements: input.requirements,
          moderationStatus,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );
    return { notFound: false, closed: false, suspended: null, updated: updated! };
  });

  if (result.notFound) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  if (result.closed) {
    return jsonError(c, 409, "JOB_CLOSED_READ_ONLY", "Closed jobs are read-only. Re-open is not available in this MVP.");
  }
  if (result.suspended !== null) {
    return jsonError(c, 403, "COMPANY_SUSPENDED", result.suspended, { reason: result.suspended });
  }
  const item = toEmployerJobListItem(result.updated, 0, {});
  const detail: EmployerJobDetail = { ...item, description: result.updated.description, requirements: result.updated.requirements };
  return c.json({ job: detail });
});

employerRoutes.patch("/employer/jobs/:id/status", rateLimit("employer_writes", WRITE_LIMIT), requireRole("employer"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  const parsed = await parseJsonBody(c, JobStatusInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const to = parsed.data.status;
  const clerkId = c.get("user").clerkId;

  const ALLOWED: Record<string, string[]> = {
    open: ["paused", "closed"],
    paused: ["open", "closed"],
    closed: [],
  };

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const company = await db.collection<CompanyDoc>("companies").findOne({ ownerId: clerkId }, { projection: { _id: 1, isSuspended: 1, suspendReason: 1 } });
    if (!company) return { notFound: true as const };
    const suspensionBlock = companyWriteBlock(company);
    if (suspensionBlock) return { suspended: suspensionBlock as string };
    const job = await db.collection<JobDoc>("jobs").findOne({ _id: idOid, companyId: String(company._id) }, { projection: { status: 1 } });
    if (!job) return { notFound: true as const };
    if (!ALLOWED[job.status]?.includes(to)) return { invalid: true as const, from: job.status };
    const updated = await db
      .collection<JobDoc>("jobs")
      .findOneAndUpdate({ _id: job._id!, companyId: String(company._id) }, { $set: { status: to, updatedAt: new Date() } }, { returnDocument: "after" });
    return { notFound: false as const, invalid: false as const, status: updated!.status };
  });

  if (result.notFound) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  if ("suspended" in result && result.suspended) {
    return jsonError(c, 403, "COMPANY_SUSPENDED", result.suspended, { reason: result.suspended });
  }
  if (result.invalid) {
    return jsonError(c, 409, "STATUS_FINAL", `A ${result.from} job cannot change its status in this MVP (closed is final).`);
  }
  return c.json({ status: result.status });
});

// ---------------------------------------------------------------------------
// Applicants
// ---------------------------------------------------------------------------

employerRoutes.get("/employer/jobs/:id/applications", requireRole("employer"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  let query: EmployerApplicantQuery;
  try {
    query = EmployerApplicantQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", { issues: (err as { issues?: unknown }).issues });
  }
  const { page, limit } = query;
  const stage = query.stage;

  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  if (!company) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");

  // Ownership: the JOB must belong to this employer's company - a foreign
  // job's applicant list is 404, not an empty page.
  const jobOwned = await withDb(c.env, execCtx(c), (db) =>
    db.collection<JobDoc>("jobs").findOne({ _id: idOid, companyId: String(company._id) }, { projection: { _id: 1 } }),
  );
  if (!jobOwned) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");

  const filter: Record<string, unknown> = { jobId: id, companyId: String(company._id) };
  if (stage) filter.stage = stage;

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const appsCol = db.collection<ApplicationDoc>("applications");
    const [docs, total, stageGroups] = await Promise.all([
      appsCol.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      appsCol.countDocuments(filter),
      appsCol.aggregate<{ _id: ApplicationStage; count: number }>([
        { $match: { jobId: id, companyId: String(company._id) } },
        { $group: { _id: "$stage", count: { $sum: 1 } } },
      ]).toArray(),
    ]);
    const summaries = await candidateSummaries(db, docs.map((d) => d.candidateId));
    return { docs, total, stageGroups, summaries };
  });

  const stageCounts: Partial<Record<ApplicationStage, number>> = {};
  for (const g of result.stageGroups) stageCounts[g._id] = g.count;

  const items: EmployerApplicantListItem[] = result.docs.map((doc) => {
    const summary = result.summaries.get(doc.candidateId);
    return {
      id: String(doc._id),
      jobId: doc.jobId,
      stage: doc.stage,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
      candidate: {
        fullName: summary?.fullName ?? "Unknown candidate",
        headline: summary?.headline ?? "",
        avatarUrl: summary?.avatarUrl ?? "",
        skills: summary?.skills ?? [],
      },
    };
  });

  return c.json({
    items,
    page,
    limit,
    total: result.total,
    totalPages: Math.max(1, Math.ceil(result.total / limit)),
    stageCounts,
  } satisfies EmployerApplicantListResponse);
});

employerRoutes.get("/employer/applications/:id", requireRole("employer"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  if (!company) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const companyId = String(company._id);

  const result = await withDb(c.env, execCtx(c), async (db) => {
    // companyId in the filter: another employer's application is simply 404.
    const app = await db.collection<ApplicationDoc>("applications").findOne({ _id: idOid, companyId });
    if (!app) return null;
    const [job, events, notes] = await Promise.all([
      db.collection<JobDoc>("jobs").findOne({ _id: new ObjectId(app.jobId) }, { projection: { title: 1, slug: 1 } }),
      db.collection<ApplicationEventDoc>("application_events").find({ applicationId: id }).sort({ createdAt: 1, _id: 1 }).toArray(),
      db.collection<EmployerNoteDoc>("employer_notes").find({ applicationId: id }).sort({ createdAt: 1, _id: 1 }).toArray(),
    ]);
    // Full candidate profile (email included - employer detail only).
    const candidateDoc = await db.collection<UserDoc>("users").findOne({ _id: new ObjectId(app.candidateId) });
    return { app, job, events, notes, candidateDoc };
  });

  if (!result) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const { app, job, events, notes, candidateDoc } = result;
  const summary = candidateDoc
    ? { fullName: candidateDoc.fullName, headline: candidateDoc.headline, avatarUrl: candidateDoc.avatarUrl, skills: candidateDoc.skills }
    : { fullName: "Unknown candidate", headline: "", avatarUrl: "", skills: [] };

  const detail: EmployerApplicantDetail = {
    id: String(app._id),
    jobId: app.jobId,
    stage: app.stage,
    createdAt: app.createdAt.toISOString(),
    updatedAt: app.updatedAt.toISOString(),
    candidate: {
      ...summary,
      email: candidateDoc?.email ?? "",
      experienceSummary: candidateDoc?.experienceSummary ?? "",
      portfolioUrl: candidateDoc?.portfolioUrl ?? "",
      // STEP 6: external links only; private asset travels as metadata.
      resumeUrl:
        candidateDoc?.resumeUrl && !candidateDoc.resumeUrl.startsWith("https://res.cloudinary.com/")
          ? candidateDoc.resumeUrl
          : "",
      resumeAsset: candidateDoc?.resumeAsset
        ? { originalFilename: candidateDoc.resumeAsset.originalFilename, bytes: candidateDoc.resumeAsset.bytes, format: candidateDoc.resumeAsset.format }
        : null,
    },
    jobTitle: job?.title ?? app.jobTitle,
    jobSlug: job?.slug ?? "",
    coverNote: app.coverNote,
    applicationPortfolioUrl: app.portfolioUrl,
    // STEP 6: the application snapshot's asset metadata; external links pass through.
    applicationResumeUrl: app.resumeUrl.startsWith("https://res.cloudinary.com/") ? "" : app.resumeUrl,
    applicationResumeAsset: app.resumeAsset
      ? { originalFilename: app.resumeAsset.originalFilename, bytes: app.resumeAsset.bytes, format: app.resumeAsset.format }
      : null,
    events: events.map((e) => ({
      id: String(e._id),
      fromStage: e.fromStage,
      toStage: e.toStage,
      note: e.note,
      changedBy: e.changedBy,
      createdAt: e.createdAt.toISOString(),
    })),
    notes: notes.map(toEmployerNote),
  };
  return c.json({ application: detail });
});

employerRoutes.patch("/employer/applications/:id/stage", rateLimit("employer_writes", WRITE_LIMIT), requireRole("employer"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const parsed = await parseJsonBody(c, StageChangeInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const { toStage, note } = parsed.data;
  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  if (!company) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const suspensionBlock = companyWriteBlock(company);
  if (suspensionBlock) return jsonError(c, 403, "COMPANY_SUSPENDED", suspensionBlock, { reason: suspensionBlock });
  const companyId = String(company._id);

  // Read current stage (ownership-checked), validate the transition, then do
  // the atomic conditional update inside applyStageChange.
  const current = await withDb(c.env, execCtx(c), (db) =>
    db.collection<ApplicationDoc>("applications").findOne({ _id: idOid, companyId }, { projection: { stage: 1, updatedAt: 1 } }),
  );
  if (!current) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  // Optimistic concurrency: when the caller declares the stage it saw, that
  // baseline (not a fresh read) decides validity - closing the read-then-
  // update window so simultaneous conflicting changes cannot both succeed.
  const fromStage = parsed.data.fromStage ?? current.stage;
  if (!canTransition(fromStage, toStage)) {
    return jsonError(c, 409, "INVALID_TRANSITION", `Cannot move an application from ${fromStage} to ${toStage}.`, {
      fromStage,
      toStage,
    });
  }

  const outcome = await applyStageChange(c.env, execCtx(c), {
    applicationId: id,
    applicationOid: idOid,
    companyId,
    fromStage,
    expectedUpdatedAt: current.updatedAt,
    toStage,
    note: note ?? "",
    changedBy: c.get("user").clerkId,
  });
  if (outcome === "missing") return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  if (outcome === "conflict") {
    return jsonError(c, 409, "INVALID_TRANSITION", "This application was just updated by someone else. Refresh and try again.", {
      fromStage: current.stage,
      toStage,
    });
  }
  return c.json({ stage: toStage });
});

employerRoutes.post("/employer/applications/:id/notes", rateLimit("employer_writes", WRITE_LIMIT), requireRole("employer"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const parsed = await parseJsonBody(c, NoteInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  if (!company) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const suspensionBlock = companyWriteBlock(company);
  if (suspensionBlock) return jsonError(c, 403, "COMPANY_SUSPENDED", suspensionBlock, { reason: suspensionBlock });

  const note = await withDb(c.env, execCtx(c), async (db) => {
    // Ownership: the application must belong to this employer's company.
    const app = await db.collection<ApplicationDoc>("applications").findOne(
      { _id: idOid, companyId: String(company._id) },
      { projection: { jobId: 1 } },
    );
    if (!app) return null;
    const now = new Date();
    const doc: EmployerNoteDoc = {
      applicationId: id,
      jobId: app.jobId,
      companyId: String(company._id),
      authorId: c.get("user").clerkId,
      text: parsed.data.text,
      createdAt: now,
    };
    const inserted = await db.collection<EmployerNoteDoc>("employer_notes").insertOne(doc);
    return toEmployerNote({ ...doc, _id: inserted.insertedId });
  });

  if (!note) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  return c.json({ note }, 201);
});

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

employerRoutes.get("/employer/metrics", requireRole("employer"), async (c) => {
  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  if (!company) {
    return c.json({
      activeJobs: 0,
      pendingJobs: 0,
      totalJobs: 0,
      totalApplicants: 0,
      stageCounts: {},
      hiredCount: 0,
      topJobs: [],
      recentApplicants: [],
    } satisfies EmployerMetrics);
  }
  const companyId = String(company._id);

  const metrics = await withDb(c.env, execCtx(c), async (db) => {
    const jobsCol = db.collection<JobDoc>("jobs");
    const appsCol = db.collection<ApplicationDoc>("applications");
    const [jobCounts, appTotals, stageGroups, topJobs, recentDocs] = await Promise.all([
      jobsCol.aggregate<{ _id: string; count: number }>([
        { $match: { companyId } },
        { $group: { _id: { $concat: [{ $toString: "$moderationStatus" }, ":", "$status"] }, count: { $sum: 1 } } },
      ]).toArray(),
      appsCol.countDocuments({ companyId }),
      appsCol.aggregate<{ _id: ApplicationStage; count: number }>([
        { $match: { companyId } },
        { $group: { _id: "$stage", count: { $sum: 1 } } },
      ]).toArray(),
      appsCol
        .aggregate<{ _id: string; count: number }>([
          { $match: { companyId } },
          { $group: { _id: "$jobId", count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
          { $limit: 5 },
        ])
        .toArray(),
      appsCol.find({ companyId }).sort({ createdAt: -1 }).limit(5).toArray(),
    ]);

    const jobStatuses = await jobsCol
      .find({ companyId }, { projection: { title: 1, _id: 1 } })
      .toArray();
    const titleById = new Map(jobStatuses.map((j) => [String(j._id), j.title]));

    let activeJobs = 0;
    let pendingJobs = 0;
    let totalJobs = 0;
    for (const row of jobCounts) {
      const [moderation, status] = row._id.split(":");
      totalJobs += row.count;
      if (moderation === "approved" && status === "open") activeJobs += row.count;
      if (moderation === "pending") pendingJobs += row.count;
    }

    const stageCounts: Partial<Record<ApplicationStage, number>> = {};
    for (const g of stageGroups) stageCounts[g._id] = g.count;

    const summaries = await candidateSummaries(db, recentDocs.map((d) => d.candidateId));
    const recentApplicants: EmployerApplicantListItem[] = recentDocs.map((doc) => {
      const s = summaries.get(doc.candidateId);
      return {
        id: String(doc._id),
        jobId: doc.jobId,
        stage: doc.stage,
        createdAt: doc.createdAt.toISOString(),
        updatedAt: doc.updatedAt.toISOString(),
        candidate: {
          fullName: s?.fullName ?? "Unknown candidate",
          headline: s?.headline ?? "",
          avatarUrl: s?.avatarUrl ?? "",
          skills: s?.skills ?? [],
        },
      };
    });

    return {
      activeJobs,
      pendingJobs,
      totalJobs,
      totalApplicants: appTotals,
      stageCounts,
      hiredCount: stageCounts.hired ?? 0,
      topJobs: topJobs.map((t) => ({ jobId: t._id, title: titleById.get(t._id) ?? "Unknown job", applicantCount: t.count })),
      recentApplicants,
    };
  });

  return c.json(metrics satisfies EmployerMetrics);
});

// ---------------------------------------------------------------------------
// GET /api/employer/applications/:id/resume-link (Phase 6A STEP 6)
// Short-lived (~5 min) private download link for an applicant's resume asset.
// Authorization: only the employer who owns the job's company (Phase 5 rule:
// suspended companies may still VIEW applicants); the candidate being
// deactivated or deleted returns 410 GONE. Cache-Control: no-store.
// ---------------------------------------------------------------------------
employerRoutes.get("/employer/applications/:id/resume-link", requireRole("employer"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const company = await ownCompany(c.env, c.get("user").clerkId, execCtx(c));
  if (!company) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const app = await db.collection<ApplicationDoc>("applications").findOne({ _id: idOid, companyId: String(company._id) });
    if (!app) return { app: null, candidate: null } as const;
    const candidate = await db.collection<UserDoc>("users").findOne({ _id: new ObjectId(app.candidateId) });
    return { app, candidate } as const;
  });
  if (!result.app) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  // Deleted or deactivated candidate: the resume is gone or must not be shared.
  if (!result.candidate || result.candidate.isActive === false || result.candidate.deletedAt) {
    return jsonError(c, 410, ERROR_CODES.GONE, "The candidate's account is no longer active. The resume is not available.");
  }
  if (!result.app.resumeAsset) {
    return jsonError(c, 404, ERROR_CODES.NO_RESUME_ASSET, "This application has no uploaded resume attached (external link only).");
  }
  const url = await resumeDownloadUrl(c.env, result.app.resumeAsset);
  c.header("Cache-Control", "no-store");
  return c.json({ url, expiresAt: Math.floor(Date.now() / 1000) + 300, asset: { originalFilename: result.app.resumeAsset.originalFilename, format: result.app.resumeAsset.format, bytes: result.app.resumeAsset.bytes } });
});

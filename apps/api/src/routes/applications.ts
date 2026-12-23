/**
 * Applications API (Phase 3) - candidate only.
 *
 *  POST /api/jobs/:id/apply           apply to an approved+open job (10/hour/user)
 *  GET  /api/jobs/:id/my-application  { applied, applicationId?, stage?, appliedAt? }
 *  GET  /api/applications/mine        paginated list, optional stage filter
 *  GET  /api/applications/:id         detail + stage history (owner only)
 *
 * Race-safety: duplicate applications are prevented by the UNIQUE
 * { jobId, candidateId } index; the insert is attempted first and error 11000
 * is mapped to 409 DUPLICATE_APPLICATION. No check-then-insert.
 *
 * Transaction choice (documented): MongoDB transactions require a replica
 * set / cluster; the local dev database is a standalone mongod and the
 * Worker keeps CPU time light. We therefore insert the application first
 * (unique index protects it) and then the initial event; event-insertion
 * failure is non-fatal but logged so it can be replayed by a later job.
 */
import { Hono } from "hono";
import { ObjectId } from "mongodb";
import {
  ApplicationDetail,
  ApplicationListQuerySchema,
  ApplicationStage,
  ApplyInputSchema,
  MyApplicationStatus,
  PublicApplication,
  parseCloudinaryUrl,
  type ApplicationDoc,
  type ApplicationEvent,
  type ApplicationEventDoc,
  type CompanyDoc,
  type JobDoc,
} from "@hirepulse/shared";
import { authenticate, requireRole, type AuthContext } from "../middleware/auth";
import type { Env } from "../env";
import { rateLimit } from "../middleware/ratelimit";
import { ERROR_CODES, jsonError } from "../lib/errors";
import { buildResumeAsset, InvalidResumeAssetError, isCloudinaryResumeUrl, resumeDownloadUrl } from "../lib/resume-asset";
import { parseObjectId } from "../lib/objectid";
import { parseJsonBody, validationError } from "../lib/validation";
import { withDb } from "../mongo";
import { execCtx } from "../mongo-ctx";

const APPLY_LIMIT = { limit: 10, windowSeconds: 3600 } as const;

/**
 * Resolve an idOrSlug to an approved job document (or null). Phase 5: jobs of
 * suspended companies resolve to null, so applying is impossible (404). The
 * candidate's /applications/mine list does NOT use this helper, so existing
 * applications to suspended companies remain visible.
 */
async function findApprovedJob(env: Env, idOrSlug: string): Promise<JobDoc | null> {
  return withDb(env, undefined, async (db) => {
    const jobs = db.collection<JobDoc>("jobs");
    const idOid = parseObjectId(idOrSlug);
    if (idOid) {
      return jobs.findOne({ _id: idOid, moderationStatus: "approved", companySuspended: { $ne: true } });
    }
    return jobs.findOne({ slug: idOrSlug, moderationStatus: "approved", companySuspended: { $ne: true } });
  });
}

/** Map a Mongo duplicate-key error to a friendly 409. */
function isDuplicateKey(err: unknown): boolean {
  return (err as { code?: number }).code === 11000;
}

export const applicationRoutes = new Hono<AuthContext>();

// Auth for every route in this sub-app. Candidates only (each endpoint below
// also calls requireRole("candidate") for the role check + clear 403).
applicationRoutes.use("*", authenticate);

// --------------------------------------------------------------------------
// POST /api/jobs/:id/apply
// --------------------------------------------------------------------------
applicationRoutes.post("/jobs/:id/apply", rateLimit("apply", APPLY_LIMIT), requireRole("candidate"), async (c) => {
  const parsed = await parseJsonBody(c, ApplyInputSchema);
  if (!parsed.ok) return validationError(c, parsed);
  const input = parsed.data;

  const job = await findApprovedJob(c.env, c.req.param("id"));
  if (!job) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  }
  if (job.status !== "open") {
    return jsonError(
      c,
      409,
      "JOB_NOT_ACCEPTING",
      job.status === "paused"
        ? "This role is paused and is not accepting applications right now."
        : "This role has been closed and is no longer accepting applications.",
      { jobStatus: job.status },
    );
  }

  const user = c.get("user");
  const userId = String(user._id);

  // STEP 6: resolve the resume. Priority: body resumeAsset (private asset
  // snapshot) > body resumeUrl (external link) > profile resumeAsset >
  // profile resumeUrl (external link). Cloudinary resume files are NEVER
  // stored as URLs on the application - only as a server-verified asset
  // snapshot; external links stay ordinary https links.
  let resumeUrl = "";
  let resumeAsset: ApplicationDoc["resumeAsset"] = null;
  const bodyResume = input.resumeUrl?.trim() ?? "";
  if (bodyResume) {
    if (parseCloudinaryUrl(bodyResume)) {
      return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Resume files must be uploaded through HirePulse. Use an external https link or attach your uploaded resume.", {
        field: "resumeUrl",
      });
    }
    resumeUrl = bodyResume;
  }
  if (input.resumeAsset) {
    try {
      resumeAsset = buildResumeAsset(input.resumeAsset, user);
    } catch (err) {
      if (err instanceof InvalidResumeAssetError) {
        return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, err.message, { field: "resumeAsset" });
      }
      throw err;
    }
  }
  if (!resumeAsset && !resumeUrl) {
    // Fall back to the profile defaults (asset first, then external link).
    if (user.resumeAsset) {
      resumeAsset = user.resumeAsset;
    } else {
      const profileResume = user.resumeUrl?.trim() ?? "";
      // A legacy profile Cloudinary URL is private-only data; never copy it
      // as a link onto the application.
      resumeUrl = isCloudinaryResumeUrl(profileResume) ? "" : profileResume;
    }
  }
  if (!resumeAsset && !resumeUrl) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "A resume is required. Add one to your profile or attach it here.", {
      field: "resumeUrl",
    });
  }

  const now = new Date();

  try {
    const inserted = await withDb(c.env, execCtx(c), async (db) => {
      const appsCol = db.collection<ApplicationDoc>("applications");

      // companyName snapshot: one extra read, once per apply.
      const company = await db
        .collection<CompanyDoc>("companies")
        .findOne({ _id: new ObjectId(job.companyId) }, { projection: { name: 1 } });

      const application: ApplicationDoc = {
        jobId: String(job._id),
        candidateId: userId,
        companyId: job.companyId,
        jobTitle: job.title,
        companyName: company?.name ?? "Unknown",
        coverNote: input.coverNote,
        portfolioUrl: input.portfolioUrl?.trim() ?? "",
        resumeUrl,
        resumeAsset,
        stage: "submitted",
        createdAt: now,
        updatedAt: now,
      };

      // Race-safe: the UNIQUE { jobId, candidateId } index rejects a second
      // insert; error 11000 maps to 409 below.
      const result = await appsCol.insertOne(application);
      const inserted: ApplicationDoc = { ...application, _id: result.insertedId };

      // Initial event. Non-fatal on failure (logged) - see module docstring.
      try {
        const event: Omit<ApplicationEventDoc, "_id"> = {
          applicationId: String(inserted._id),
          fromStage: null,
          toStage: "submitted",
          note: "Application submitted.",
          changedBy: userId,
          createdAt: now,
        };
        await db.collection<ApplicationEventDoc>("application_events").insertOne(event as ApplicationEventDoc);
      } catch (eventErr) {
        console.error("application event insert failed (non-fatal)", {
          applicationId: String(inserted._id),
          error: eventErr instanceof Error ? eventErr.message : eventErr,
        });
      }

      return inserted;
    });

    return c.json({ application: toPublicApplication(inserted, { jobSlug: job.slug }) }, 201);
  } catch (err) {
    if (isDuplicateKey(err)) {
      return jsonError(c, 409, "DUPLICATE_APPLICATION", "You have already applied to this job.");
    }
    throw err;
  }
});

// --------------------------------------------------------------------------
// GET /api/jobs/:id/my-application
// --------------------------------------------------------------------------
applicationRoutes.get("/jobs/:id/my-application", requireRole("candidate"), async (c) => {
  const job = await findApprovedJob(c.env, c.req.param("id"));
  if (!job) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Job not found.");
  }
  const userId = String(c.get("user")._id);
  const app = await withDb(c.env, execCtx(c), async (db) =>
    db.collection<ApplicationDoc>("applications").findOne({ jobId: String(job._id), candidateId: userId }),
  );
  const status: MyApplicationStatus = app
    ? {
        applied: true,
        applicationId: String(app._id),
        stage: app.stage,
        appliedAt: app.createdAt.toISOString(),
      }
    : { applied: false };
  return c.json(status);
});

// --------------------------------------------------------------------------
// GET /api/applications/mine
// --------------------------------------------------------------------------
function toPublicApplication(
  doc: ApplicationDoc,
  refs: { jobSlug?: string | null; companySlug?: string | null; jobLogoUrl?: string | null },
): PublicApplication {
  return {
    id: String(doc._id),
    jobId: doc.jobId,
    jobTitle: doc.jobTitle,
    companyName: doc.companyName,
    jobSlug: refs.jobSlug ?? null,
    companySlug: refs.companySlug ?? null,
    jobLogoUrl: refs.jobLogoUrl ?? null,
    stage: doc.stage,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

applicationRoutes.get("/applications/mine", requireRole("candidate"), async (c) => {
  let query: { stage?: ApplicationStage; page: number; limit: number };
  try {
    query = ApplicationListQuerySchema.parse(Object.fromEntries(new URL(c.req.url).searchParams));
  } catch (err) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Invalid query parameters.", {
      issues: (err as { issues?: unknown }).issues,
    });
  }

  const userId = String(c.get("user")._id);
  const filter: Record<string, unknown> = { candidateId: userId };
  if (query.stage) filter.stage = query.stage;

  const result = await withDb(c.env, execCtx(c), async (db) => {
    const apps = db.collection<ApplicationDoc>("applications");
    const [docs, total, stageGroups] = await Promise.all([
      apps.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
      apps.countDocuments(filter),
      // One aggregation over the candidate's applications (indexed by
      // candidateId) so dashboards get exact per-stage counts in this request.
      apps
        .aggregate([{ $match: { candidateId: userId } }, { $group: { _id: "$stage", count: { $sum: 1 } } }])
        .toArray(),
    ]);
    const stageCounts: Partial<Record<ApplicationStage, number>> = {};
    for (const g of stageGroups) {
      stageCounts[g._id as ApplicationStage] = g.count;
    }

    // Two batched reference lookups (no N+1): job slugs + company slugs/logos.
    const jobIds = [...new Set(docs.map((d) => new ObjectId(d.jobId)))];
    const companyIds = [...new Set(docs.map((d) => new ObjectId(d.companyId)))];
    const [jobDocs, companyDocs] = await Promise.all([
      jobIds.length
        ? db.collection<JobDoc>("jobs").find({ _id: { $in: jobIds } }, { projection: { slug: 1, companyId: 1 } }).toArray()
        : Promise.resolve([] as (JobDoc & Pick<Required<JobDoc>, "slug">)[]),
      companyIds.length
        ? db.collection<CompanyDoc>("companies").find({ _id: { $in: companyIds } }, { projection: { slug: 1, logoUrl: 1 } }).toArray()
        : Promise.resolve([] as CompanyDoc[]),
    ]);
    const jobByCompany = new Map(jobDocs.map((j) => [String(j._id), j]));
    const companyById = new Map(companyDocs.map((co) => [String(co._id), co]));

    const items = docs.map((doc) => {
      const job = jobByCompany.get(doc.jobId);
      const company = companyById.get(doc.companyId);
      return toPublicApplication(doc, {
        jobSlug: job?.slug ?? null,
        companySlug: company?.slug ?? null,
        jobLogoUrl: company?.logoUrl ?? null,
      });
    });
    return { items, total, stageCounts };
  });

  return c.json({
    items: result.items,
    page: query.page,
    limit: query.limit,
    total: result.total,
    totalPages: Math.max(1, Math.ceil(result.total / query.limit)),
    stageCounts: result.stageCounts,
  });
});

// --------------------------------------------------------------------------
// GET /api/applications/:id - owner only (ownership enforced in the query)
// --------------------------------------------------------------------------
applicationRoutes.get("/applications/:id", requireRole("candidate"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  }
  const userId = String(c.get("user")._id);

  const result = await withDb(c.env, execCtx(c), async (db) => {
    // candidateId in the filter: another candidate's application is simply 404.
    const doc = await db
      .collection<ApplicationDoc>("applications")
      .findOne({ _id: idOid, candidateId: userId });
    if (!doc) return null;

    const events = await db
      .collection<ApplicationEventDoc>("application_events")
      .find({ applicationId: id }, { sort: { createdAt: 1, _id: 1 } })
      .toArray();

    const [job, company] = await Promise.all([
      db.collection<JobDoc>("jobs").findOne({ _id: new ObjectId(doc.jobId) }, { projection: { slug: 1 } }),
      db.collection<CompanyDoc>("companies").findOne({ _id: new ObjectId(doc.companyId) }, { projection: { slug: 1, logoUrl: 1 } }),
    ]);
    return { doc, events, jobSlug: job?.slug ?? null, companySlug: company?.slug ?? null, jobLogoUrl: company?.logoUrl ?? null };
  });

  if (!result) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  }

  const detail: ApplicationDetail = {
    ...toPublicApplication(result.doc, {
      jobSlug: result.jobSlug,
      companySlug: result.companySlug,
      jobLogoUrl: result.jobLogoUrl,
    }),
    coverNote: result.doc.coverNote,
    portfolioUrl: result.doc.portfolioUrl,
    // STEP 6: only external links are exposed; private assets travel as
    // metadata (the UI fetches a short-lived link via /resume-link).
    resumeUrl: isCloudinaryResumeUrl(result.doc.resumeUrl) ? "" : result.doc.resumeUrl,
    resumeAsset: result.doc.resumeAsset
      ? { originalFilename: result.doc.resumeAsset.originalFilename, bytes: result.doc.resumeAsset.bytes, format: result.doc.resumeAsset.format }
      : null,
    events: result.events.map(
      (e): ApplicationEvent => ({
        id: String(e._id),
        fromStage: e.fromStage,
        toStage: e.toStage,
        note: e.note,
        changedBy: e.changedBy,
        createdAt: e.createdAt.toISOString(),
      }),
    ),
  };
  return c.json({ application: detail });
});

// ---------------------------------------------------------------------------
// GET /api/applications/:id/resume-link (Phase 6A STEP 6)
// Short-lived (~5 min) private download link for the application's resume
// asset snapshot. Authorization: only the candidate who owns the application
// (companyId/ownership filter => anyone else gets 404). Cache-Control: no-store.
// ---------------------------------------------------------------------------
applicationRoutes.get("/applications/:id/resume-link", requireRole("candidate"), async (c) => {
  const id = c.req.param("id");
  const idOid = parseObjectId(id);
  if (!idOid) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  const user = c.get("user");
  const doc = await withDb(c.env, execCtx(c), (db) =>
    db.collection<ApplicationDoc>("applications").findOne({ _id: idOid, candidateId: String(user._id) }),
  );
  if (!doc) return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Application not found.");
  if (!doc.resumeAsset) {
    return jsonError(c, 404, ERROR_CODES.NO_RESUME_ASSET, "This application has no uploaded resume attached (external link only).");
  }
  const url = await resumeDownloadUrl(c.env, doc.resumeAsset);
  c.header("Cache-Control", "no-store");
  return c.json({ url, expiresAt: Math.floor(Date.now() / 1000) + 300, asset: { originalFilename: doc.resumeAsset.originalFilename, format: doc.resumeAsset.format, bytes: doc.resumeAsset.bytes } });
});

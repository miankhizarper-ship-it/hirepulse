/**
 * Jobs & companies: shared schemas and types (Phase 2).
 * JobListQuery is parsed from URL query strings with safe coercion and
 * defaults - the same function is used by the API and the web app.
 */
import { z } from "zod";
import type { ObjectId } from "mongodb";
import { JobTypeSchema, WorkModeSchema } from "./enums";

// ---------------------------------------------------------------------------
// Enums / primitives
// ---------------------------------------------------------------------------

export const SALARY_PERIODS = ["year", "month", "hour", "project"] as const;
export const SalaryPeriodSchema = z.enum(SALARY_PERIODS);
export type SalaryPeriod = z.infer<typeof SalaryPeriodSchema>;

export const JOB_STATUSES = ["open", "paused", "closed"] as const;
export const JobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const MODERATION_STATUSES = ["pending", "approved", "flagged"] as const;
export const ModerationStatusSchema = z.enum(MODERATION_STATUSES);
export type ModerationStatus = z.infer<typeof ModerationStatusSchema>;

// ---------------------------------------------------------------------------
// Company
// ---------------------------------------------------------------------------

export interface CompanyDoc {
  _id?: ObjectId;
  ownerId: string;
  name: string;
  slug: string;
  website: string;
  description: string;
  logoUrl: string;
  location: string;
  isVerified: boolean;
  /** Phase 5 admin fields. */
  isSuspended: boolean;
  suspendReason: string | null;
  suspendedAt: Date | null;
  suspendedBy: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicCompany {
  name: string;
  slug: string;
  website: string;
  description: string;
  logoUrl: string;
  location: string;
  isVerified: boolean;
}

export function toPublicCompany(doc: CompanyDoc): PublicCompany {
  return {
    name: doc.name,
    slug: doc.slug,
    website: doc.website,
    description: doc.description,
    logoUrl: doc.logoUrl,
    location: doc.location,
    isVerified: doc.isVerified,
  };
}

/** Company summary embedded in job responses (never the full document). */
export interface CompanySummary {
  name: string;
  slug: string;
  logoUrl: string;
  isVerified: boolean;
}

// ---------------------------------------------------------------------------
// Job (as stored) and PublicJob (as returned)
// ---------------------------------------------------------------------------

export interface JobDoc {
  _id?: ObjectId;
  companyId: string;
  postedBy: string;
  title: string;
  slug: string;
  category: string;
  techStack: string[];
  jobType: z.infer<typeof JobTypeSchema>;
  workMode: z.infer<typeof WorkModeSchema>;
  location: string;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  salaryPeriod: SalaryPeriod | null;
  description: string;
  requirements: string;
  status: JobStatus;
  moderationStatus: ModerationStatus;
  isFeatured: boolean;
  flagReason: string | null;
  /** Clerk id of the admin who last moderated (Phase 5). */
  moderatedBy: string | null;
  moderatedAt: Date | null;
  /** Denormalized from companies.isSuspended (Phase 5): suspended companies'
   *  jobs are hidden from public surfaces without a join. */
  companySuspended: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicJob {
  id: string;
  title: string;
  slug: string;
  category: string;
  techStack: string[];
  jobType: z.infer<typeof JobTypeSchema>;
  workMode: z.infer<typeof WorkModeSchema>;
  location: string;
  salary: { min: number; max: number | null; currency: string; period: SalaryPeriod } | null;
  description: string;
  requirements: string;
  /** "open" | "paused" | "closed" - the UI shows "no longer accepting applications". */
  status: JobStatus;
  isFeatured: boolean;
  createdAt: string;
  updatedAt: string;
  company: CompanySummary;
}

/**
 * Map a stored job to its public shape. Internal fields (postedBy,
 * flagReason, moderationStatus) are structurally absent from PublicJob.
 */
export function toPublicJob(doc: JobDoc, company: CompanySummary): PublicJob {
  const hasSalary = doc.salaryMin !== null && doc.salaryMin !== undefined && doc.currency;
  return {
    id: doc._id ? doc._id.toString() : "",
    title: doc.title,
    slug: doc.slug,
    category: doc.category,
    techStack: doc.techStack,
    jobType: doc.jobType,
    workMode: doc.workMode,
    location: doc.location,
    salary: hasSalary
      ? {
          min: doc.salaryMin as number,
          max: doc.salaryMax ?? null,
          currency: doc.currency as string,
          period: (doc.salaryPeriod ?? "year") as SalaryPeriod,
        }
      : null,
    description: doc.description,
    requirements: doc.requirements,
    status: doc.status,
    isFeatured: doc.isFeatured,
    createdAt: (doc.createdAt instanceof Date ? doc.createdAt : new Date(doc.createdAt)).toISOString(),
    updatedAt: (doc.updatedAt instanceof Date ? doc.updatedAt : new Date(doc.updatedAt)).toISOString(),
    company,
  };
}

// ---------------------------------------------------------------------------
// Job list query - parsed from query string with safe coercion + defaults
// ---------------------------------------------------------------------------

/** Repeated params (?jobType=a&jobType=b) and comma lists (?jobType=a,b) both work. */
function coerceStringArray(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.flatMap((v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : [v]));
  }
  if (typeof value === "string") return value.split(",").map((v) => v.trim()).filter(Boolean);
  return value;
}

const stringArray = z.preprocess(coerceStringArray, z.array(z.string().min(1).max(60)).max(10));

export const SORT_OPTIONS = ["featured", "newest"] as const;
export const SortOptionSchema = z.enum(SORT_OPTIONS);
export type SortOption = z.infer<typeof SortOptionSchema>;

export const JobListQuerySchema = z.strictObject({
  q: z.string().max(100).optional(),
  jobType: z.preprocess(coerceStringArray, z.array(JobTypeSchema).max(3)).optional(),
  workMode: z.preprocess(coerceStringArray, z.array(WorkModeSchema).max(3)).optional(),
  category: z.string().min(1).max(60).optional(),
  techStack: stringArray.optional(),
  sort: SortOptionSchema.default("featured"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});
export type JobListQuery = z.infer<typeof JobListQuerySchema>;

/** URLSearchParams -> JobListQuery. Throws z.ZodError on invalid input. */
export function jobListQueryFromSearchParams(params: URLSearchParams): JobListQuery {
  const raw: Record<string, unknown> = {};
  const q = params.get("q");
  if (q) raw.q = q;
  for (const key of ["jobType", "workMode", "techStack"] as const) {
    const all = params.getAll(key);
    if (all.length > 0) raw[key] = all;
  }
  const category = params.get("category");
  if (category) raw.category = category;
  const sort = params.get("sort");
  if (sort) raw.sort = sort;
  const page = params.get("page");
  if (page) raw.page = page;
  const limit = params.get("limit");
  if (limit) raw.limit = limit;
  return JobListQuerySchema.parse(raw);
}

/** Company page job list: same semantics, page size capped at 20. */
export const CompanyJobsQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(20).default(12),
});
export type CompanyJobsQuery = z.infer<typeof CompanyJobsQuerySchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface JobListResponse {
  items: PublicJob[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CompanyJobsResponse {
  company: PublicCompany;
  jobs: JobListResponse;
}

export interface CountEntry {
  value: string;
  count: number;
}

export interface JobFilterOptions {
  categories: CountEntry[];
  techStacks: CountEntry[];
  jobTypes: CountEntry[];
  workModes: CountEntry[];
}

// ---------------------------------------------------------------------------
// Creation-time validation for seed scripts / (later) employer endpoints
// ---------------------------------------------------------------------------

export const SalaryRangeSchema = z.strictObject({
  min: z.number().int().min(0),
  max: z.number().int().min(0).nullable(),
  currency: z.string().min(3).max(3),
  period: SalaryPeriodSchema,
});

/** Seed-only input (superseded by employer.ts JobInputSchema for the API). */
export const SeedJobInputSchema = z.strictObject({
  companyId: z.string().min(1),
  title: z.string().min(3).max(120),
  slug: z.string().min(3).max(140).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "lowercase kebab-case"),
  category: z.string().min(2).max(60),
  techStack: z.array(z.string().min(1).max(40)).max(20),
  jobType: JobTypeSchema,
  workMode: WorkModeSchema,
  location: z.string().max(120),
  salaryMin: z.number().int().min(0).nullable(),
  salaryMax: z.number().int().min(0).nullable(),
  currency: z.string().min(3).max(3).nullable(),
  salaryPeriod: SalaryPeriodSchema.nullable(),
  description: z.string().min(1).max(10_000),
  requirements: z.string().max(10_000),
  status: JobStatusSchema,
  moderationStatus: ModerationStatusSchema,
  isFeatured: z.boolean(),
  flagReason: z.string().max(500).nullable(),
});
export type SeedJobInput = z.infer<typeof SeedJobInputSchema>;

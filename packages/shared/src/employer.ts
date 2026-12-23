/**
 * Employer portal schemas (Phase 4): company/job inputs, applicant DTOs,
 * stage transition rules, notes and metrics.
 */
import { z } from "zod";
import { ApplicationStage, ApplicationStageSchema } from "./enums";
import { JobStatusSchema, ModerationStatusSchema, SalaryPeriodSchema } from "./jobs";
import { JobTypeSchema, WorkModeSchema } from "./enums";
import { safeHttpsUrlOrEmptySchema } from "./url";

// ---------------------------------------------------------------------------
// Categories (mirror the seed data)
// ---------------------------------------------------------------------------

export const JOB_CATEGORIES = [
  "Frontend",
  "Backend",
  "Full-stack",
  "Mobile",
  "Data",
  "DevOps",
  "Design",
  "Product",
  "QA",
  "Marketing",
] as const;
export const JobCategorySchema = z.enum(JOB_CATEGORIES);
export type JobCategory = z.infer<typeof JobCategorySchema>;

// ---------------------------------------------------------------------------
// Company input / DTO
// ---------------------------------------------------------------------------

export const CompanyInputSchema = z.strictObject({
  name: z.string().trim().min(2, "Company name must be at least 2 characters").max(120),
  website: safeHttpsUrlOrEmptySchema.optional(),
  description: z.string().trim().max(3000).optional(),
  location: z.string().trim().max(120).optional(),
  /** Cloudinary URL in the caller's own logo folder (trust-checked server-side). */
  logoUrl: safeHttpsUrlOrEmptySchema.optional(),
});
export type CompanyInput = z.infer<typeof CompanyInputSchema>;

/** What an employer sees about their own company. */
export interface CompanyDTO {
  id: string;
  name: string;
  slug: string;
  website: string;
  description: string;
  location: string;
  logoUrl: string;
  isVerified: boolean;
  /** Phase 5: employer sees their own suspension state + reason. */
  isSuspended: boolean;
  suspendReason: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Job input (create/update) - plain text only, no HTML
// ---------------------------------------------------------------------------

const plainText = (message: string) => z.string().refine((v) => !/<\s*[a-z!/]/i.test(v), message);

export const JobInputSchema = z
  .strictObject({
    title: z.string().trim().min(5, "Title must be at least 5 characters").max(120),
    category: JobCategorySchema,
    techStack: z.array(z.string().trim().min(1).max(30)).max(12).default([]),
    jobType: JobTypeSchema,
    workMode: WorkModeSchema,
    location: z.string().trim().max(120).optional(),
    salaryMin: z.number().int().min(0).optional().nullable(),
    salaryMax: z.number().int().min(0).optional().nullable(),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/, "Currency must be a 3-letter code").optional().nullable(),
    salaryPeriod: SalaryPeriodSchema.optional().nullable(),
    description: plainText("Description must be plain text (no HTML)").trim().min(50, "Description must be at least 50 characters").max(10_000),
    requirements: plainText("Requirements must be plain text (no HTML)").trim().max(5_000).default(""),
  })
  .superRefine((job, ctx) => {
    // Remote jobs: location optional (defaults to "Remote"); otherwise required.
    if (job.workMode !== "remote" && (!job.location || job.location.length === 0)) {
      ctx.addIssue({ code: "custom", message: "Location is required unless the work mode is remote", path: ["location"] });
    }
    const min = job.salaryMin;
    const max = job.salaryMax;
    if (min !== null && min !== undefined && max !== null && max !== undefined && min > max) {
      ctx.addIssue({ code: "custom", message: "salaryMin must be less than or equal to salaryMax", path: ["salaryMin"] });
    }
    const salaryGiven = [min, max, job.currency, job.salaryPeriod].some((v) => v !== null && v !== undefined);
    if (salaryGiven && (min === null || min === undefined || !job.currency || !job.salaryPeriod)) {
      ctx.addIssue({
        code: "custom",
        message: "A salary range needs min, currency and period together",
        path: ["salaryMin"],
      });
    }
  });
export type JobInput = z.infer<typeof JobInputSchema>;

export const JobStatusInputSchema = z.strictObject({ status: JobStatusSchema });
export type JobStatusInput = z.infer<typeof JobStatusInputSchema>;

/** One row of GET /api/employer/jobs. */
export interface EmployerJobListItem {
  id: string;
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
  salaryPeriod: z.infer<typeof SalaryPeriodSchema> | null;
  status: z.infer<typeof JobStatusSchema>;
  moderationStatus: z.infer<typeof ModerationStatusSchema>;
  flagReason: string | null;
  applicantCount: number;
  stageBreakdown: Partial<Record<ApplicationStage, number>>;
  createdAt: string;
  updatedAt: string;
}

export interface EmployerJobListResponse {
  items: EmployerJobListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface EmployerJobDetail extends EmployerJobListItem {
  description: string;
  requirements: string;
}

// ---------------------------------------------------------------------------
// Stage transitions
// ---------------------------------------------------------------------------

/** Allowed employer moves (MVP): hired and rejected are final. */
export const STAGE_TRANSITIONS: Record<ApplicationStage, ApplicationStage[]> = {
  submitted: ["shortlisted", "rejected"],
  shortlisted: ["interview", "rejected"],
  interview: ["hired", "rejected"],
  hired: [],
  rejected: [],
};

export function canTransition(from: ApplicationStage, to: ApplicationStage): boolean {
  return STAGE_TRANSITIONS[from]?.includes(to) ?? false;
}

export const EmployerApplicantQuerySchema = z.strictObject({
  stage: ApplicationStageSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type EmployerApplicantQuery = z.infer<typeof EmployerApplicantQuerySchema>;

export const StageChangeInputSchema = z.strictObject({
  toStage: ApplicationStageSchema,
  /**
   * The stage the caller SAW when loading the board (optimistic concurrency).
   * When provided, the atomic update matches on it - two simultaneous
   * conflicting changes cannot both succeed (the loser gets 409).
   */
  fromStage: ApplicationStageSchema.optional(),
  note: z.string().trim().max(1000).optional(),
});
export type StageChangeInput = z.infer<typeof StageChangeInputSchema>;

export const NoteInputSchema = z.strictObject({
  text: z.string().trim().min(1, "Note text is required").max(2000),
});
export type NoteInput = z.infer<typeof NoteInputSchema>;

// ---------------------------------------------------------------------------
// Applicants
// ---------------------------------------------------------------------------

export interface EmployerApplicationEvent {
  id: string;
  fromStage: ApplicationStage | null;
  toStage: ApplicationStage;
  note: string;
  changedBy: string;
  createdAt: string;
}

/** Row of GET /api/employer/jobs/:id/applications (Kanban card / list row). */
export interface EmployerApplicantListItem {
  id: string;
  jobId: string;
  stage: ApplicationStage;
  createdAt: string;
  updatedAt: string;
  candidate: {
    fullName: string;
    headline: string;
    avatarUrl: string;
    skills: string[];
  };
}

export interface EmployerApplicantListResponse {
  items: EmployerApplicantListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  stageCounts: Partial<Record<ApplicationStage, number>>;
}

/** GET /api/employer/applications/:id - the ONLY place candidate email is exposed. */
export interface EmployerApplicantDetail extends EmployerApplicantListItem {
  candidate: EmployerApplicantListItem["candidate"] & {
    email: string;
    experienceSummary: string;
    portfolioUrl: string;
    /** EXTERNAL resume link only (STEP 6); private Cloudinary assets never appear as URLs. */
    resumeUrl: string;
    /** Private resume asset metadata (no publicId, no URL, no folder). */
    resumeAsset: { originalFilename: string; bytes: number; format: string } | null;
  };
  jobTitle: string;
  jobSlug: string;
  coverNote: string;
  applicationPortfolioUrl: string;
  /** EXTERNAL resume link only (STEP 6); private assets use the link endpoint. */
  applicationResumeUrl: string;
  /** Private resume asset metadata snapshot (no publicId, no URL). */
  applicationResumeAsset: { originalFilename: string; bytes: number; format: string } | null;
  events: EmployerApplicationEvent[];
  notes: EmployerNote[];
}

export interface EmployerNoteDoc {
  _id?: import("mongodb").ObjectId;
  applicationId: string;
  jobId: string;
  companyId: string;
  authorId: string;
  text: string;
  createdAt: Date;
}

export interface EmployerNote {
  id: string;
  text: string;
  authorId: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

export interface EmployerMetrics {
  activeJobs: number;
  pendingJobs: number;
  totalJobs: number;
  totalApplicants: number;
  stageCounts: Partial<Record<ApplicationStage, number>>;
  hiredCount: number;
  topJobs: Array<{ jobId: string; title: string; applicantCount: number }>;
  recentApplicants: EmployerApplicantListItem[];
}

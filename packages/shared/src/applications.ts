/**
 * Applications: shared schemas and types (Phase 3).
 * Stage history is modeled as application_events; applications store
 * jobTitle/companyName snapshots so "My Applications" still reads well if a
 * job or company later changes.
 */
import { z } from "zod";
import { ApplicationStageSchema, type ApplicationStage } from "./enums";
import { safeHttpsUrlOrEmptySchema, safeHttpsUrlSchema } from "./url";

// ---------------------------------------------------------------------------
// Stage constants and labels
// ---------------------------------------------------------------------------

/** Display order for stage filter tabs / timelines (differs from the storage enum order). */
export const APPLICATION_STAGE_ORDER = ["submitted", "shortlisted", "interview", "hired", "rejected"] as const;

export const APPLICATION_STAGE_LABELS: Record<ApplicationStage, string> = {
  submitted: "Submitted",
  shortlisted: "Shortlisted",
  interview: "Interview",
  hired: "Hired",
  rejected: "Rejected",
};

export function applicationStageLabel(stage: ApplicationStage): string {
  return APPLICATION_STAGE_LABELS[stage];
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export interface ApplicationDoc {
  _id?: import("mongodb").ObjectId;
  jobId: string;
  candidateId: string;
  companyId: string;
  jobTitle: string;
  companyName: string;
  coverNote: string;
  portfolioUrl: string;
  /** External resume link (https) - always safe to expose as a normal link. */
  resumeUrl: string;
  /** Snapshot of the private resume asset AT APPLY TIME (STEP 6). */
  resumeAsset?: import("./index").ResumeAsset | null;
  stage: ApplicationStage;
  createdAt: Date;
  updatedAt: Date;
}

export interface ApplicationEventDoc {
  _id?: import("mongodb").ObjectId;
  applicationId: string;
  fromStage: ApplicationStage | null;
  toStage: ApplicationStage;
  note: string;
  changedBy: string;
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Apply input
// ---------------------------------------------------------------------------

// ResumeAssetInputSchema lives in ./resume.ts (leaf module, no cycle).
export { ResumeAssetInputSchema, type ResumeAssetInput } from "./resume";
import { ResumeAssetInputSchema } from "./resume";

export const ApplyInputSchema = z.strictObject({
  coverNote: z.string().trim().min(20, "Cover note must be at least 20 characters").max(2000),
  portfolioUrl: safeHttpsUrlOrEmptySchema.optional(),
  /**
   * Optional private Cloudinary resume asset (authenticated delivery). When
   * omitted the server falls back to the candidate profile resumeAsset, then
   * to the external resumeUrl. If none exists -> "A resume is required".
   */
  resumeAsset: ResumeAssetInputSchema.optional(),
  /** Optional EXTERNAL resume link (https). Cloudinary URLs are rejected. */
  resumeUrl: safeHttpsUrlSchema.optional(),
});
export type ApplyInput = z.infer<typeof ApplyInputSchema>;

// ---------------------------------------------------------------------------
// Public DTOs (explicit field lists - internal fields never leak)
// ---------------------------------------------------------------------------

export interface ApplicationEvent {
  id: string;
  fromStage: ApplicationStage | null;
  toStage: ApplicationStage;
  note: string;
  changedBy: string;
  createdAt: string;
}

export interface PublicApplication {
  id: string;
  jobId: string;
  /** Snapshots + slugs so the UI can link to the job/company pages. */
  jobTitle: string;
  companyName: string;
  jobSlug: string | null;
  companySlug: string | null;
  jobLogoUrl: string | null;
  stage: ApplicationStage;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationDetail extends PublicApplication {
  coverNote: string;
  portfolioUrl: string;
  /**
   * EXTERNAL resume link only (STEP 6). Empty when the resume is a private
   * Cloudinary asset - private assets are NEVER exposed as URLs; the UI uses
   * the /resume-link endpoints to obtain a short-lived link instead.
   */
  resumeUrl: string;
  /** Private resume asset metadata (no publicId, no URL, no folder). */
  resumeAsset?: { originalFilename: string; bytes: number; format: string } | null;
  events: ApplicationEvent[];
}

export interface ApplicationListResponse {
  items: PublicApplication[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  /** Counts per stage across ALL of the user's applications (not just this page). */
  stageCounts?: Partial<Record<ApplicationStage, number>>;
}

/** GET /api/jobs/:id/my-application */
export interface MyApplicationStatus {
  applied: boolean;
  applicationId?: string;
  stage?: ApplicationStage;
  appliedAt?: string;
}

/** Query params for GET /api/applications/mine */
export const ApplicationListQuerySchema = z.strictObject({
  stage: ApplicationStageSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type ApplicationListQuery = z.infer<typeof ApplicationListQuerySchema>;

// ---------------------------------------------------------------------------
// Upload signing
// ---------------------------------------------------------------------------

export const UploadPurposeSchema = z.enum(["resume", "avatar"]);
export type UploadPurpose = z.infer<typeof UploadPurposeSchema>;

export interface UploadSignResponse {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  /** Server-decided folder: hirepulse/resumes/<userId>, avatars/... or logos/... */
  folder: string;
  /** Unguessable server-generated public_id (never the original filename). */
  publicId: string;
  uploadPreset: string;
  resourceType: "raw" | "image";
  allowedFormats: string[];
  maxBytes: number;
  /** "authenticated" for resumes (private), "upload" for public images. */
  deliveryType: "authenticated" | "upload";
}

export const MAX_RESUME_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
export const RESUME_ALLOWED_FORMATS = ["pdf"] as const;
export const AVATAR_ALLOWED_FORMATS = ["jpg", "png", "webp"] as const;

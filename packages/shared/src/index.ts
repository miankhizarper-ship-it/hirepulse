/**
 * HirePulse shared schemas, enums and types.
 * Imported by apps/web (client) and apps/api (Cloudflare Worker).
 * The API is the source of truth for roles; clients only read them.
 */
import { z } from "zod";
import type { Role } from "./enums";
import { safeHttpsUrlOrEmptySchema } from "./url";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

// Core enums now live in ./enums.ts (see circular-import note).
export * from "./enums";

// ---------------------------------------------------------------------------
// Profile update (PATCH /api/me)
// Only fields a user may edit themselves. role / clerkId / email / isActive
// are deliberately NOT part of this schema.
// ---------------------------------------------------------------------------

const urlOrEmpty = z.union([z.url().max(500), z.literal("")]);

export { ResumeAssetInputSchema, type ResumeAssetInput } from "./resume";
import { ResumeAssetInputSchema } from "./resume";

export const UpdateProfileInputSchema = z.strictObject({
  fullName: z.string().min(1).max(120).optional(),
  headline: z.string().max(140).optional(),
  skills: z.array(z.string().min(1).max(40)).max(30).optional(),
  experienceSummary: z.string().max(4000).optional(),
  portfolioUrl: urlOrEmpty.optional(),
  // STEP 6: resumeUrl accepts EXTERNAL https links only; the private
  // Cloudinary resume is referenced via resumeAsset (validated server-side).
  resumeUrl: safeHttpsUrlOrEmptySchema.optional(),
  /** Private resume asset reference; null clears it. */
  resumeAsset: ResumeAssetInputSchema.nullable().optional(),
  avatarUrl: safeHttpsUrlOrEmptySchema.optional(),
});
export type UpdateProfileInput = z.infer<typeof UpdateProfileInputSchema>;

// ---------------------------------------------------------------------------
// Onboarding (POST /api/me/onboard)
// A user picks candidate or employer exactly once. Admin can never be chosen
// here - admins are created only by the platform owner via the Clerk dashboard.
// ---------------------------------------------------------------------------

export const OnboardInputSchema = z.strictObject({
  role: z.enum(["candidate", "employer"]),
});
export type OnboardInput = z.infer<typeof OnboardInputSchema>;

// ---------------------------------------------------------------------------
// API error shape - every non-2xx response from the API looks like this
// ---------------------------------------------------------------------------

export const ApiErrorCodeSchema = z.string();
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------------------
// User profile as returned by GET /api/me (no internal fields)
// ---------------------------------------------------------------------------

export interface PublicUser {
  clerkId: string;
  email: string;
  fullName: string;
  /** null until the user completes onboarding */
  role: Role | null;
  headline: string;
  skills: string[];
  experienceSummary: string;
  portfolioUrl: string;
  /** EXTERNAL resume link only (STEP 6); private Cloudinary assets never appear as URLs. */
  resumeUrl: string;
  /** Private resume asset metadata (no publicId, no URL, no folder). */
  resumeAsset?: { originalFilename: string; bytes: number; format: string } | null;
  avatarUrl: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** The shape of a "users" document stored in MongoDB. */
/**
 * Phase 6A STEP 6: server-verified reference to a PRIVATE (authenticated)
 * Cloudinary asset. Never a public URL - access goes through short-lived
 * signed links generated server-side.
 */
export interface ResumeAsset {
  publicId: string;
  resourceType: "image" | "raw" | "video";
  /** Always "authenticated" for resumes. */
  deliveryType: "authenticated" | "upload";
  format: string;
  bytes: number;
  originalFilename: string;
  /** Server-side validation marker: folder must match the owner's own scope. */
  folder: string;
}

export interface UserDoc {
  _id?: import("mongodb").ObjectId;
  clerkId: string;
  email: string;
  fullName: string;
  role: Role | null;
  headline: string;
  skills: string[];
  experienceSummary: string;
  portfolioUrl: string;
  resumeUrl: string;
  avatarUrl: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  /** Phase 6A STEP 6: private resume asset (authenticated Cloudinary delivery). */
  resumeAsset?: ResumeAsset | null;
  /** Phase 6A STEP 7: set when the Clerk account was deleted (soft delete). */
  deletedAt?: Date | null;
}

export function toPublicUser(doc: UserDoc): PublicUser {
  return {
    clerkId: doc.clerkId,
    email: doc.email,
    fullName: doc.fullName,
    role: doc.role,
    headline: doc.headline,
    skills: doc.skills,
    experienceSummary: doc.experienceSummary,
    portfolioUrl: doc.portfolioUrl,
    // STEP 6: only EXTERNAL resume links are exposed. Any legacy Cloudinary
    // URL on the document is scrubbed from the DTO (private asset only).
    resumeUrl: doc.resumeUrl.startsWith("https://res.cloudinary.com/") ? "" : doc.resumeUrl,
    resumeAsset: doc.resumeAsset
      ? { originalFilename: doc.resumeAsset.originalFilename, bytes: doc.resumeAsset.bytes, format: doc.resumeAsset.format }
      : null,
    avatarUrl: doc.avatarUrl,
    isActive: doc.isActive,
    createdAt: (doc.createdAt instanceof Date ? doc.createdAt : new Date(doc.createdAt)).toISOString(),
    updatedAt: (doc.updatedAt instanceof Date ? doc.updatedAt : new Date(doc.updatedAt)).toISOString(),
  };
}

// Jobs & companies (Phase 2) - implemented in ./jobs.ts, re-exported here so
// consumers keep importing everything from "@hirepulse/shared".
export * from "./jobs";

// Safe URL schemas + Cloudinary trust helpers (Phase 3).
export * from "./url";

// Applications (Phase 3).
export * from "./applications";

// Employer portal (Phase 4).
export * from "./employer";

// Admin panel (Phase 5).
export * from "./admin";

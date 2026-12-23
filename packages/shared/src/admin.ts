/**
 * Admin panel schemas (Phase 5): moderation, companies, users, audit log,
 * analytics. Types mirror the API responses; inputs are validated server-side.
 */
import { z } from "zod";
import { RoleSchema } from "./enums";
import { JobStatusSchema, ModerationStatusSchema } from "./jobs";
import { JobTypeSchema, WorkModeSchema } from "./enums";

// ---------------------------------------------------------------------------
// Pagination primitive
// ---------------------------------------------------------------------------

export const AdminPageQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AdminPageQuery = z.infer<typeof AdminPageQuerySchema>;

// ---------------------------------------------------------------------------
// Job moderation
// ---------------------------------------------------------------------------

export const AdminJobListQuerySchema = AdminPageQuerySchema.extend({
  moderationStatus: ModerationStatusSchema.optional(),
  status: JobStatusSchema.optional(),
  /** Company name search (escaped server-side). */
  company: z.string().trim().max(100).optional(),
  jobType: JobTypeSchema.optional(),
  category: z.string().trim().max(60).optional(),
  isFeatured: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
});
export type AdminJobListQuery = z.infer<typeof AdminJobListQuerySchema>;

export interface AdminCompanyMini {
  id: string;
  name: string;
  slug: string;
  isVerified: boolean;
  isSuspended: boolean;
}

export interface AdminUserMini {
  id: string;
  clerkId: string;
  fullName: string;
  email: string;
  isActive: boolean;
}

export interface AdminJobListItem {
  id: string;
  title: string;
  slug: string;
  category: string;
  techStack: string[];
  jobType: z.infer<typeof JobTypeSchema>;
  workMode: z.infer<typeof WorkModeSchema>;
  status: z.infer<typeof JobStatusSchema>;
  moderationStatus: z.infer<typeof ModerationStatusSchema>;
  isFeatured: boolean;
  flagReason: string | null;
  moderatedBy: string | null;
  moderatedAt: string | null;
  companySuspended: boolean;
  applicantCount: number;
  createdAt: string;
  company: AdminCompanyMini;
  poster: AdminUserMini | null;
}

export interface AdminJobListResponse {
  items: AdminJobListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AdminJobDetail extends AdminJobListItem {
  description: string;
  requirements: string;
  location: string;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  salaryPeriod: string | null;
  audit: AuditLogEntry[];
}

export const ModerationActionSchema = z.enum(["approve", "flag", "unflag"]);
export type ModerationAction = z.infer<typeof ModerationActionSchema>;

export const ModerationActionInputSchema = z
  .strictObject({
    action: ModerationActionSchema,
    reason: z.string().trim().min(5).max(500).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.action === "flag" && (!input.reason || input.reason.length < 5)) {
      ctx.addIssue({ code: "custom", message: "A reason (5-500 characters) is required when flagging", path: ["reason"] });
    }
  });
export type ModerationActionInput = z.infer<typeof ModerationActionInputSchema>;

export const BulkApproveInputSchema = z.strictObject({
  ids: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/)).min(1).max(50),
});
export type BulkApproveInput = z.infer<typeof BulkApproveInputSchema>;

export interface BulkApproveResult {
  id: string;
  ok: boolean;
  status: number;
  detail: string;
}

export const FeatureInputSchema = z.strictObject({ isFeatured: z.boolean() });
export type FeatureInput = z.infer<typeof FeatureInputSchema>;

// ---------------------------------------------------------------------------
// Companies
// ---------------------------------------------------------------------------

export const AdminCompanyListQuerySchema = AdminPageQuerySchema.extend({
  verified: z.enum(["true", "false"]).optional(),
  suspended: z.enum(["true", "false"]).optional(),
  search: z.string().trim().max(100).optional(),
});
export type AdminCompanyListQuery = z.infer<typeof AdminCompanyListQuerySchema>;

export interface AdminCompanyItem {
  id: string;
  name: string;
  slug: string;
  website: string;
  location: string;
  isVerified: boolean;
  isSuspended: boolean;
  suspendReason: string | null;
  suspendedAt: string | null;
  verifiedAt: string | null;
  jobCount: number;
  applicantCount: number;
  owner: AdminUserMini | null;
  createdAt: string;
}

export interface AdminCompanyListResponse {
  items: AdminCompanyItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const CompanyVerifyInputSchema = z.strictObject({ verified: z.boolean() });
export type CompanyVerifyInput = z.infer<typeof CompanyVerifyInputSchema>;

export const CompanySuspendInputSchema = z
  .strictObject({
    suspended: z.boolean(),
    reason: z.string().trim().max(500).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.suspended && (!input.reason || input.reason.length < 5)) {
      ctx.addIssue({ code: "custom", message: "A reason (5-500 characters) is required when suspending", path: ["reason"] });
    }
  });
export type CompanySuspendInput = z.infer<typeof CompanySuspendInputSchema>;

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export const AdminUserListQuerySchema = AdminPageQuerySchema.extend({
  /** Name or email search (escaped server-side). */
  q: z.string().trim().max(100).optional(),
  role: RoleSchema.optional(),
  isActive: z.enum(["true", "false"]).optional(),
});
export type AdminUserListQuery = z.infer<typeof AdminUserListQuerySchema>;

export interface AdminUserItem {
  id: string;
  clerkId: string;
  email: string;
  fullName: string;
  role: string | null;
  isActive: boolean;
  createdAt: string;
  avatarUrl: string;
  /** candidates: applications count; employers: job count; else 0. */
  activityCount: number;
}

export interface AdminUserListResponse {
  items: AdminUserItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const AdminUserUpdateInputSchema = z.strictObject({
  role: RoleSchema.optional(),
  isActive: z.boolean().optional(),
});
export type AdminUserUpdateInput = z.infer<typeof AdminUserUpdateInputSchema>;

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export const AUDIT_TARGET_TYPES = ["job", "company", "user"] as const;
export const AuditTargetTypeSchema = z.enum(AUDIT_TARGET_TYPES);

/** Stored audit entry (admin_audit_logs). Never editable via the API. */
export interface AuditLogDoc {
  _id?: import("mongodb").ObjectId;
  adminId: string;
  adminName: string;
  action: string;
  targetType: z.infer<typeof AuditTargetTypeSchema>;
  targetId: string;
  summary: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  createdAt: Date;
}

/** action constants, e.g. "job.approve", "company.suspend", "user.update". */
export interface AuditLogEntry {
  id: string;
  adminId: string;
  adminName: string;
  action: string;
  targetType: z.infer<typeof AuditTargetTypeSchema>;
  targetId: string;
  summary: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  createdAt: string;
}

export interface AuditLogListResponse {
  items: AuditLogEntry[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const AuditLogQuerySchema = AdminPageQuerySchema.extend({
  targetType: AuditTargetTypeSchema.optional(),
  targetId: z.string().trim().max(64).optional(),
  action: z.string().trim().max(80).optional(),
  adminId: z.string().trim().max(64).optional(),
  /** ISO date (inclusive lower bound). */
  from: z.string().datetime({ offset: true }).optional(),
  /** ISO date (inclusive upper bound). */
  to: z.string().datetime({ offset: true }).optional(),
});
export type AuditLogQuery = z.infer<typeof AuditLogQuerySchema>;

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export const ANALYTICS_RANGES = ["7d", "30d", "90d"] as const;
export const AdminAnalyticsQuerySchema = z.strictObject({
  range: z.enum(ANALYTICS_RANGES).default("30d"),
});
export type AdminAnalyticsQuery = z.infer<typeof AdminAnalyticsQuerySchema>;

export interface AnalyticsTotals {
  liveJobs: number;
  jobsByModerationStatus: Record<string, number>;
  totalApplications: number;
  applicationsInRange: number;
  newUsersInRange: number;
  newUsersByRole: Record<string, number>;
  newJobsInRange: number;
}

export interface AnalyticsCategory {
  category: string;
  applications: number;
  liveJobs: number;
}

export interface AnalyticsRates {
  applicationsPerLiveJob: number;
  shortlistRate: number;
  interviewRate: number;
  hireRate: number;
  rejectionRate: number;
}

export interface AnalyticsTimePoint {
  date: string; // YYYY-MM-DD (UTC)
  applications: number;
  newJobs: number;
  newUsers: number;
}

export interface AdminAnalytics {
  range: z.infer<typeof AdminAnalyticsQuerySchema>["range"];
  totals: AnalyticsTotals;
  topCategories: AnalyticsCategory[];
  rates: AnalyticsRates;
  series: AnalyticsTimePoint[];
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export interface AdminOverview {
  pendingJobs: number;
  flaggedJobs: number;
  unverifiedCompanies: number;
  suspendedCompanies: number;
  activeUsers: number;
  liveJobs: number;
  totalApplications: number;
}

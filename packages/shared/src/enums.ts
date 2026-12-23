/**
 * Core enums. Kept in their own module (no imports) so other schema modules
 * can build on them without circular-init hazards.
 */
import { z } from "zod";

export const ROLES = ["candidate", "employer", "admin"] as const;
export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

export const JOB_TYPES = ["full_time", "internship", "contract"] as const;
export const JobTypeSchema = z.enum(JOB_TYPES);
export type JobType = z.infer<typeof JobTypeSchema>;

export const WORK_MODES = ["remote", "hybrid", "onsite"] as const;
export const WorkModeSchema = z.enum(WORK_MODES);
export type WorkMode = z.infer<typeof WorkModeSchema>;

export const APPLICATION_STAGES = [
  "submitted",
  "shortlisted",
  "interview",
  "rejected",
  "hired",
] as const;
export const ApplicationStageSchema = z.enum(APPLICATION_STAGES);
export type ApplicationStage = z.infer<typeof ApplicationStageSchema>;

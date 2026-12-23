/** UI label maps for job enums (single source for employer + public pages). */
import type { JobType, WorkMode } from "@hirepulse/shared";

export const jobTypeLabel: Record<JobType, string> = {
  full_time: "Full-time",
  contract: "Contract",
  internship: "Internship",
};

export const workModeLabel: Record<WorkMode, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

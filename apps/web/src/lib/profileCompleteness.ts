/**
 * Simple profile completeness percentage (Phase 3).
 * Six fields count equally; resume and skills weigh like the others.
 */
import type { PublicUser } from "@hirepulse/shared";

export interface ProfileField {
  key: string;
  label: string;
  filled: boolean;
}

export function profileFields(user: PublicUser): ProfileField[] {
  return [
    { key: "fullName", label: "Full name", filled: Boolean(user.fullName?.trim()) },
    { key: "headline", label: "Headline", filled: Boolean(user.headline?.trim()) },
    { key: "skills", label: "Skills", filled: (user.skills?.length ?? 0) > 0 },
    { key: "experienceSummary", label: "Experience summary", filled: Boolean(user.experienceSummary?.trim()) },
    { key: "portfolioUrl", label: "Portfolio", filled: Boolean(user.portfolioUrl?.trim()) },
    { key: "resumeUrl", label: "Resume", filled: Boolean(user.resumeUrl?.trim()) },
  ];
}

/** 0-100 rounded percentage of filled profile fields. */
export function profileCompleteness(user: PublicUser): number {
  const fields = profileFields(user);
  if (fields.length === 0) return 0;
  const filled = fields.filter((f) => f.filled).length;
  return Math.round((filled / fields.length) * 100);
}

/**
 * JobCard: company logo (initials fallback), verified badge, salary, tags,
 * tech chips, relative posted time, featured accent. The whole card links to
 * the detail page.
 */
import { Link } from "react-router";
import { BadgeCheck, MapPin, Sparkles } from "lucide-react";
import type { JobType, PublicJob, WorkMode } from "@hirepulse/shared";
import { formatSalary, timeAgo } from "../../lib/format";
import { Badge } from "../ui";

export function CompanyLogo({
  name,
  logoUrl,
  size = "md",
}: {
  name: string;
  logoUrl: string;
  size?: "md" | "lg";
}) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  const sizeClass = size === "lg" ? "size-14 text-xl" : "size-10 text-sm";
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={`${name} logo`}
        className={`${sizeClass} shrink-0 rounded-[var(--radius-input)] border border-border object-cover`}
      />
    );
  }
  return (
    <div
      aria-hidden
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-[var(--radius-input)] border border-border bg-primary/10 font-bold text-primary`}
    >
      {initials || "??"}
    </div>
  );
}

const jobTypeLabel: Record<JobType, string> = {
  full_time: "Full-time",
  internship: "Internship",
  contract: "Contract",
};

const workModeLabel: Record<WorkMode, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

export function JobCard({ job }: { job: PublicJob }) {
  return (
    <Link
      to={`/jobs/${job.slug}`}
      className={`block rounded-[var(--radius-card)] border bg-surface p-4 transition-colors hover:border-primary/40 sm:p-5 ${
        job.isFeatured ? "border-primary/50 shadow-[var(--shadow-card)]" : "border-border hover:bg-surface"
      }`}
    >
      <div className="flex items-start gap-3">
        <CompanyLogo name={job.company.name} logoUrl={job.company.logoUrl} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">
              {job.title}
              {job.isFeatured && (
                <Badge tone="primary" className="ml-2 align-middle">
                  <Sparkles className="mr-1 size-3" aria-hidden /> Featured
                </Badge>
              )}
            </h2>
          </div>
          <p className="mt-0.5 flex items-center gap-1 text-sm text-muted">
            {job.company.name}
            {job.company.isVerified && <BadgeCheck className="size-4 text-accent" aria-label="Verified company" />}
            <span aria-hidden>·</span>
            <MapPin className="size-3.5" aria-hidden />
            {job.location || workModeLabel[job.workMode]}
          </p>
          <p className="mt-2 text-sm font-medium text-foreground">{formatSalary(job.salary)}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge tone="neutral">{jobTypeLabel[job.jobType]}</Badge>
            <Badge tone={`mode-${job.workMode}` as "mode-remote" | "mode-hybrid" | "mode-onsite"}>
              {workModeLabel[job.workMode]}
            </Badge>
            {job.techStack.slice(0, 4).map((tech) => (
              <span
                key={tech}
                className="rounded-full border border-border bg-background px-2 py-0.5 text-xs text-muted"
              >
                {tech}
              </span>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">
            Posted {timeAgo(job.createdAt)}
            {job.category ? ` · ${job.category}` : ""}
          </p>
        </div>
      </div>
    </Link>
  );
}

/**
 * /jobs/:idOrSlug - job detail. Two columns on desktop (content + sticky
 * apply card), sticky bottom apply bar on mobile. Description and
 * requirements are rendered as plain text with preserved line breaks and
 * simple list formatting - never dangerouslySetInnerHTML.
 */
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { useAuth } from "@clerk/clerk-react";
import { BadgeCheck, CalendarDays, Briefcase, MapPin, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { JobType, PublicJob, WorkMode } from "@hirepulse/shared";
import { useJob } from "../hooks/useJobs";
import { useMe } from "../hooks/useMe";
import { useMyApplication } from "../hooks/useApplications";
import { useOwnsJob } from "../hooks/useEmployer";
import { ApplyDrawer, AppliedBadge } from "../components/jobs/ApplyDrawer";
import { usePageTitle } from "../hooks/usePageTitle";
import { SiteFooter } from "../components/layout/SiteFooter";
import { formatSalary, timeAgo } from "../lib/format";
import { CompanyLogo } from "../components/jobs/JobCard";
import { ThemeToggle } from "../components/layout/AppShell";
import { Badge, Button, Card, Container, EmptyState, ErrorState, Skeleton } from "../components/ui";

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

/** Plain-text renderer: paragraphs, "- item" lists, preserved line breaks. */
function TextBlocks({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className="flex flex-col gap-3">
      {blocks.map((block, bi) => {
        const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
        if (lines.length > 0 && lines.every((l) => l.startsWith("-"))) {
          return (
            <ul key={bi} className="list-disc space-y-1 pl-5 text-sm text-foreground/90">
              {lines.map((line, li) => (
                <li key={li}>{line.slice(1).trim()}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={bi} className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
            {block}
          </p>
        );
      })}
    </div>
  );
}

function ApplySection({
  jobId,
  status,
  job,
  profileHasResume,
  compact,
}: {
  jobId: string;
  status: string;
  job: PublicJob;
  profileHasResume: boolean;
  compact?: boolean;
}) {
  const { isSignedIn, isLoaded } = useAuth();
  const me = useMe();
  const navigate = useNavigate();
  const location = useLocation();
  // Load the applied state only for signed-in users (visitor: skip the call).
  const myApplication = useMyApplication(jobId, Boolean(isLoaded && isSignedIn));
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Employers who own this job get a management link.
  const ownsJob = useOwnsJob(jobId, Boolean(isLoaded && isSignedIn && me.data?.user.role === "employer"));

  if (!isLoaded) return <Button disabled loading>…</Button>;

  const closed = status !== "open";
  const role = me.data?.user.role;
  const disabledForRole = Boolean(isSignedIn && (role === "employer" || role === "admin"));
  const applied = Boolean(isSignedIn) && myApplication.data?.applied === true;

  function apply() {
    if (!isSignedIn) {
      navigate("/login", { state: { from: location.pathname } });
      return;
    }
    if (!role) {
      navigate("/onboarding");
      return;
    }
    if (role === "candidate" && !applied) {
      setDrawerOpen(true);
    }
  }

  const explanation = closed
    ? "This job is no longer open for applications."
    : disabledForRole
      ? `You are signed in as ${role}. Only candidates can apply to jobs.`
      : !isSignedIn
        ? "You will be asked to sign in first."
        : null;

  return (
    <div>
      {applied ? (
        <div className={`flex items-center gap-2 rounded-[var(--radius-card)] border border-accent/40 bg-accent/5 px-3 py-2.5 ${compact ? "" : "justify-between"}`}>
          <span className="inline-flex items-center gap-2 text-sm font-medium text-foreground">
            Applied <AppliedBadge stage={myApplication.data!.stage!} />
          </span>
          {!compact && (
            <Link to={`/candidate/applications/${myApplication.data!.applicationId}`} className="text-sm font-medium text-primary hover:underline">
              View status
            </Link>
          )}
        </div>
      ) : (
        <Button
          size={compact ? "md" : "lg"}
          className={compact ? "w-full" : ""}
          loading={Boolean(isSignedIn) && (me.isLoading || myApplication.isLoading)}
          disabled={closed || disabledForRole}
          onClick={apply}
        >
          {closed ? "Not accepting applications" : "Apply now"}
        </Button>
      )}
      {!applied && explanation && <p className="mt-2 text-xs text-muted">{explanation}</p>}
      {ownsJob.data && (
        <Link to={`/employer/jobs/${ownsJob.data.job.id}/edit`} className="mt-2 inline-block text-xs font-medium text-primary hover:underline">
          Manage this job
        </Link>
      )}

      {!closed && !disabledForRole && role === "candidate" && (
        <ApplyDrawer
          job={job}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          profileHasResume={profileHasResume}
          onApplied={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}

function ApplyCard({ job, status, profileHasResume }: { job: PublicJob; status: string; profileHasResume: boolean }) {
  return (
    <Card className="p-5">
      <p className="text-lg font-semibold text-foreground">{formatSalary(job.salary)}</p>
      <dl className="mt-3 space-y-1.5 text-sm text-muted">
        <div className="flex justify-between gap-4">
          <dt>Type</dt>
          <dd className="font-medium text-foreground">{jobTypeLabel[job.jobType]}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Work mode</dt>
          <dd className="font-medium text-foreground">{workModeLabel[job.workMode]}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Location</dt>
          <dd className="font-medium text-foreground">{job.location || "—"}</dd>
        </div>
      </dl>
      <div className="mt-4">
        <ApplySection jobId={job.id} status={status} job={job} profileHasResume={profileHasResume} />
      </div>
    </Card>
  );
}

export default function JobDetailPage() {
  const params = useParams<{ idOrSlug: string }>();
  const jobQuery = useJob(params.idOrSlug);
  const job = jobQuery.data?.job;
  const me = useMe();
  const meData = me.data;

  usePageTitle(
    job ? `${job.title} at ${job.company.name}` : "Job",
    job ? `${job.title} at ${job.company.name} - ${jobTypeLabel[job.jobType]}, ${workModeLabel[job.workMode]}. Apply on HirePulse.` : undefined,
  );

  // JobPosting JSON-LD (Phase 6B STEP 6): generated client-side ONLY from the
  // loaded public job - accurate fields, nothing invented. NOTE: a
  // client-rendered SPA has limits for social previews and search indexing;
  // prerendering/SSR would be the future improvement (out of scope for 6B).
  useEffect(() => {
    if (!job) return;
    const ld = {
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: job.title,
      description: job.description,
      datePosted: job.createdAt,
      validThrough: job.status === "open" ? undefined : new Date().toISOString(),
      employmentType: jobTypeLabel[job.jobType],
      hiringOrganization: { "@type": "Organization", name: job.company.name, logo: job.company.logoUrl || undefined },
      jobLocationType: workModeLabel[job.workMode] === "Remote" ? "TELECOMMUTE" : undefined,
      jobLocation: job.location ? { "@type": "Place", address: job.location } : undefined,
      directApply: true,
    };
    const el = document.createElement("script");
    el.type = "application/ld+json";
    el.id = "hp-jobposting-ld";
    el.text = JSON.stringify(ld);
    document.head.appendChild(el);
    return () => {
      document.getElementById("hp-jobposting-ld")?.remove();
    };
  }, [job]);

  if (jobQuery.isLoading) {
    return (
      <main className="min-h-dvh bg-background py-10">
        <Container className="max-w-5xl">
          <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
            <div className="space-y-4">
              <Skeleton className="h-8 w-3/4" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-48 w-full" />
            </div>
            <Skeleton className="h-64 w-full" />
          </div>
        </Container>
      </main>
    );
  }

  if (jobQuery.isError || !job) {
    const status = (jobQuery.error as { status?: number }).status;
    return (
      <main className="min-h-dvh bg-background py-16">
        <Container className="max-w-xl">
          {status === 404 ? (
            <EmptyState
              icon={<Briefcase className="size-6" />}
              title="Job not found"
              description="This posting does not exist or is no longer published."
              action={
                <Link to="/jobs">
                  <Button variant="secondary">Browse jobs</Button>
                </Link>
              }
            />
          ) : (
            <ErrorState
              message={(jobQuery.error as Error).message ?? "Could not load this job."}
              onRetry={() => void jobQuery.refetch()}
            />
          )}
        </Container>
      </main>
    );
  }

  const closed = job.status !== "open";

  return (
    <div className="min-h-dvh bg-background pb-20 lg:pb-0">
      <header className="border-b border-border">
        <Container className="max-w-5xl">
          <div className="flex items-center justify-between">
          <nav className="flex h-14 items-center gap-2 text-sm text-muted" aria-label="Breadcrumb">
            <Link to="/jobs" className="hover:text-foreground">
              Jobs
            </Link>
            <span aria-hidden>/</span>
            <span className="truncate text-foreground">{job.title}</span>
          </nav>
          <ThemeToggle />
          </div>
        </Container>
      </header>

      <main className="py-6">
        <Container className="max-w-5xl">
          <div className="grid gap-6 lg:grid-cols-[1fr_20rem] lg:items-start">
            <article className="min-w-0">
              {closed && (
                <div
                  role="status"
                  className="mb-4 rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground"
                >
                  {job.status === "paused"
                    ? "This role is paused - it is no longer accepting applications right now."
                    : "This role has been closed - it is no longer accepting applications."}
                </div>
              )}

              <div className="flex items-start gap-4">
                <CompanyLogo name={job.company.name} logoUrl={job.company.logoUrl} size="lg" />
                <div className="min-w-0">
                  <h1 className="text-2xl font-bold tracking-tight text-foreground">
                    {job.title}
                    {job.isFeatured && (
                      <Badge tone="primary" className="ml-2 align-middle">
                        <Sparkles className="mr-1 size-3" aria-hidden /> Featured
                      </Badge>
                    )}
                  </h1>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                    <Link to={`/companies/${job.company.slug}`} className="font-medium text-foreground hover:underline">
                      {job.company.name}
                    </Link>
                    {job.company.isVerified && <BadgeCheck className="size-4 text-accent" aria-label="Verified company" />}
                    <span aria-hidden>·</span>
                    <MapPin className="size-3.5" aria-hidden />
                    {job.location || workModeLabel[job.workMode]}
                    <span aria-hidden>·</span>
                    <CalendarDays className="size-3.5" aria-hidden />
                    Posted {timeAgo(job.createdAt)}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge tone="neutral">{jobTypeLabel[job.jobType]}</Badge>
                    <Badge tone={`mode-${job.workMode}` as "mode-remote" | "mode-hybrid" | "mode-onsite"}>
                      {workModeLabel[job.workMode]}
                    </Badge>
                    <Badge tone="neutral">{job.category}</Badge>
                    {job.techStack.map((tech) => (
                      <span key={tech} className="rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-muted">
                        {tech}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <section className="mt-6" aria-label="Job description">
                <h2 className="text-lg font-semibold text-foreground">About the role</h2>
                <div className="mt-2">
                  <TextBlocks text={job.description} />
                </div>
              </section>

              {job.requirements && (
                <section className="mt-6" aria-label="Job requirements">
                  <h2 className="text-lg font-semibold text-foreground">Requirements</h2>
                  <div className="mt-2">
                    <TextBlocks text={job.requirements} />
                  </div>
                </section>
              )}
            </article>

            <aside className="hidden lg:block" aria-label="Apply">
              <div className="sticky top-6 flex flex-col gap-4">
                <ApplyCard job={job} status={job.status} profileHasResume={Boolean(meData?.user.resumeUrl || meData?.user.resumeAsset)} />
                <Card className="p-4">
                  <div className="flex items-center gap-3">
                    <CompanyLogo name={job.company.name} logoUrl={job.company.logoUrl} />
                    <div className="min-w-0">
                      <p className="flex items-center gap-1 text-sm font-semibold text-foreground">
                        {job.company.name}
                        {job.company.isVerified && <BadgeCheck className="size-4 text-accent" aria-label="Verified company" />}
                      </p>
                      <Link to={`/companies/${job.company.slug}`} className="text-xs text-primary hover:underline">
                        View company page
                      </Link>
                    </div>
                  </div>
                </Card>
              </div>
            </aside>
          </div>
        </Container>
      </main>
      <SiteFooter />

      {/* Mobile sticky apply bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 p-3 backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">{formatSalary(job.salary)}</p>
            <p className="truncate text-xs text-muted">{jobTypeLabel[job.jobType]} · {workModeLabel[job.workMode]}</p>
          </div>
          <div className="w-44 shrink-0">
            <ApplySection jobId={job.id} status={job.status} job={job} profileHasResume={Boolean(meData?.user.resumeUrl || meData?.user.resumeAsset)} compact />
          </div>
        </div>
      </div>
    </div>
  );
}

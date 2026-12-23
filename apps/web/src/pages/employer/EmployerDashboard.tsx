/**
 * /employer - employer dashboard: metric cards, top jobs by applicants,
 * recent applicants. Gate: employers without a company are sent to
 * /employer/company (EmployerGate wraps all employer pages).
 */
import { Link } from "react-router";
import { Briefcase, ClipboardList, Hourglass, TrendingUp, UserRoundCheck, Users } from "lucide-react";
import { APPLICATION_STAGE_ORDER, applicationStageLabel, type ApplicationStage } from "@hirepulse/shared";
import { useEmployerMetrics } from "../../hooks/useEmployer";
import { useCompanySuspended } from "../../components/employer/SuspensionBanner";
import { usePageTitle } from "../../hooks/usePageTitle";
import { timeAgo } from "../../lib/format";
import { CompanyLogo } from "../../components/jobs/JobCard";
import { AppliedBadge } from "../../components/jobs/ApplyDrawer";
import { Button, Card, Container, ErrorState, Skeleton } from "../../components/ui";

function StatCard({ icon, label, value, loading }: { icon: React.ReactNode; label: string; value: number | "…"; loading: boolean }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-3">
        <div className="inline-flex size-9 items-center justify-center rounded-[var(--radius-input)] bg-primary/10 text-primary">{icon}</div>
        <div>
          <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
          <p className="text-2xl font-bold text-foreground">{loading ? "…" : value}</p>
        </div>
      </div>
    </Card>
  );
}

export default function EmployerDashboard() {
  usePageTitle("Employer dashboard");
  const metrics = useEmployerMetrics();
  const { suspended } = useCompanySuspended();

  return (
    <div className="py-6">
      <Container>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Employer dashboard</h1>
            <p className="mt-1 text-sm text-muted">Your hiring pipeline at a glance.</p>
          </div>
          <Link to="/employer/jobs/new">
            <Button disabled={suspended}>Post a job</Button>
          </Link>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard icon={<Briefcase className="size-4" />} label="Active jobs" value={metrics.data?.activeJobs ?? "…"} loading={metrics.isLoading} />
          <StatCard icon={<Hourglass className="size-4" />} label="Pending review" value={metrics.data?.pendingJobs ?? "…"} loading={metrics.isLoading} />
          <StatCard icon={<Users className="size-4" />} label="Total applicants" value={metrics.data?.totalApplicants ?? "…"} loading={metrics.isLoading} />
          <StatCard icon={<UserRoundCheck className="size-4" />} label="Shortlisted" value={metrics.data?.stageCounts?.shortlisted ?? 0} loading={metrics.isLoading} />
          <StatCard icon={<TrendingUp className="size-4" />} label="Interviews" value={metrics.data?.stageCounts?.interview ?? 0} loading={metrics.isLoading} />
          <StatCard icon={<ClipboardList className="size-4" />} label="Hired" value={metrics.data?.hiredCount ?? 0} loading={metrics.isLoading} />
        </div>

        {metrics.isError && (
          <div className="mt-6">
            <ErrorState message={(metrics.error as Error).message} onRetry={() => void metrics.refetch()} />
          </div>
        )}

        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <section aria-label="Top jobs by applicants">
            <h2 className="text-lg font-semibold text-foreground">Top jobs by applicants</h2>
            {metrics.isLoading ? (
              <div className="mt-3 space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            ) : !metrics.data || metrics.data.topJobs.length === 0 ? (
              <div className="mt-3 rounded-[var(--radius-card)] border border-dashed border-border bg-surface px-6 py-8 text-center">
                <p className="text-sm text-muted">No applicants yet - post your first job.</p>
                <Link to="/employer/jobs/new" className="mt-2 inline-block">
                  <Button size="sm">Post your first job</Button>
                </Link>
              </div>
            ) : (
              <div className="mt-3 flex flex-col divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
                {metrics.data.topJobs.map((job) => (
                  <Link key={job.jobId} to={`/employer/jobs/${job.jobId}/applicants`} className="flex items-center justify-between gap-3 p-3.5 hover:bg-background">
                    <span className="min-w-0 truncate text-sm font-medium text-foreground">{job.title}</span>
                    <span className="shrink-0 text-sm text-muted">
                      {job.applicantCount} applicant{job.applicantCount === 1 ? "" : "s"}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section aria-label="Recent applicants">
            <h2 className="text-lg font-semibold text-foreground">Recent applicants</h2>
            {metrics.isLoading ? (
              <div className="mt-3 space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            ) : !metrics.data || metrics.data.recentApplicants.length === 0 ? (
              <div className="mt-3 rounded-[var(--radius-card)] border border-dashed border-border bg-surface px-6 py-8 text-center">
                <p className="text-sm text-muted">Nothing here yet.</p>
              </div>
            ) : (
              <div className="mt-3 flex flex-col divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
                {metrics.data.recentApplicants.map((app) => (
                  <Link key={app.id} to={`/employer/jobs/${app.jobId}/applicants`} className="flex items-center gap-3 p-3.5 hover:bg-background">
                    <CompanyLogo name={app.candidate.fullName} logoUrl={app.candidate.avatarUrl} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{app.candidate.fullName}</p>
                      <p className="text-xs text-muted">Applied {timeAgo(app.createdAt)}</p>
                    </div>
                    <AppliedBadge stage={app.stage as ApplicationStage} />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Stage overview strip */}
        {metrics.data && metrics.data.totalApplicants > 0 && (
          <div className="mt-8 flex flex-wrap gap-2" aria-label="Applicants by stage">
            {APPLICATION_STAGE_ORDER.map((stage) => (
              <span key={stage} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-sm text-muted">
                {applicationStageLabel(stage)}
                <span className="font-semibold text-foreground">{metrics.data.stageCounts[stage as ApplicationStage] ?? 0}</span>
              </span>
            ))}
          </div>
        )}
      </Container>
    </div>
  );
}

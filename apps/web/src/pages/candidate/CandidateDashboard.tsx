/**
 * /candidate - candidate dashboard: real counts, 5 most recent applications,
 * profile-completeness nudge.
 */
import { Link } from "react-router";
import { CalendarDays, ClipboardList, FileWarning, TrendingUp, UserRoundCheck } from "lucide-react";
import type { ApplicationStage } from "@hirepulse/shared";
import { useApplicationSummary } from "../../hooks/useApplications";
import { useMe } from "../../hooks/useMe";
import { usePageTitle } from "../../hooks/usePageTitle";
import { profileCompleteness } from "../../lib/profileCompleteness";
import { timeAgo } from "../../lib/format";
import { CompanyLogo } from "../../components/jobs/JobCard";
import { AppliedBadge } from "../../components/jobs/ApplyDrawer";
import { Button, Card, Container, ErrorState, Skeleton } from "../../components/ui";

function StatCard({ icon, label, value, loading }: { icon: React.ReactNode; label: string; value: number | "…"; loading: boolean }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-3">
        <div className="inline-flex size-9 items-center justify-center rounded-[var(--radius-input)] bg-primary/10 text-primary">
          {icon}
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
          <p className="text-2xl font-bold text-foreground">{loading ? "…" : value}</p>
        </div>
      </div>
    </Card>
  );
}

export default function CandidateDashboard() {
  usePageTitle("Candidate dashboard");
  const summary = useApplicationSummary();
  const me = useMe();
  const completeness = me.data ? profileCompleteness(me.data.user) : null;

  return (
    <div className="py-6">
      <Container>
        <h1 className="text-2xl font-bold text-foreground">Welcome{me.data ? `, ${me.data.user.fullName}` : ""}</h1>
        <p className="mt-1 text-sm text-muted">Track your applications and keep your profile sharp.</p>

        {completeness !== null && completeness < 80 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 px-4 py-3">
            <p className="inline-flex items-center gap-2 text-sm text-foreground">
              <FileWarning className="size-4" aria-hidden />
              Your profile is {completeness}% complete{me.data?.user.resumeUrl ? "" : " and has no resume"}.
            </p>
            <Link to="/candidate/profile">
              <Button size="sm" variant="secondary">
                Complete your profile
              </Button>
            </Link>
          </div>
        )}

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <StatCard icon={<ClipboardList className="size-4" />} label="Total applied" value={summary.data?.total ?? "…"} loading={summary.isLoading} />
          <StatCard icon={<UserRoundCheck className="size-4" />} label="Shortlisted" value={summary.data?.shortlisted ?? "…"} loading={summary.isLoading} />
          <StatCard icon={<TrendingUp className="size-4" />} label="Interviews" value={summary.data?.interviews ?? "…"} loading={summary.isLoading} />
        </div>

        <section className="mt-8" aria-label="Recent applications">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-foreground">Recent applications</h2>
            <Link to="/candidate/applications" className="text-sm font-medium text-primary hover:underline">
              View all
            </Link>
          </div>

          {summary.isLoading ? (
            <div className="mt-3 space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : summary.isError ? (
            <div className="mt-3">
              <ErrorState message={(summary.error as Error).message ?? "Could not load applications."} onRetry={() => void summary.refetch()} />
            </div>
          ) : !summary.data || summary.data.recent.length === 0 ? (
            <div className="mt-3 rounded-[var(--radius-card)] border border-dashed border-border bg-surface px-6 py-8 text-center">
              <p className="text-sm text-muted">You have not applied to any jobs yet.</p>
              <Link to="/jobs" className="mt-2 inline-block">
                <Button size="sm">Browse jobs</Button>
              </Link>
            </div>
          ) : (
            <div className="mt-3 flex flex-col divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
              {summary.data.recent.map((app) => (
                <Link
                  key={app.id}
                  to={`/candidate/applications/${app.id}`}
                  className="flex items-center gap-3 p-3.5 hover:bg-background"
                >
                  <CompanyLogo name={app.companyName} logoUrl={app.jobLogoUrl ?? ""} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{app.jobTitle}</p>
                    <p className="inline-flex items-center gap-1 text-xs text-muted">
                      {app.companyName}
                      <span aria-hidden>·</span>
                      <CalendarDays className="size-3" aria-hidden />
                      {timeAgo(app.createdAt)}
                    </p>
                  </div>
                  <AppliedBadge stage={app.stage as ApplicationStage} />
                </Link>
              ))}
            </div>
          )}
        </section>
      </Container>
    </div>
  );
}

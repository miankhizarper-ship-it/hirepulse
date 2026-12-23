/**
 * /candidate/applications - My Applications list with stage filter tabs,
 * pagination, skeletons, empty and error states.
 */
import { Link, useSearchParams } from "react-router";
import { BriefcaseBusiness, ChevronLeft, ChevronRight } from "lucide-react";
import {
  APPLICATION_STAGE_ORDER,
  applicationStageLabel,
  APPLICATION_STAGE_LABELS,
  type ApplicationStage,
} from "@hirepulse/shared";
import { useMyApplications } from "../../hooks/useApplications";
import { usePageTitle } from "../../hooks/usePageTitle";
import { timeAgo } from "../../lib/format";
import { CompanyLogo } from "../../components/jobs/JobCard";
import { AppliedBadge } from "../../components/jobs/ApplyDrawer";
import { Button, Container, EmptyState, ErrorState, Skeleton } from "../../components/ui";

export default function MyApplicationsPage() {
  usePageTitle("My applications");
  const [searchParams, setSearchParams] = useSearchParams();
  const stage = (searchParams.get("stage") as ApplicationStage | null) ?? null;
  const page = Number(searchParams.get("page") ?? "1") || 1;

  const query = useMyApplications({ stage: stage ?? undefined, page, limit: 10 });

  function setTab(next: ApplicationStage | null) {
    const params = new URLSearchParams();
    if (next) params.set("stage", next);
    setSearchParams(params, { replace: true });
  }

  return (
    <div className="py-6">
      <Container>
        <h1 className="text-2xl font-bold text-foreground">My applications</h1>

        {/* Stage filter tabs */}
        <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Filter by stage">
          <button
            role="tab"
            aria-selected={stage === null}
            onClick={() => setTab(null)}
            className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${
              stage === null ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted hover:text-foreground"
            }`}
          >
            All
          </button>
          {APPLICATION_STAGE_ORDER.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={stage === s}
              onClick={() => setTab(s)}
              className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${
                stage === s ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted hover:text-foreground"
              }`}
            >
              {applicationStageLabel(s)}
            </button>
          ))}
        </div>

        {query.isLoading ? (
          <div className="mt-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="mt-6">
            <ErrorState
              message={(query.error as Error).message ?? "Could not load your applications."}
              onRetry={() => void query.refetch()}
            />
          </div>
        ) : !query.data || query.data.items.length === 0 ? (
          <div className="mt-6">
            <EmptyState
              icon={<BriefcaseBusiness className="size-6" />}
              title={stage ? `No ${APPLICATION_STAGE_LABELS[stage].toLowerCase()} applications` : "No applications yet"}
              description={
                stage
                  ? "Nothing in this stage yet - try another filter."
                  : "When you apply to a job it will show up here with its status."
              }
              action={
                stage ? (
                  <Button variant="secondary" onClick={() => setTab(null)}>
                    Clear filter
                  </Button>
                ) : (
                  <Link to="/jobs">
                    <Button>Browse jobs</Button>
                  </Link>
                )
              }
            />
          </div>
        ) : (
          <>
            <div className="mt-6 flex flex-col divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
              {query.data.items.map((app) => (
                <Link
                  key={app.id}
                  to={`/candidate/applications/${app.id}`}
                  className="flex items-center gap-3 p-3.5 hover:bg-background"
                >
                  <CompanyLogo name={app.companyName} logoUrl={app.jobLogoUrl ?? ""} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{app.jobTitle}</p>
                    <p className="text-xs text-muted">
                      {app.companyName}
                      <span aria-hidden> · </span>
                      Applied {timeAgo(app.createdAt)}
                    </p>
                  </div>
                  <AppliedBadge stage={app.stage as ApplicationStage} />
                </Link>
              ))}
            </div>
            {query.data.totalPages > 1 && (
              <nav className="mt-6 flex items-center justify-between" aria-label="Pagination">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={query.data.page <= 1}
                  onClick={() => setSearchParams(new URLSearchParams({ ...(stage ? { stage } : {}), page: String(query.data!.page - 1) }))}
                >
                  <ChevronLeft className="size-4" aria-hidden /> Previous
                </Button>
                <span className="text-sm text-muted">
                  Page {query.data.page} of {query.data.totalPages}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={query.data.page >= query.data.totalPages}
                  onClick={() => setSearchParams(new URLSearchParams({ ...(stage ? { stage } : {}), page: String(query.data!.page + 1) }))}
                >
                  Next <ChevronRight className="size-4" aria-hidden />
                </Button>
              </nav>
            )}
          </>
        )}
      </Container>
    </div>
  );
}

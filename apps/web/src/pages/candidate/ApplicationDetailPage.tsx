/**
 * /candidate/applications/:id - application detail with cover note, links
 * (rel="noopener noreferrer", new tab) and a vertical stage timeline built
 * from application_events.
 */
import { Link, useParams } from "react-router";
import { CalendarDays, CircleDot, ExternalLink, FileText } from "lucide-react";
import { applicationStageLabel, type ApplicationStage } from "@hirepulse/shared";
import { useApplication } from "../../hooks/useApplications";
import { openPrivateResume } from "../../lib/resumeLink";
import { useApi } from "../../lib/api-context";
import { usePageTitle } from "../../hooks/usePageTitle";
import { CompanyLogo } from "../../components/jobs/JobCard";
import { AppliedBadge } from "../../components/jobs/ApplyDrawer";
import { Button, Card, Container, EmptyState, ErrorState, Skeleton } from "../../components/ui";

export default function ApplicationDetailPage() {
  const api = useApi();
  const params = useParams<{ id: string }>();
  const query = useApplication(params.id);
  const app = query.data?.application;

  usePageTitle(app ? `${app.jobTitle} - application` : "Application");

  if (query.isLoading) {
    return (
      <div className="py-6">
        <Container className="max-w-2xl">
          <Skeleton className="h-24 w-full" />
          <div className="mt-6 space-y-3">
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        </Container>
      </div>
    );
  }

  if (query.isError || !app) {
    const status = (query.error as { status?: number }).status;
    return (
      <div className="py-16">
        <Container className="max-w-xl">
          {status === 404 ? (
            <EmptyState
              icon={<CircleDot className="size-6" />}
              title="Application not found"
              description="This application does not exist or belongs to another account."
              action={
                <Link to="/candidate/applications">
                  <Button variant="secondary">My Applications</Button>
                </Link>
              }
            />
          ) : (
            <ErrorState message={(query.error as Error).message ?? "Could not load this application."} onRetry={() => void query.refetch()} />
          )}
        </Container>
      </div>
    );
  }

  return (
    <div className="py-6">
      <Container className="max-w-2xl">
        <nav className="mb-4 text-sm text-muted" aria-label="Breadcrumb">
          <Link to="/candidate/applications" className="hover:text-foreground">
            My Applications
          </Link>
          <span aria-hidden> / </span>
          <span className="text-foreground">{app.jobTitle}</span>
        </nav>

        <Card className="p-5">
          <div className="flex items-start gap-3">
            <CompanyLogo name={app.companyName} logoUrl={app.jobLogoUrl ?? ""} size="lg" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold text-foreground">{app.jobTitle}</h1>
                <AppliedBadge stage={app.stage as ApplicationStage} />
              </div>
              <p className="mt-1 text-sm text-muted">
                {app.companySlug ? (
                  <Link to={`/companies/${app.companySlug}`} className="hover:text-foreground hover:underline">
                    {app.companyName}
                  </Link>
                ) : (
                  app.companyName
                )}
                <span aria-hidden> · </span>
                <CalendarDays className="inline size-3.5" aria-hidden /> Applied{" "}
                {new Date(app.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
              </p>
              {app.jobSlug && (
                <Link to={`/jobs/${app.jobSlug}`} className="mt-1 inline-block text-sm font-medium text-primary hover:underline">
                  View job posting
                </Link>
              )}
            </div>
          </div>
        </Card>

        <Card className="mt-4 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Cover note</h2>
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-foreground/90">{app.coverNote}</p>
          <dl className="mt-4 space-y-1.5 text-sm">
            {app.portfolioUrl && (
              <div className="flex items-center gap-2">
                <dt className="text-muted">Portfolio:</dt>
                <dd>
                  <a href={app.portfolioUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                    {app.portfolioUrl} <ExternalLink className="size-3.5" aria-hidden />
                  </a>
                </dd>
              </div>
            )}
            <div className="flex items-center gap-2">
              <dt className="text-muted">Resume:</dt>
              <dd>
                {app.resumeAsset ? (
                  <Button type="button" variant="secondary" size="sm" onClick={() => void openPrivateResume(api, `/api/applications/${app.id}/resume-link`)}>
                    <FileText className="size-3.5" aria-hidden /> Open resume
                  </Button>
                ) : app.resumeUrl ? (
                  <a href={app.resumeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                    <FileText className="size-3.5" aria-hidden /> Open resume <ExternalLink className="size-3.5" aria-hidden />
                  </a>
                ) : (
                  <span className="text-muted">Not attached</span>
                )}
              </dd>
            </div>
          </dl>
        </Card>

        <section className="mt-6" aria-label="Stage timeline">
          <h2 className="text-lg font-semibold text-foreground">Stage history</h2>
          <ol className="mt-3 flex flex-col">
            {app.events.map((event, i) => (
              <li key={event.id} className="relative flex gap-3 pb-6 last:pb-0">
                {/* connector line */}
                {i < app.events.length - 1 && (
                  <span aria-hidden className="absolute left-[7px] top-4 h-[calc(100%-1rem)] w-px bg-border" />
                )}
                <span
                  className={`mt-1 inline-flex size-4 shrink-0 items-center justify-center rounded-full border ${
                    i === app.events.length - 1 ? "border-primary bg-primary" : "border-border bg-surface"
                  }`}
                >
                  {i === app.events.length - 1 && <span className="size-1.5 rounded-full bg-white" />}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {event.fromStage ? `${applicationStageLabel(event.fromStage)} → ${applicationStageLabel(event.toStage)}` : applicationStageLabel(event.toStage)}
                  </p>
                  {event.note && <p className="mt-0.5 text-sm text-muted">{event.note}</p>}
                  <p className="mt-0.5 text-xs text-muted">
                    {new Date(event.createdAt).toLocaleString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </Container>
    </div>
  );
}

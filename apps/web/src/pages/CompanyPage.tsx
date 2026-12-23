/**
 * /companies/:slug - public company profile with its open jobs.
 */
import { useState } from "react";
import { Link, useParams } from "react-router";
import { BadgeCheck, Building2, ChevronLeft, ChevronRight, ExternalLink, MapPin } from "lucide-react";
import { useCompany } from "../hooks/useJobs";
import { usePageTitle } from "../hooks/usePageTitle";
import { SiteFooter } from "../components/layout/SiteFooter";
import { CompanyLogo, JobCard } from "../components/jobs/JobCard";
import { ThemeToggle } from "../components/layout/AppShell";
import { Button, Card, Container, EmptyState, ErrorState, Skeleton } from "../components/ui";

export default function CompanyPage() {
  const params = useParams<{ slug: string }>();
  const [page, setPage] = useState(1);
  const query = useCompany(params.slug, page);
  usePageTitle(query.data ? query.data.company.name : "Company");

  if (query.isLoading) {
    return (
      <div className="min-h-dvh bg-background py-10">
        <Container className="max-w-3xl">
          <Skeleton className="h-24 w-full" />
          <div className="mt-6 space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-32 w-full" />
            ))}
          </div>
        </Container>
      </div>
    );
  }

  if (query.isError || !query.data) {
    const status = (query.error as { status?: number }).status;
    return (
      <div className="min-h-dvh bg-background py-16">
        <Container className="max-w-xl">
          {status === 404 ? (
            <EmptyState
              icon={<Building2 className="size-6" />}
              title="Company not found"
              description="This company page does not exist."
              action={
                <Link to="/jobs">
                  <Button variant="secondary">Browse jobs</Button>
                </Link>
              }
            />
          ) : (
            <ErrorState
              message={(query.error as Error).message ?? "Could not load this company."}
              onRetry={() => void query.refetch()}
            />
          )}
        </Container>
      </div>
    );
  }

  const { company, jobs } = query.data;

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b border-border">
        <Container className="max-w-3xl">
          <div className="flex h-14 items-center justify-between">
            <nav className="flex items-center text-sm text-muted" aria-label="Breadcrumb">
              <Link to="/jobs" className="hover:text-foreground">
                Jobs
              </Link>
            </nav>
            <ThemeToggle />
          </div>
        </Container>
      </header>

      <main className="py-8">
        <Container className="max-w-3xl">
          <Card className="p-6">
            <div className="flex items-start gap-4">
              <CompanyLogo name={company.name} logoUrl={company.logoUrl} size="lg" />
              <div className="min-w-0 flex-1">
                <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
                  {company.name}
                  {company.isVerified && <BadgeCheck className="size-5 text-accent" aria-label="Verified company" />}
                </h1>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                  {company.location && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3.5" aria-hidden />
                      {company.location}
                    </span>
                  )}
                  {company.website && (
                    <a
                      href={company.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      {new URL(company.website).hostname}
                      <ExternalLink className="size-3.5" aria-hidden />
                    </a>
                  )}
                </p>
              </div>
            </div>
            {company.description && (
              <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-foreground/90">
                {company.description}
              </p>
            )}
          </Card>

          <h2 className="mt-8 text-lg font-semibold text-foreground">
            Open roles ({jobs.total})
          </h2>
          {jobs.items.length === 0 ? (
            <div className="mt-3">
              <EmptyState
                icon={<Building2 className="size-6" />}
                title="No open roles right now"
                description="This company has no published openings at the moment."
              />
            </div>
          ) : (
            <>
              <div className="mt-3 flex flex-col gap-3">
                {jobs.items.map((job) => (
                  <JobCard key={job.id} job={job} />
                ))}
              </div>
              {jobs.totalPages > 1 && (
                <nav className="mt-6 flex items-center justify-between" aria-label="Pagination">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={jobs.page <= 1}
                    onClick={() => setPage(jobs.page - 1)}
                  >
                    <ChevronLeft className="size-4" aria-hidden /> Previous
                  </Button>
                  <span className="text-sm text-muted">
                    Page {jobs.page} of {jobs.totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={jobs.page >= jobs.totalPages}
                    onClick={() => setPage(jobs.page + 1)}
                  >
                    Next <ChevronRight className="size-4" aria-hidden />
                  </Button>
                </nav>
              )}
            </>
          )}
        </Container>
      </main>
      <SiteFooter />
    </div>
  );
}

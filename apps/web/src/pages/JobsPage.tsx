/**
 * /jobs - discovery page. Filter state lives in the URL query string
 * (shareable, back button works). Keyword input is debounced ~300ms.
 */
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { ChevronLeft, ChevronRight, SearchX, SlidersHorizontal, X } from "lucide-react";
import { SORT_OPTIONS, type SortOption } from "@hirepulse/shared";
import { useJobFilterOptions, useJobs } from "../hooks/useJobs";
import { usePageTitle } from "../hooks/usePageTitle";
import { SiteFooter } from "../components/layout/SiteFooter";
import {
  activeFilterCount,
  filtersFromSearchParams,
  filtersToSearchParams,
  hasActiveFilters,
  type JobFilters,
} from "../lib/jobFilters";
import { JobCard } from "../components/jobs/JobCard";
import { FiltersPanel } from "../components/jobs/FiltersPanel";
import { Button, Container, EmptyState, ErrorState, Select, Skeleton, Spinner } from "../components/ui";
import { BrandMark, ThemeToggle } from "../components/layout/AppShell";

function Pagination({
  page,
  totalPages,
  onPage,
}: {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <nav className="mt-6 flex items-center justify-between" aria-label="Pagination">
      <Button
        variant="secondary"
        size="sm"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
        aria-label="Previous page"
      >
        <ChevronLeft className="size-4" aria-hidden /> Previous
      </Button>
      <span className="text-sm text-muted">
        Page {page} of {totalPages}
      </span>
      <Button
        variant="secondary"
        size="sm"
        disabled={page >= totalPages}
        onClick={() => onPage(page + 1)}
        aria-label="Next page"
      >
        Next <ChevronRight className="size-4" aria-hidden />
      </Button>
    </nav>
  );
}

function JobsSkeletonGrid() {
  return (
    <div className="flex flex-col gap-3" role="status" aria-label="Loading jobs">
      {Array.from({ length: 6 }).map((_, i) => (
        <Skeleton key={i} className="h-36 w-full" />
      ))}
    </div>
  );
}

export default function JobsPage() {
  usePageTitle("Browse jobs");
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => filtersFromSearchParams(searchParams), [searchParams]);
  const jobsQuery = useJobs(filters);
  const filterOptions = useJobFilterOptions();

  const patchFilters = (patch: Partial<JobFilters>, replace = false) => {
    const next = { ...filters, ...patch, page: patch.page ?? 1 };
    setSearchParams(filtersToSearchParams(next), { replace });
  };

  const clearAll = () => setSearchParams({}, { replace: true });

  const activeCount = activeFilterCount(filters);
  const data = jobsQuery.data;
  const filtersActive = hasActiveFilters(filters);

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b border-border">
        <Container className="flex h-16 items-center justify-between">
          <Link to="/">
            <BrandMark />
          </Link>
          <nav aria-label="Main" className="text-sm font-medium text-muted hover:text-foreground">
            <Link to="/jobs" className="text-primary">
              Jobs
            </Link>
          </nav>
          <ThemeToggle />
        </Container>
      </header>

      <main className="py-6">
        <Container>
          <h1 className="text-2xl font-bold text-foreground">Browse jobs</h1>

          <div className="mt-4 flex gap-6">
            {/* Desktop sidebar */}
            <aside className="hidden w-64 shrink-0 lg:block" aria-label="Job filters">
              <div className="sticky top-6 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow-card)]">
                <FiltersPanel
                  filters={filters}
                  onChange={(patch) => patchFilters(patch)}
                  onClearAll={clearAll}
                  categories={filterOptions.data?.categories}
                  techStacks={filterOptions.data?.techStacks}
                />
              </div>
            </aside>

            <section className="min-w-0 flex-1" aria-label="Job results">
              {/* Toolbar */}
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {/* Mobile filters button */}
                  <Button
                    variant="secondary"
                    size="sm"
                    className="lg:hidden"
                    onClick={() => (document.getElementById("jobs-filter-drawer") as HTMLDialogElement | null)?.showModal()}
                  >
                    <SlidersHorizontal className="size-4" aria-hidden />
                    Filters
                    {activeCount > 0 && (
                      <span className="ml-1 rounded-full bg-primary px-1.5 text-xs font-semibold text-white">
                        {activeCount}
                      </span>
                    )}
                  </Button>
                  <p aria-live="polite" className="text-sm text-muted">
                    {jobsQuery.isFetching && !jobsQuery.isLoading ? (
                      <span className="inline-flex items-center gap-2">
                        <Spinner className="size-3.5" /> Updating…
                      </span>
                    ) : data ? (
                      `${data.total} job${data.total === 1 ? "" : "s"}`
                    ) : (
                      "Jobs"
                    )}
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm text-muted">
                  Sort
                  <Select
                    aria-label="Sort jobs"
                    className="w-36"
                    value={filters.sort ?? "featured"}
                    onChange={(e) => patchFilters({ sort: e.target.value as SortOption })}
                  >
                    {SORT_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s === "featured" ? "Featured first" : "Newest"}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>

              {/* Results */}
              {jobsQuery.isLoading ? (
                <JobsSkeletonGrid />
              ) : jobsQuery.isError ? (
                <ErrorState
                  message={(jobsQuery.error as Error).message ?? "Could not load jobs."}
                  onRetry={() => void jobsQuery.refetch()}
                />
              ) : !data || data.items.length === 0 ? (
                <EmptyState
                  icon={<SearchX className="size-6" />}
                  title={filtersActive ? "No jobs match your filters" : "No open jobs right now"}
                  description={
                    filtersActive
                      ? "Try removing a filter or broadening your search."
                      : "Check back soon - new roles are added regularly."
                  }
                  action={
                    filtersActive ? (
                      <Button variant="secondary" onClick={clearAll}>
                        Clear filters
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <>
                  <div className={jobsQuery.isFetching ? "opacity-60 transition-opacity" : "transition-opacity"}>
                    <div className="flex flex-col gap-3">
                      {data.items.map((job) => (
                        <JobCard key={job.id} job={job} />
                      ))}
                    </div>
                  </div>
                  <Pagination page={data.page} totalPages={data.totalPages} onPage={(p) => patchFilters({ page: p })} />
                </>
              )}
            </section>
          </div>
        </Container>
      </main>
      <SiteFooter />

      {/* Mobile filter drawer (native dialog = accessible + focus-trapped) */}
      <dialog
        id="jobs-filter-drawer"
        aria-label="Job filters"
        className="fixed inset-x-0 bottom-0 m-0 w-full max-w-none rounded-t-[var(--radius-card)] border border-border bg-surface p-5 backdrop:bg-foreground/40 md:inset-x-4 md:mx-auto md:mb-4 md:w-[26rem] md:rounded-[var(--radius-card)]"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-foreground">
            Filters
            {activeCount > 0 && <span className="ml-2 text-sm text-muted">({activeCount} active)</span>}
          </h2>
          <button
            onClick={() => (document.getElementById("jobs-filter-drawer") as HTMLDialogElement | null)?.close()}
            aria-label="Close filters"
            className="text-muted hover:text-foreground"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <FiltersPanel
          filters={filters}
          onChange={(patch) => patchFilters(patch)}
          onClearAll={clearAll}
          categories={filterOptions.data?.categories}
          techStacks={filterOptions.data?.techStacks}
        />
        <div className="mt-5">
          <Button
            className="w-full"
            onClick={() => (document.getElementById("jobs-filter-drawer") as HTMLDialogElement | null)?.close()}
          >
            Apply filters{activeCount > 0 ? ` (${activeCount})` : ""}
          </Button>
        </div>
      </dialog>
    </div>
  );
}

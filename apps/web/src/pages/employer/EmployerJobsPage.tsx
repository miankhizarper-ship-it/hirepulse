/**
 * /employer/jobs - employer job posts: table on desktop, cards on mobile.
 * Status quick-toggle with confirm dialog for Close, moderation badges,
 * search, status filter, pagination.
 */
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ChevronLeft, ChevronRight, Flag, Hourglass, MoreVertical, Search } from "lucide-react";
import { JOB_STATUSES, type JobStatus } from "@hirepulse/shared";
import { jobTypeLabel, workModeLabel } from "../../lib/labels";
import { useEmployerJobs, useUpdateJobStatus } from "../../hooks/useEmployer";
import { useCompanySuspended } from "../../components/employer/SuspensionBanner";
import { usePageTitle } from "../../hooks/usePageTitle";
import { formatSalary } from "../../lib/format";
import { Badge, Button, Card, Container, EmptyState, Input, Skeleton, useToast } from "../../components/ui";

const STATUS_LABEL: Record<JobStatus, string> = { open: "Open", paused: "Paused", closed: "Closed" };
const STATUS_TONE: Record<JobStatus, "accent" | "warning" | "neutral"> = { open: "accent", paused: "warning", closed: "neutral" };

function ModerationBadge({ status, reason }: { status: string; reason: string | null }) {
  if (status === "approved") {
    return <Badge tone="accent">Approved</Badge>;
  }
  if (status === "pending") {
    return (
      <Badge tone="warning" className="inline-flex items-center gap-1">
        <Hourglass className="size-3" aria-hidden /> Pending review
      </Badge>
    );
  }
  return (
    <span title={reason ?? "Flagged by moderation"}>
      <Badge tone="danger" className="inline-flex items-center gap-1">
        <Flag className="size-3" aria-hidden /> Flagged
      </Badge>
    </span>
  );
}

function StatusMenu({ jobId, status }: { jobId: string; status: JobStatus }) {
  const [open, setOpen] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const { toast } = useToast();
  const update = useUpdateJobStatus(jobId);

  const options: JobStatus[] = status === "closed" ? [] : status === "open" ? ["paused", "closed"] : ["open", "closed"];

  async function change(next: JobStatus) {
    if (next === "closed" && !confirmClose) {
      setConfirmClose(true);
      return;
    }
    setOpen(false);
    setConfirmClose(false);
    try {
      await update.mutateAsync(next);
      toast({ title: `Job ${STATUS_LABEL[next].toLowerCase()}`, tone: "success" });
    } catch (err) {
      toast({ title: "Could not change status", description: (err as Error).message, tone: "error" });
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Status options for this job (currently ${STATUS_LABEL[status]})`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex size-8 items-center justify-center rounded-[var(--radius-input)] border border-border text-muted hover:text-foreground"
      >
        <MoreVertical className="size-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Change job status" className="absolute right-0 z-10 mt-1 w-44 rounded-[var(--radius-card)] border border-border bg-surface p-1 shadow-lg">
          {options.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-muted">Closed is final in this MVP.</p>
          ) : (
            options.map((opt) => (
              <button
                key={opt}
                role="menuitem"
                onClick={() => void change(opt)}
                className="block w-full rounded-[var(--radius-input)] px-2 py-1.5 text-left text-sm text-foreground hover:bg-background"
              >
                Mark as {STATUS_LABEL[opt]}
                {opt === "closed" && <span className="ml-1 text-xs text-muted">(final)</span>}
              </button>
            ))
          )}
        </div>
      )}
      {confirmClose && (
        <div role="dialog" aria-label="Confirm closing job" className="absolute right-0 z-10 mt-1 w-56 rounded-[var(--radius-card)] border border-border bg-surface p-3 shadow-lg">
          <p className="text-sm text-foreground">Close this job? Closed jobs cannot be reopened in this MVP.</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="danger" onClick={() => void change("closed")}>
              Close job
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setConfirmClose(false);
                setOpen(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function EmployerJobsPage() {
  usePageTitle("Your job posts");
  const [searchParams, setSearchParams] = useSearchParams();
  const status = (searchParams.get("status") as JobStatus | null) ?? null;
  const q = searchParams.get("q") ?? "";
  const page = Number(searchParams.get("page") ?? "1") || 1;
  const [search, setSearch] = useState(q);

  const query = useEmployerJobs({ status: status ?? undefined, q: q || undefined, page, limit: 20 });
  const { suspended } = useCompanySuspended();

  function setParam(key: string, value: string | null) {
    const params = new URLSearchParams(searchParams);
    if (value) params.set(key, value);
    else params.delete(key);
    setSearchParams(params, { replace: true });
  }

  return (
    <div className="py-6">
      <Container>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-foreground">Your job posts</h1>
          <Link to="/employer/jobs/new">
            <Button disabled={suspended}>Post a job</Button>
          </Link>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden />
            <Input
              aria-label="Search jobs by title"
              placeholder="Search by title"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") setParam("q", search || null);
              }}
            />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
            <button
              aria-pressed={status === null}
              onClick={() => setParam("status", null)}
              className={`rounded-full border px-3 py-1.5 text-sm ${status === null ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted hover:text-foreground"}`}
            >
              All
            </button>
            {JOB_STATUSES.map((s) => (
              <button
                key={s}
                aria-pressed={status === s}
                onClick={() => setParam("status", s)}
                className={`rounded-full border px-3 py-1.5 text-sm ${status === s ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted hover:text-foreground"}`}
              >
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>

        {query.isLoading ? (
          <div className="mt-6 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="mt-6">
            <EmptyState title="Could not load jobs" description={(query.error as Error).message} />
          </div>
        ) : !query.data || query.data.items.length === 0 ? (
          <div className="mt-6">
            <EmptyState
              title="No job posts"
              description={q || status ? "Nothing matches this filter." : "Post your first job to start hiring."}
              action={
                <Link to="/employer/jobs/new">
                  <Button>Post a job</Button>
                </Link>
              }
            />
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="mt-6 hidden overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface md:block">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                    <th scope="col" className="px-4 py-3 font-medium">Job</th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="px-4 py-3 font-medium">Moderation</th>
                    <th scope="col" className="px-4 py-3 font-medium">Applicants</th>
                    <th scope="col" className="px-4 py-3 font-medium">Created</th>
                    <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {query.data.items.map((job) => (
                    <tr key={job.id} className="hover:bg-background">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{job.title}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          {jobTypeLabel[job.jobType]} · {workModeLabel[job.workMode]} · {job.salaryMin !== null ? formatSalary({ min: job.salaryMin, max: job.salaryMax, currency: job.currency ?? "USD", period: job.salaryPeriod ?? "year" }) : "—"}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={STATUS_TONE[job.status as JobStatus]}>{STATUS_LABEL[job.status as JobStatus]}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <ModerationBadge status={job.moderationStatus} reason={job.flagReason} />
                      </td>
                      <td className="px-4 py-3">
                        <Link to={`/employer/jobs/${job.id}/applicants`} className="text-primary hover:underline">
                          {job.applicantCount} applicant{job.applicantCount === 1 ? "" : "s"}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-muted">{new Date(job.createdAt).toLocaleDateString()}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <Link to={`/employer/jobs/${job.id}/edit`}>
                            <Button size="sm" variant="secondary">Edit</Button>
                          </Link>
                          <Link to={`/employer/jobs/${job.id}/applicants`}>
                            <Button size="sm" variant="secondary">View applicants</Button>
                          </Link>
                          <StatusMenu jobId={job.id} status={job.status as JobStatus} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="mt-6 space-y-3 md:hidden">
              {query.data.items.map((job) => (
                <Card key={job.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{job.title}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {jobTypeLabel[job.jobType]} · {workModeLabel[job.workMode]}
                      </p>
                    </div>
                    <StatusMenu jobId={job.id} status={job.status as JobStatus} />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge tone={STATUS_TONE[job.status as JobStatus]}>{STATUS_LABEL[job.status as JobStatus]}</Badge>
                    <ModerationBadge status={job.moderationStatus} reason={job.flagReason} />
                    <span className="text-xs text-muted">{job.applicantCount} applicants</span>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Link to={`/employer/jobs/${job.id}/edit`}>
                      <Button size="sm" variant="secondary">Edit</Button>
                    </Link>
                    <Link to={`/employer/jobs/${job.id}/applicants`}>
                      <Button size="sm" variant="secondary">Applicants</Button>
                    </Link>
                  </div>
                </Card>
              ))}
            </div>

            {query.data.totalPages > 1 && (
              <nav className="mt-6 flex items-center justify-between" aria-label="Pagination">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={query.data.page <= 1}
                  onClick={() => setParam("page", String(query.data!.page - 1))}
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
                  onClick={() => setParam("page", String(query.data!.page + 1))}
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

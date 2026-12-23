/**
 * /admin/moderation - pending/flagged/approved/all tabs, table (cards on
 * mobile), right-side preview panel (native <dialog>) with Approve / Flag
 * (reason dialog) / Unflag / Feature, moderation history, checkbox bulk
 * approve (max 50, confirm dialog, per-item summary). Plain text only.
 */
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CheckCircle2, ExternalLink, Flag, Hourglass, Star, X } from "lucide-react";
import { type AdminJobListItem } from "@hirepulse/shared";
import { jobTypeLabel, workModeLabel } from "../../lib/labels";
import { useAdminJob, useAdminJobs, useBulkApprove, useFeatureToggle, useModerationAction } from "../../hooks/useAdmin";
import { usePageTitle } from "../../hooks/usePageTitle";
import { allSelected, bulkSelectableIds, toggleSelection } from "../../lib/admin-ui";
import { Badge, Button, Card, Container, EmptyState, Skeleton, Textarea, useToast } from "../../components/ui";
import type { AuditLogEntry, BulkApproveResult } from "@hirepulse/shared";

const TABS = [
  { key: "pending", label: "Pending" },
  { key: "flagged", label: "Flagged" },
  { key: "approved", label: "Approved" },
  { key: "", label: "All" },
] as const;

function ModerationBadges({ job }: { job: AdminJobListItem }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {job.moderationStatus === "pending" && (
        <Badge tone="warning">
          <Hourglass className="mr-1 inline size-3" aria-hidden />
          Pending
        </Badge>
      )}
      {job.moderationStatus === "flagged" && (
        <span title={job.flagReason ?? ""}>
          <Badge tone="danger">
            <Flag className="mr-1 inline size-3" aria-hidden />
            Flagged
          </Badge>
        </span>
      )}
      {job.moderationStatus === "approved" && <Badge tone="accent">Approved</Badge>}
      {job.company.isSuspended && <Badge tone="danger">Company suspended</Badge>}
      {job.company.isVerified && <Badge tone="neutral">Verified co.</Badge>}
      {job.isFeatured && (
        <Badge tone="neutral">
          <Star className="mr-1 inline size-3" aria-hidden />
          Featured
        </Badge>
      )}
    </span>
  );
}

function PreviewPanel({ jobId, open, onClose }: { jobId: string | undefined; open: boolean; onClose: () => void }) {
  const detailQuery = useAdminJob(jobId);
  const moderation = useModerationAction();
  const feature = useFeatureToggle();
  const { toast } = useToast();
  const job = detailQuery.data?.job ?? null;
  const [flagDialog, setFlagDialog] = useState(false);
  const [flagReason, setFlagReason] = useState("");

  async function act(action: "approve" | "flag" | "unflag", reason?: string) {
    if (!jobId) return;
    try {
      await moderation.mutateAsync({ id: jobId, action, reason });
      toast({ title: `Job ${action === "approve" ? "approved" : action === "flag" ? "flagged" : "unflagged"}`, tone: "success" });
    } catch (err) {
      toast({ title: "Action failed", description: (err as Error).message, tone: "error" });
    }
  }

  async function toggleFeatured() {
    if (!jobId || !job) return;
    try {
      await feature.mutateAsync({ id: jobId, isFeatured: !job.isFeatured });
      toast({ title: job.isFeatured ? "Unfeatured" : "Featured", tone: "success" });
    } catch (err) {
      toast({ title: "Could not change feature state", description: (err as Error).message, tone: "error" });
    }
  }

  return (
    <dialog
      aria-label="Job moderation preview"
      ref={(el) => {
        if (!el) return;
        if (open && !el.open) el.showModal();
        if (!open && el.open) el.close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-y-0 right-0 m-0 ml-auto h-dvh w-full max-w-xl rounded-none border-l border-border bg-surface p-0 backdrop:bg-foreground/50"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-border p-4">
          <div className="min-w-0">
            {job ? (
              <>
                <h2 className="text-lg font-semibold text-foreground">{job.title}</h2>
                <p className="text-sm text-muted">
                  {job.company.name} · {jobTypeLabel[job.jobType]} · {workModeLabel[job.workMode]}
                </p>
              </>
            ) : (
              <Skeleton className="h-6 w-48" />
            )}
          </div>
          <button type="button" aria-label="Close preview" onClick={onClose} className="text-muted hover:text-foreground">
            <X className="size-5" aria-hidden />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          {!job ? (
            detailQuery.isError ? (
              <p role="alert" className="text-sm text-danger">
                {(detailQuery.error as Error).message}
              </p>
            ) : (
              <div className="space-y-3">
                <Skeleton className="h-40 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            )
          ) : (
            <div className="space-y-4">
              <ModerationBadges job={job} />
              {job.flagReason && (
                <p className="rounded-[var(--radius-card)] border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-foreground">
                  <Flag className="mr-1 inline size-3.5 text-danger" aria-hidden /> Flag reason: {job.flagReason}
                </p>
              )}
              <div className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">{job.description}</div>
              {job.requirements && (
                <div>
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Requirements</h3>
                  <div className="mt-1 whitespace-pre-line text-sm leading-relaxed text-foreground/90">{job.requirements}</div>
                </div>
              )}
              <p className="text-xs text-muted">
                Posted {new Date(job.createdAt).toLocaleString()} · {job.applicantCount} applicant(s)
              </p>
              <Link to={`/jobs/${job.slug}`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline" target="_blank" rel="noopener noreferrer">
                Public page <ExternalLink className="size-3.5" aria-hidden />
              </Link>

              <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                <Button size="sm" onClick={() => void act("approve")} loading={moderation.isPending}>
                  <CheckCircle2 className="mr-1 inline size-3.5" aria-hidden /> Approve
                </Button>
                <Button size="sm" variant="secondary" onClick={() => { setFlagDialog(true); setFlagReason(""); }}>
                  <Flag className="mr-1 inline size-3.5" aria-hidden /> Flag
                </Button>
                {job.moderationStatus === "flagged" && (
                  <Button size="sm" variant="secondary" onClick={() => void act("unflag")}>
                    Unflag
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => void toggleFeatured()} loading={feature.isPending}>
                  <Star className="mr-1 inline size-3.5" aria-hidden /> {job.isFeatured ? "Unfeature" : "Feature"}
                </Button>
              </div>

              {flagDialog && (
                <div role="dialog" aria-label="Flag job with reason" className="rounded-[var(--radius-card)] border border-border bg-background p-3">
                  <label htmlFor="flag-reason" className="text-sm font-medium text-foreground">
                    Flag reason <span className="text-danger">*</span> <span className="text-muted">(5-500 characters, shown to the employer)</span>
                  </label>
                  <Textarea id="flag-reason" rows={3} maxLength={500} value={flagReason} onChange={(e) => setFlagReason(e.target.value)} className="mt-1.5" />
                  <div className="mt-2 flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => void act("flag", flagReason).then(() => setFlagDialog(false))}
                      loading={moderation.isPending}
                      disabled={flagReason.trim().length < 5}
                    >
                      Confirm flag
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setFlagDialog(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              <div>
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Moderation history</h3>
                {job.audit.length === 0 ? (
                  <p className="mt-1 text-sm text-muted">No moderation actions yet.</p>
                ) : (
                  <ol className="mt-2 space-y-2">
                    {(job.audit as AuditLogEntry[]).map((entry) => (
                      <li key={entry.id} className="rounded-[var(--radius-card)] border border-border bg-background p-2.5 text-sm">
                        <p className="font-medium text-foreground">{entry.summary}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          {entry.adminName} · {new Date(entry.createdAt).toLocaleString()}
                          {entry.reason ? ` · ${entry.reason}` : ""}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

export default function AdminModerationPage() {
  usePageTitle("Job moderation");
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") ?? "pending";
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [bulkSummary, setBulkSummary] = useState<BulkApproveResult[] | null>(null);
  const { toast } = useToast();

  const query = useAdminJobs({ moderationStatus: tab || undefined, limit: 50 });
  const bulk = useBulkApprove();

  const items = query.data?.items ?? [];
  const selectable = useMemo(() => bulkSelectableIds(items), [items]);

  function toggle(id: string) {
    setSelected((prev) => toggleSelection(prev, id));
  }

  async function runBulk() {
    try {
      const res = await bulk.mutateAsync([...selected]);
      setBulkSummary(res.results);
      const okCount = res.results.filter((r) => r.ok).length;
      toast({ title: `Bulk approve: ${okCount}/${res.results.length} approved`, tone: okCount === res.results.length ? "success" : "info" });
      setSelected(new Set());
    } catch (err) {
      toast({ title: "Bulk approve failed", description: (err as Error).message, tone: "error" });
    }
    setConfirmBulk(false);
  }

  return (
    <div className="py-6">
      <Container>
        <h1 className="text-2xl font-bold text-foreground">Job moderation</h1>

        {/*
          Filter chips: plain buttons with aria-pressed (not a tablist — there
          are no tabpanels, and a tablist requires only tab children; axe flags
          aria-required-children otherwise).
        */}
        <div className="mt-4 flex flex-wrap items-center gap-2" aria-label="Moderation status filter">
          {TABS.map((t) => (
            <button
              key={t.key}
              aria-pressed={tab === t.key}
              onClick={() => {
                const params = new URLSearchParams(searchParams);
                if (t.key) params.set("tab", t.key);
                else params.delete("tab");
                setSearchParams(params, { replace: true });
              }}
              className={`rounded-full border px-3 py-1.5 text-sm ${tab === t.key ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted hover:text-foreground"}`}
            >
              {t.label}
            </button>
          ))}
          <span className="ml-auto text-sm text-muted" aria-live="polite">
            {selected.size} selected (max 50)
          </span>
          <Button size="sm" disabled={selected.size === 0} onClick={() => setConfirmBulk(true)}>
            Approve selected
          </Button>
        </div>

        {query.isLoading ? (
          <div className="mt-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="mt-6">
            <EmptyState title="Could not load jobs" description={(query.error as Error).message} />
          </div>
        ) : items.length === 0 ? (
          <div className="mt-6">
            <EmptyState title="Nothing here" description="No jobs match this filter." />
          </div>
        ) : (
          <>
            {/* Desktop: real table (md and up). Mobile: stacked cards below. */}
          <div className="mt-5 hidden overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface md:block">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-3 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all pending jobs on this page"
                      checked={allSelected(selectable, selected)}
                      onChange={(e) => setSelected(e.target.checked ? new Set(selectable) : new Set())}
                    />
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">Job</th>
                  <th scope="col" className="px-3 py-3 font-medium">Company</th>
                  <th scope="col" className="px-3 py-3 font-medium">Status</th>
                  <th scope="col" className="px-3 py-3 font-medium">Posted</th>
                  <th scope="col" className="px-3 py-3 font-medium">Applicants</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((job) => (
                  <tr key={job.id} className="hover:bg-background">
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${job.title}`}
                        disabled={job.moderationStatus !== "pending" || job.companySuspended}
                        checked={selected.has(job.id)}
                        onChange={() => toggle(job.id)}
                      />
                    </td>
                    <td className="px-3 py-3">
                      <button type="button" className="text-left font-medium text-foreground hover:text-primary" onClick={() => setPreviewId(job.id)}>
                        {job.title}
                      </button>
                      <p className="mt-0.5 text-xs text-muted">
                        {jobTypeLabel[job.jobType]} · {workModeLabel[job.workMode]}
                      </p>
                    </td>
                    <td className="px-3 py-3">{job.company.name}</td>
                    <td className="px-3 py-3">
                      <ModerationBadges job={job} />
                    </td>
                    <td className="px-3 py-3 text-muted">{new Date(job.createdAt).toLocaleDateString()}</td>
                    <td className="px-3 py-3 text-muted">{job.applicantCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

            {/* Mobile (below md): stacked cards instead of a horizontally
                scrolling table. Same actions as the table rows. */}
            {!query.isLoading && !query.isError && items.length > 0 && (
              <ul className="mt-5 space-y-3 md:hidden">
            {items.map((job) => (
              <li key={job.id} className="rounded-[var(--radius-card)] border border-border bg-surface p-3">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    className="text-left font-medium text-foreground hover:text-primary"
                    onClick={() => setPreviewId(job.id)}
                  >
                    {job.title}
                  </button>
                  <input
                    type="checkbox"
                    aria-label={`Select ${job.title}`}
                    disabled={job.moderationStatus !== "pending" || job.companySuspended}
                    checked={selected.has(job.id)}
                    onChange={() => toggle(job.id)}
                    className="mt-1"
                  />
                </div>
                <p className="mt-1 text-xs text-muted">
                  {job.company.name} · posted {new Date(job.createdAt).toLocaleDateString()} · {job.applicantCount}{" "}
                  {job.applicantCount === 1 ? "applicant" : "applicants"}
                </p>
                <div className="mt-2">
                  <ModerationBadges job={job} />
                </div>
              </li>
            ))}
          </ul>
            )}
            </>
        )}
      </Container>

      <PreviewPanel jobId={previewId ?? undefined} open={previewId !== null} onClose={() => setPreviewId(null)} />

      {/* Native <dialog>: focus trap, Escape close and focus return for free
          (same pattern as PreviewPanel above). */}
      <dialog
        aria-label="Confirm bulk approve"
        ref={(el) => {
          if (!el) return;
          if (confirmBulk && !el.open) el.showModal();
          if (!confirmBulk && el.open) el.close();
        }}
        onClose={() => setConfirmBulk(false)}
        className="m-auto rounded-[var(--radius-card)] bg-transparent p-0 backdrop:bg-foreground/50"
      >
        <Card className="w-full max-w-sm p-4">
          <h2 className="text-lg font-semibold text-foreground">Approve {selected.size} job(s)?</h2>
          <p className="mt-1 text-sm text-muted">Only pending jobs of non-suspended companies will be approved; the rest are reported as skipped.</p>
          <div className="mt-3 flex gap-2">
            <Button onClick={() => void runBulk()} loading={bulk.isPending}>
              Confirm
            </Button>
            <Button variant="secondary" onClick={() => setConfirmBulk(false)}>
              Cancel
            </Button>
          </div>
        </Card>
      </dialog>

      <dialog
        aria-label="Bulk approve results"
        ref={(el) => {
          if (!el) return;
          if (bulkSummary && !el.open) el.showModal();
          if (!bulkSummary && el.open) el.close();
        }}
        onClose={() => setBulkSummary(null)}
        className="m-auto rounded-[var(--radius-card)] bg-transparent p-0 backdrop:bg-foreground/50"
      >
        <Card className="w-full max-w-md p-4">
          <h2 className="text-lg font-semibold text-foreground">Bulk approve results</h2>
          <ul className="mt-2 max-h-72 space-y-1.5 overflow-y-auto text-sm">
            {bulkSummary?.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2">
                <span className="truncate text-muted">{r.id}</span>
                <Badge tone={r.ok ? "accent" : "neutral"}>{r.detail}</Badge>
              </li>
            ))}
          </ul>
          <Button className="mt-3" variant="secondary" onClick={() => setBulkSummary(null)}>
            Close
          </Button>
        </Card>
      </dialog>
    </div>
  );
}

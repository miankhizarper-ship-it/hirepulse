/**
 * /admin/audit-log - read-only audit trail with filters and expandable
 * before/after details.
 */
import { useState } from "react";
import { useSearchParams } from "react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { AuditLogEntry } from "@hirepulse/shared";
import { useAdminAuditLogs } from "../../hooks/useAdmin";
import { usePageTitle } from "../../hooks/usePageTitle";
import { Badge, Container, EmptyState, Skeleton } from "../../components/ui";

const TARGET_TYPES = ["job", "company", "user"] as const;
const ACTIONS = ["job.approve", "job.flag", "job.unflag", "job.feature", "company.verify", "company.suspend", "company.unsuspend", "user.update"];

function BeforeAfter({ entry }: { entry: AuditLogEntry }) {
  return (
    <div className="grid gap-2 text-xs sm:grid-cols-2">
      <div className="rounded-[var(--radius-input)] border border-border bg-background p-2">
        <p className="font-semibold text-muted">before</p>
        <pre className="mt-1 whitespace-pre-wrap text-foreground/80">{JSON.stringify(entry.before ?? null, null, 2)}</pre>
      </div>
      <div className="rounded-[var(--radius-input)] border border-border bg-background p-2">
        <p className="font-semibold text-muted">after</p>
        <pre className="mt-1 whitespace-pre-wrap text-foreground/80">{JSON.stringify(entry.after ?? null, null, 2)}</pre>
      </div>
    </div>
  );
}

export default function AdminAuditLogPage() {
  usePageTitle("Audit log");
  const [searchParams, setSearchParams] = useSearchParams();
  const targetType = searchParams.get("targetType") ?? "";
  const action = searchParams.get("action") ?? "";
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const query = useAdminAuditLogs({ targetType: targetType || undefined, action: action || undefined, page: 1 });

  function setParam(key: string, value: string) {
    const params = new URLSearchParams(searchParams);
    if (value) params.set(key, value);
    else params.delete(key);
    setSearchParams(params, { replace: true });
  }

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="py-6">
      <Container>
        <h1 className="text-2xl font-bold text-foreground">Audit log</h1>
        <p className="mt-1 text-sm text-muted">Read-only record of every admin mutation.</p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by target type"
            value={targetType}
            onChange={(e) => setParam("targetType", e.target.value)}
            className="h-9 rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm text-foreground"
          >
            <option value="">All target types</option>
            {TARGET_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by action"
            value={action}
            onChange={(e) => setParam("action", e.target.value)}
            className="h-9 rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm text-foreground"
          >
            <option value="">All actions</option>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>

        {query.isLoading ? (
          <div className="mt-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="mt-6">
            <EmptyState title="Could not load audit log" description={(query.error as Error).message} />
          </div>
        ) : (query.data?.items.length ?? 0) === 0 ? (
          <div className="mt-6">
            <EmptyState title="No audit entries" description="No entries match these filters." />
          </div>
        ) : (
          <div className="mt-5 flex flex-col divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
            {(query.data?.items ?? []).map((entry) => (
              <div key={entry.id} className="p-3.5">
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    aria-expanded={expanded.has(entry.id)}
                    aria-label={`${expanded.has(entry.id) ? "Hide" : "Show"} before/after details`}
                    onClick={() => toggleExpand(entry.id)}
                    className="mt-0.5 text-muted hover:text-foreground"
                  >
                    {expanded.has(entry.id) ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">{entry.summary}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {entry.adminName} · {new Date(entry.createdAt).toLocaleString()}
                      {entry.reason ? ` · reason: ${entry.reason}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Badge tone="neutral">{entry.action}</Badge>
                    <Badge tone="primary">{entry.targetType}</Badge>
                  </div>
                </div>
                {expanded.has(entry.id) && (
                  <div className="mt-2 pl-6">
                    <BeforeAfter entry={entry} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Container>
    </div>
  );
}

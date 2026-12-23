/**
 * /admin/analytics - KPI cards, range selector (7/30/90 days), lazy charts
 * and rate list.
 */
import { useState } from "react";
import { useAdminAnalytics } from "../../hooks/useAdmin";
import { usePageTitle } from "../../hooks/usePageTitle";
import { Card, Container, ErrorState, Skeleton } from "../../components/ui";
import AnalyticsSection from "./AnalyticsSection";

const RANGES = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
] as const;

export default function AdminAnalyticsPage() {
  usePageTitle("Analytics");
  const [range, setRange] = useState("30d");
  const query = useAdminAnalytics(range);

  const totals = query.data?.totals;

  return (
    <div className="py-6">
      <Container>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-foreground">Analytics</h1>
          <div className="flex gap-2" role="group" aria-label="Time range">
            {RANGES.map((r) => (
              <button
                key={r.key}
                aria-pressed={range === r.key}
                onClick={() => setRange(r.key)}
                className={`rounded-full border px-3 py-1.5 text-sm ${range === r.key ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted hover:text-foreground"}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {query.isError ? (
          <div className="mt-6">
            <ErrorState message={(query.error as Error).message} onRetry={() => void query.refetch()} />
          </div>
        ) : query.isLoading || !totals ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
        ) : (
          <>
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: "Live jobs", value: totals.liveJobs },
                { label: "Total applications", value: totals.totalApplications },
                { label: `Applications (${range})`, value: totals.applicationsInRange },
                { label: `New jobs (${range})`, value: totals.newJobsInRange },
                { label: `New users (${range})`, value: totals.newUsersInRange },
                { label: "Pending jobs", value: totals.jobsByModerationStatus.pending ?? 0 },
                { label: "Flagged jobs", value: totals.jobsByModerationStatus.flagged ?? 0 },
                { label: "Approved jobs", value: totals.jobsByModerationStatus.approved ?? 0 },
              ].map((kpi) => (
                <Card key={kpi.label} className="p-5">
                  <p className="text-xs uppercase tracking-wide text-muted">{kpi.label}</p>
                  <p className="text-2xl font-bold text-foreground">{kpi.value}</p>
                </Card>
              ))}
            </div>
            <AnalyticsSection data={query.data!} />
          </>
        )}
      </Container>
    </div>
  );
}

/**
 * /admin - overview: queue counts as linked metric cards.
 */
import { Link } from "react-router";
import { AlertTriangle, Building2, CheckCircle2, ClipboardList, Hourglass, ShieldOff, Users } from "lucide-react";
import { useAdminOverview } from "../../hooks/useAdmin";
import { usePageTitle } from "../../hooks/usePageTitle";
import { Card, Container, ErrorState, Skeleton } from "../../components/ui";
import type { ReactNode } from "react";

function QueueCard({ to, icon, label, value, tone }: { to: string; icon: ReactNode; label: string; value: number | "…"; tone: string }) {
  return (
    <Link to={to} className="block group">
      <Card className="p-5 transition-colors group-hover:border-primary">
        <div className="flex items-center gap-3">
          <div className={`inline-flex size-9 items-center justify-center rounded-[var(--radius-input)] ${tone}`}>{icon}</div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
            <p className="text-2xl font-bold text-foreground">{value === "…" ? "…" : value}</p>
          </div>
        </div>
      </Card>
    </Link>
  );
}

export default function AdminOverviewPage() {
  usePageTitle("Admin overview");
  const overview = useAdminOverview();

  return (
    <div className="py-6">
      <Container>
        <h1 className="text-2xl font-bold text-foreground">Admin overview</h1>
        <p className="mt-1 text-sm text-muted">Moderation queues and platform state.</p>

        {overview.isError ? (
          <div className="mt-6">
            <ErrorState message={(overview.error as Error).message} onRetry={() => void overview.refetch()} />
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <QueueCard
              to="/admin/moderation?tab=pending"
              icon={<Hourglass className="size-4" />}
              label="Pending jobs"
              value={overview.data?.pendingJobs ?? "…"}
              tone="bg-warning/10 text-warning"
            />
            <QueueCard
              to="/admin/moderation?tab=flagged"
              icon={<AlertTriangle className="size-4" />}
              label="Flagged jobs"
              value={overview.data?.flaggedJobs ?? "…"}
              tone="bg-danger/10 text-danger"
            />
            <QueueCard
              to="/admin/companies?verified=false"
              icon={<Building2 className="size-4" />}
              label="Unverified companies"
              value={overview.data?.unverifiedCompanies ?? "…"}
              tone="bg-primary/10 text-primary"
            />
            <QueueCard
              to="/admin/companies?suspended=true"
              icon={<ShieldOff className="size-4" />}
              label="Suspended companies"
              value={overview.data?.suspendedCompanies ?? "…"}
              tone="bg-danger/10 text-danger"
            />
            <QueueCard
              to="/admin/users"
              icon={<Users className="size-4" />}
              label="Active users"
              value={overview.data?.activeUsers ?? "…"}
              tone="bg-accent/10 text-accent"
            />
            <QueueCard
              to="/jobs"
              icon={<CheckCircle2 className="size-4" />}
              label="Live jobs"
              value={overview.data?.liveJobs ?? "…"}
              tone="bg-accent/10 text-accent"
            />
            <QueueCard
              to="/admin/audit-log"
              icon={<ClipboardList className="size-4" />}
              label="Total applications"
              value={overview.data?.totalApplications ?? "…"}
              tone="bg-primary/10 text-primary"
            />
          </div>
        )}

        {overview.isLoading && (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
        )}
      </Container>
    </div>
  );
}

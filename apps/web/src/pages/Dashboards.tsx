/**
 * Placeholder dashboards (one per role) with loading / error / empty states.
 * Real content (jobs, applications, moderation) arrives in later phases.
 */
import { Inbox, LayoutDashboard } from "lucide-react";
import type { Role } from "@hirepulse/shared";
import { useMe } from "../hooks/useMe";
import { AppShell } from "../components/layout/AppShell";
import { Badge, Card, EmptyState, ErrorState, Skeleton } from "../components/ui";

const copy: Record<Role, { title: string; text: string; next: string }> = {
  candidate: {
    title: "Your candidate workspace",
    text: "This is where your applications and saved searches will live.",
    next: "Job discovery and applications arrive in Phase 2. For now, check that your profile details are correct via the API.",
  },
  employer: {
    title: "Your employer workspace",
    text: "This is where your company, job posts and applicant pipeline will live.",
    next: "Company profiles and the Kanban pipeline arrive in Phases 2-4.",
  },
  admin: {
    title: "Admin console",
    text: "Platform moderation and metrics will be controlled from here.",
    next: "Moderation queues and analytics arrive in later phases. You can verify your elevated role via GET /api/admin/ping.",
  },
};

function DashboardContent({ role }: { role: Role }) {
  const me = useMe();
  const c = copy[role];

  if (me.isLoading) {
    return (
      <div className="space-y-4" aria-label="Loading dashboard">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (me.isError) {
    return <ErrorState message={(me.error as Error).message} onRetry={() => void me.refetch()} />;
  }
  const user = me.data?.user;
  if (!user) {
    return <EmptyState icon={<Inbox className="size-6" />} title="Profile not found" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-foreground">
          Welcome{user.fullName ? `, ${user.fullName}` : ""} 👋
        </h1>
        <Badge tone={role === "admin" ? "danger" : "primary"}>{role}</Badge>
      </div>

      <Card className="p-5">
        <div className="flex items-start gap-3">
          <div className="inline-flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-input)] bg-accent/10 text-accent">
            <LayoutDashboard className="size-5" aria-hidden />
          </div>
          <div>
            <h2 className="font-semibold text-foreground">{c.title}</h2>
            <p className="mt-1 text-sm text-muted">{c.text}</p>
          </div>
        </div>
      </Card>

      <EmptyState
        icon={<Inbox className="size-6" />}
        title="Nothing here yet - by design"
        description={c.next}
      />
    </div>
  );
}

export function CandidateDashboard() {
  return (
    <AppShell role="candidate">
      <DashboardContent role="candidate" />
    </AppShell>
  );
}

export function EmployerDashboard() {
  return (
    <AppShell role="employer">
      <DashboardContent role="employer" />
    </AppShell>
  );
}

export function AdminDashboard() {
  return (
    <AppShell role="admin">
      <DashboardContent role="admin" />
    </AppShell>
  );
}

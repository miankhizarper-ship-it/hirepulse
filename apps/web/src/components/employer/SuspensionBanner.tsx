/**
 * Employer suspension banner (Phase 5): shown on every employer page when
 * the company is suspended. Reads the reason from the company record (the
 * API also returns 403 COMPANY_SUSPENDED on every write as the hard guard).
 */
import { ShieldOff } from "lucide-react";
import { useEmployerCompany } from "../../hooks/useEmployer";

export function useCompanySuspended(): { suspended: boolean; reason: string | null } {
  const company = useEmployerCompany().data?.company;
  return {
    suspended: company?.isSuspended ?? false,
    reason: (company?.isSuspended && company.suspendReason) || null,
  };
}

export function EmployerSuspensionBanner() {
  const { suspended, reason } = useCompanySuspended();
  if (!suspended) return null;
  return (
    <div role="alert" className="mb-4 flex items-start gap-2 rounded-[var(--radius-card)] border border-danger/50 bg-danger/10 px-3 py-2.5 text-sm text-foreground">
      <ShieldOff className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
      <div>
        <p className="font-medium">Your company is suspended.</p>
        <p className="mt-0.5 text-muted">
          {reason ?? "Contact moderation for details."} You can still view your dashboard, jobs and applicants, but posting and editing is disabled.
        </p>
      </div>
    </div>
  );
}

/**
 * /admin/companies - table with verify toggle, suspend/unsuspend (reason
 * dialog + confirm), job/applicant counts, owner info, search and filters.
 */
import { useState } from "react";
import { useSearchParams } from "react-router";
import { BadgeCheck, Search, ShieldOff, ShieldPlus } from "lucide-react";
import type { AdminCompanyItem } from "@hirepulse/shared";
import { useAdminCompanies, useCompanySuspend, useCompanyVerify } from "../../hooks/useAdmin";
import { usePageTitle } from "../../hooks/usePageTitle";
import { Badge, Button, Card, Container, EmptyState, Input, Skeleton, Textarea, useToast } from "../../components/ui";

function SuspendDialog({ company, onClose }: { company: AdminCompanyItem | null; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const suspend = useCompanySuspend();
  const { toast } = useToast();
  if (!company) return null;

  async function run(suspended: boolean, withReason?: string) {
    try {
      const res = await suspend.mutateAsync({ id: company!.id, suspended, reason: withReason });
      toast({
        title: suspended ? `Suspended (${res.affectedJobs} job(s) hidden)` : `Unsuspended (${res.affectedJobs} job(s) restored)`,
        tone: "success",
      });
      onClose();
    } catch (err) {
      toast({ title: "Action failed", description: (err as Error).message, tone: "error" });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4" role="dialog" aria-label="Suspend company">
      <Card className="w-full max-w-md p-4">
        {!confirming ? (
          <>
            <h2 className="text-lg font-semibold text-foreground">Suspend {company.name}</h2>
            <label htmlFor="suspend-reason" className="mt-3 block text-sm font-medium text-foreground">
              Reason <span className="text-danger">*</span> <span className="text-muted">(5-500 characters, shown to the employer)</span>
            </label>
            <Textarea id="suspend-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" />
            <div className="mt-3 flex gap-2">
              <Button variant="danger" disabled={reason.trim().length < 5} onClick={() => setConfirming(true)}>
                Continue
              </Button>
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold text-foreground">Confirm suspension</h2>
            <p className="mt-1 text-sm text-muted">
              All {company.jobCount} job post(s) will disappear from public surfaces immediately. The employer can still sign in and read their
              data but cannot post or edit anything.
            </p>
            <div className="mt-3 flex gap-2">
              <Button variant="danger" onClick={() => void run(true, reason.trim())} loading={suspend.isPending}>
                Suspend company
              </Button>
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

export default function AdminCompaniesPage() {
  usePageTitle("Companies");
  const [searchParams, setSearchParams] = useSearchParams();
  const verified = searchParams.get("verified");
  const suspended = searchParams.get("suspended");
  const [search, setSearch] = useState("");
  const [suspendTarget, setSuspendTarget] = useState<AdminCompanyItem | null>(null);
  const verify = useCompanyVerify();
  const suspend = useCompanySuspend();
  const { toast } = useToast();

  const query = useAdminCompanies({ verified: verified ?? undefined, suspended: suspended ?? undefined, search: search || undefined, page: 1 });

  function setParam(key: string, value: string | null) {
    const params = new URLSearchParams(searchParams);
    if (value) params.set(key, value);
    else params.delete(key);
    setSearchParams(params, { replace: true });
  }

  async function toggleVerify(company: AdminCompanyItem) {
    try {
      await verify.mutateAsync({ id: company.id, verified: !company.isVerified });
      toast({ title: company.isVerified ? "Verification removed" : "Company verified", tone: "success" });
    } catch (err) {
      toast({ title: "Action failed", description: (err as Error).message, tone: "error" });
    }
  }

  return (
    <div className="py-6">
      <Container>
        <h1 className="text-2xl font-bold text-foreground">Companies</h1>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden />
            <Input
              aria-label="Search companies by name"
              placeholder="Search by name"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") setParam("search", search || null);
              }}
            />
          </div>
          {[
            { key: "verified", label: "Verified", value: "true" },
            { key: "verified", label: "Unverified", value: "false" },
            { key: "suspended", label: "Suspended", value: "true" },
            { key: "suspended", label: "Active", value: "false" },
          ].map((f) => {
            const active = searchParams.get(f.key) === f.value;
            return (
              <button
                key={`${f.key}-${f.value}`}
                aria-pressed={active}
                onClick={() => setParam(f.key, active ? null : f.value)}
                className={`rounded-full border px-3 py-1.5 text-sm ${active ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted hover:text-foreground"}`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {query.isLoading ? (
          <div className="mt-6 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="mt-6">
            <EmptyState title="Could not load companies" description={(query.error as Error).message} />
          </div>
        ) : (query.data?.items.length ?? 0) === 0 ? (
          <div className="mt-6">
            <EmptyState title="No companies" description="No companies match these filters." />
          </div>
        ) : (
          <div className="mt-5 overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-3 py-3 font-medium">Company</th>
                  <th scope="col" className="px-3 py-3 font-medium">Owner</th>
                  <th scope="col" className="px-3 py-3 font-medium">Jobs / Applicants</th>
                  <th scope="col" className="px-3 py-3 font-medium">State</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(query.data?.items ?? []).map((company) => (
                  <tr key={company.id} className="hover:bg-background">
                    <td className="px-3 py-3">
                      <p className="font-medium text-foreground">{company.name}</p>
                      <p className="text-xs text-muted">{company.location || "—"}</p>
                    </td>
                    <td className="px-3 py-3">
                      {company.owner ? (
                        <>
                          <p className="text-foreground">{company.owner.fullName}</p>
                          <p className="text-xs text-muted">{company.owner.email}</p>
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-muted">
                      {company.jobCount} / {company.applicantCount}
                    </td>
                    <td className="px-3 py-3">
                      <span className="inline-flex flex-wrap gap-1.5">
                        {company.isVerified && (
                          <Badge tone="accent">
                            <BadgeCheck className="mr-1 inline size-3" aria-hidden /> Verified
                          </Badge>
                        )}
                        {company.isSuspended ? (
                          <span title={company.suspendReason ?? ""}>
                            <Badge tone="danger">
                              <ShieldOff className="mr-1 inline size-3" aria-hidden /> Suspended
                            </Badge>
                          </span>
                        ) : (
                          <Badge tone="neutral">Active</Badge>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="secondary" onClick={() => void toggleVerify(company)} loading={verify.isPending}>
                          {company.isVerified ? "Unverify" : "Verify"}
                        </Button>
                        {company.isSuspended ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void suspend
                                .mutateAsync({ id: company.id, suspended: false })
                                .then((res) => toast({ title: `Unsuspended (${res.affectedJobs} job(s) restored)`, tone: "success" }))
                                .catch((e: { message?: string }) => toast({ title: "Action failed", description: e.message, tone: "error" }))
                            }
                            loading={suspend.isPending}
                          >
                            <ShieldPlus className="mr-1 inline size-3.5" aria-hidden /> Unsuspend
                          </Button>
                        ) : (
                          <Button size="sm" variant="danger" onClick={() => setSuspendTarget(company)}>
                            <ShieldOff className="mr-1 inline size-3.5" aria-hidden /> Suspend
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Container>

      <SuspendDialog company={suspendTarget} onClose={() => setSuspendTarget(null)} />
    </div>
  );
}

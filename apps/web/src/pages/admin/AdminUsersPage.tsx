/**
 * /admin/users - searchable user table with role select and
 * activate/deactivate, confirm dialogs, protected rows (self, last admin)
 * with disabled controls and an explanation, clear 409 error messages.
 */
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Search } from "lucide-react";
import type { AdminUserItem } from "@hirepulse/shared";
import { useAdminUserUpdate, useAdminUsers } from "../../hooks/useAdmin";
import { useMe } from "../../hooks/useMe";
import { usePageTitle } from "../../hooks/usePageTitle";
import { protectedRow } from "../../lib/admin-ui";
import { Badge, Button, Card, Container, EmptyState, Input, Skeleton, useToast } from "../../components/ui";

function ConfirmDialog({ title, body, confirmLabel, danger, onConfirm, onClose }: {
  title: string;
  body: string;
  confirmLabel: string;
  danger: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4" role="dialog" aria-label={title}>
      <Card className="w-full max-w-sm p-4">
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        <p className="mt-1 text-sm text-muted">{body}</p>
        <div className="mt-3 flex gap-2">
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            onClick={() => {
              setBusy(true);
              void onConfirm().finally(() => {
                setBusy(false);
                onClose();
              });
            }}
          >
            {confirmLabel}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </Card>
    </div>
  );
}

function RoleSelect({ user, disabled, onChange }: { user: AdminUserItem; disabled: boolean; onChange: (role: string) => void }) {
  return (
    <select
      aria-label={`Role for ${user.fullName}`}
      disabled={disabled}
      value={user.role ?? ""}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 rounded-[var(--radius-input)] border border-border bg-surface px-2 text-sm text-foreground disabled:opacity-50"
    >
      <option value="" disabled>
        no role
      </option>
      <option value="candidate">candidate</option>
      <option value="employer">employer</option>
      <option value="admin">admin</option>
    </select>
  );
}

export default function AdminUsersPage() {
  usePageTitle("Users");
  const [searchParams, setSearchParams] = useSearchParams();
  const role = searchParams.get("role");
  const isActive = searchParams.get("isActive");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<{ user: AdminUserItem; action: "deactivate" | "activate" | "role"; role?: string } | null>(null);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
  const me = useMe();
  const update = useAdminUserUpdate();
  const { toast } = useToast();

  const query = useAdminUsers({ q: search || undefined, role: role ?? undefined, isActive: isActive ?? undefined, page: 1 });

  function setParam(key: string, value: string | null) {
    const params = new URLSearchParams(searchParams);
    if (value) params.set(key, value);
    else params.delete(key);
    setSearchParams(params, { replace: true });
  }

  /** Protected rows: yourself and (when it would be the last one) other admins. */
  function isProtected(user: AdminUserItem) {
    return protectedRow(user, me.data?.user.clerkId);
  }

  async function applyRole(user: AdminUserItem, nextRole: string) {
    try {
      await update.mutateAsync({ id: user.id, role: nextRole });
      toast({ title: `Role of ${user.fullName} set to ${nextRole}`, tone: "success" });
    } catch (err) {
      const message = (err as Error).message;
      setBlockedMessage(message);
      toast({ title: "Role change blocked", description: message, tone: "error" });
      void query.refetch();
    }
  }

  async function applyActive(user: AdminUserItem, nextActive: boolean) {
    try {
      await update.mutateAsync({ id: user.id, isActive: nextActive });
      toast({ title: nextActive ? `${user.fullName} reactivated` : `${user.fullName} deactivated`, tone: "success" });
    } catch (err) {
      const message = (err as Error).message;
      setBlockedMessage(message);
      toast({ title: "Status change blocked", description: message, tone: "error" });
      void query.refetch();
    }
  }

  return (
    <div className="py-6">
      <Container>
        <h1 className="text-2xl font-bold text-foreground">Users</h1>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden />
            <Input
              aria-label="Search users by name or email"
              placeholder="Search by name or email"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") setParam("q", search || null);
              }}
            />
          </div>
          {[
            { key: "role", values: ["candidate", "employer", "admin"], label: (v: string) => v },
            { key: "isActive", values: ["true", "false"], label: (v: string) => (v === "true" ? "Active" : "Deactivated") },
          ].map((f) =>
            f.values.map((v) => {
              const active = searchParams.get(f.key) === v;
              return (
                <button
                  key={`${f.key}-${v}`}
                  aria-pressed={active}
                  onClick={() => setParam(f.key, active ? null : v)}
                  className={`rounded-full border px-3 py-1.5 text-sm ${active ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted hover:text-foreground"}`}
                >
                  {f.label(v)}
                </button>
              );
            }),
          )}
        </div>

        {query.isLoading ? (
          <div className="mt-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <div className="mt-6">
            <EmptyState title="Could not load users" description={(query.error as Error).message} />
          </div>
        ) : (query.data?.items.length ?? 0) === 0 ? (
          <div className="mt-6">
            <EmptyState title="No users" description="No users match these filters." />
          </div>
        ) : (
          <div className="mt-5 overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th scope="col" className="px-3 py-3 font-medium">User</th>
                  <th scope="col" className="px-3 py-3 font-medium">Role</th>
                  <th scope="col" className="px-3 py-3 font-medium">Activity</th>
                  <th scope="col" className="px-3 py-3 font-medium">Status</th>
                  <th scope="col" className="px-3 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(query.data?.items ?? []).map((user) => {
                  const prot = isProtected(user);
                  return (
                    <tr key={user.id} className="hover:bg-background">
                      <td className="px-3 py-3">
                        <p className="font-medium text-foreground">{user.fullName}</p>
                        <p className="text-xs text-muted">{user.email}</p>
                      </td>
                      <td className="px-3 py-3">
                        <span className="inline-flex items-center gap-2">
                          <RoleSelect
                            user={user}
                            disabled={prot.self}
                            onChange={(nextRole) => setDialog({ user, action: "role", role: nextRole })}
                          />
                          {prot.self && (
                            <span className="text-xs text-muted" title="You cannot change your own role">
                              (you)
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-muted">{user.activityCount}</td>
                      <td className="px-3 py-3">
                        <Badge tone={user.isActive ? "accent" : "neutral"}>{user.isActive ? "Active" : "Deactivated"}</Badge>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <Button
                          size="sm"
                          variant={user.isActive ? "danger" : "secondary"}
                          disabled={prot.self}
                          title={prot.self ? "You cannot deactivate yourself" : undefined}
                          onClick={() => setDialog({ user, action: user.isActive ? "deactivate" : "activate" })}
                        >
                          {user.isActive ? "Deactivate" : "Reactivate"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Container>

      {dialog?.action === "deactivate" && (
        <ConfirmDialog
          title={`Deactivate ${dialog.user.fullName}?`}
          body={
            dialog.user.role === "employer"
              ? "Their company will be suspended automatically with reason \"Account deactivated\"; their jobs disappear from public surfaces."
              : "The user can no longer sign in."
          }
          confirmLabel="Deactivate"
          danger
          onConfirm={() => applyActive(dialog.user, false)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.action === "activate" && (
        <ConfirmDialog
          title={`Reactivate ${dialog.user.fullName}?`}
          body={'If their company was suspended automatically ("Account deactivated"), that suspension is reversed. Manual suspensions stay.'}
          confirmLabel="Reactivate"
          danger={false}
          onConfirm={() => applyActive(dialog.user, true)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.action === "role" && dialog.role && (
        <ConfirmDialog
          title={`Change role of ${dialog.user.fullName} to ${dialog.role}?`}
          body="The role is mirrored to Clerk publicMetadata. Switching between candidate and employer is blocked if the user already has applications, a company or job posts."
          confirmLabel="Change role"
          danger={false}
          onConfirm={() => applyRole(dialog.user, dialog.role!)}
          onClose={() => setDialog(null)}
        />
      )}

      {blockedMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4" role="alertdialog" aria-label="Change blocked">
          <Card className="w-full max-w-sm p-4">
            <h2 className="text-lg font-semibold text-foreground">Change blocked</h2>
            <p className="mt-1 text-sm text-muted">{blockedMessage}</p>
            <Button className="mt-3" variant="secondary" onClick={() => setBlockedMessage(null)}>
              Close
            </Button>
          </Card>
        </div>
      )}
    </div>
  );
}

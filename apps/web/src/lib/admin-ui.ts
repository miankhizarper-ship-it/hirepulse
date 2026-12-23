/**
 * Pure helpers for admin UI logic (Phase 5) - unit tested.
 */
import type { AdminUserItem } from "@hirepulse/shared";

// ---- bulk selection (max 50, pending + non-suspended only) ----
export const BULK_MAX = 50;

export function bulkSelectableIds(items: Array<{ id: string; moderationStatus: string; companySuspended: boolean }>): string[] {
  return items.filter((j) => j.moderationStatus === "pending" && !j.companySuspended).map((j) => j.id);
}

export function toggleSelection(selected: Set<string>, id: string, max: number = BULK_MAX): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) {
    next.delete(id);
  } else if (next.size < max) {
    next.add(id);
  }
  return next;
}

export function allSelected(selectable: string[], selected: Set<string>): boolean {
  return selectable.length > 0 && selectable.every((id) => selected.has(id));
}

// ---- protected rows (users table) ----
export interface ProtectedRow {
  /** Yourself: role select and deactivate both disabled. */
  self: boolean;
  /** Any admin: demoting/deactivating may be blocked by the last-admin rule. */
  admin: boolean;
}

export function protectedRow(user: Pick<AdminUserItem, "clerkId" | "role">, ownClerkId: string | undefined): ProtectedRow {
  return {
    self: ownClerkId !== undefined && user.clerkId === ownClerkId,
    admin: user.role === "admin",
  };
}

// ---- analytics formatting ----
export function formatRate(value: number): string {
  return `${value.toFixed(1)}%`;
}

/** Round a chart axis max up to a power-of-ten multiple (always >= 1). */
export function niceMax(values: number[]): number {
  const max = Math.max(1, ...values);
  const pow = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / pow) * pow;
}

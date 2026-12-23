/**
 * Web unit tests for admin UI logic (Phase 5): bulk selection, protected
 * rows, analytics formatting.
 */
import { describe, expect, it } from "vitest";
import { allSelected, bulkSelectableIds, formatRate, niceMax, protectedRow, toggleSelection } from "./admin-ui";

const items = [
  { id: "a", moderationStatus: "pending", companySuspended: false },
  { id: "b", moderationStatus: "pending", companySuspended: false },
  { id: "c", moderationStatus: "pending", companySuspended: true }, // suspended company: not selectable
  { id: "d", moderationStatus: "approved", companySuspended: false }, // approved: not selectable
  { id: "e", moderationStatus: "flagged", companySuspended: false },
];

describe("bulk selection", () => {
  it("selectable ids are pending jobs of non-suspended companies only", () => {
    expect(bulkSelectableIds(items)).toEqual(["a", "b"]);
  });

  it("toggle adds, removes, and respects the max", () => {
    let sel = new Set<string>();
    sel = toggleSelection(sel, "a");
    sel = toggleSelection(sel, "b");
    expect([...sel]).toEqual(["a", "b"]);
    sel = toggleSelection(sel, "a"); // remove
    expect([...sel]).toEqual(["b"]);
    sel = toggleSelection(sel, "a"); // add back
    // cap: max 2
    sel = toggleSelection(sel, "c", 2);
    expect(sel.size).toBe(2);
    sel = toggleSelection(sel, "d", 2);
    expect(sel.size).toBe(2); // still 2, capped
  });

  it("allSelected requires at least one selectable and full coverage", () => {
    expect(allSelected([], new Set())).toBe(false);
    expect(allSelected(["a", "b"], new Set(["a", "b"]))).toBe(true);
    expect(allSelected(["a", "b"], new Set(["a"]))).toBe(false);
  });
});

describe("protected rows (users table)", () => {
  const admin = { clerkId: "user_a", role: "admin" };
  it("marks your own row as protected", () => {
    expect(protectedRow(admin, "user_a").self).toBe(true);
    expect(protectedRow(admin, "user_b").self).toBe(false);
    expect(protectedRow(admin, undefined).self).toBe(false);
  });
  it("marks admin rows (last-admin rule applies server-side)", () => {
    expect(protectedRow({ clerkId: "x", role: "admin" }, "y").admin).toBe(true);
    expect(protectedRow({ clerkId: "x", role: "candidate" }, "y").admin).toBe(false);
  });
});

describe("analytics formatting", () => {
  it("rates render as percent with one decimal", () => {
    expect(formatRate(16.66)).toBe("16.7%");
    expect(formatRate(0)).toBe("0.0%");
    expect(formatRate(100)).toBe("100.0%");
  });
  it("chart axis max rounds up to a power of ten, never below 1", () => {
    expect(niceMax([0, 0])).toBe(1);
    expect(niceMax([3])).toBe(3);
    expect(niceMax([13])).toBe(20);
    expect(niceMax([100])).toBe(100);
  });
});

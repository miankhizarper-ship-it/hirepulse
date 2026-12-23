/**
 * Visitor (unauthenticated) flows — Phase 6B STEP 3.
 * Read-only against the seeded e2e DB; no mutations.
 */
import { test, expect, mockVisitor, waitForApp } from "./helpers";

test.describe("visitor", () => {
  test("landing page renders and search navigates to /jobs with the query", async ({ page }) => {
    await waitForApp(page, "/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Search jobs" });
    await expect(search).toBeVisible();
    await search.fill("E2E");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/jobs\?/, { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Browse jobs" })).toBeVisible();
    await expect(page.getByText("E2E Open Job").first()).toBeVisible();
  });

  test("jobs page: filters sync to the URL and the back button restores them", async ({ page }) => {
    await waitForApp(page, "/jobs");
    // On mobile the filters live in a dialog drawer; open it if the sidebar
    // is not visible (desktop shows the aside directly). The mobile drawer is
    // a native <dialog aria-label="Job filters"> — the desktop aside stays
    // display:none below lg, so it must never be expected to appear on mobile.
    const openFilters = async () => {
      const aside = page.locator('aside[aria-label="Job filters"]');
      if (await aside.isVisible().catch(() => false)) return aside;
      const drawer = page.locator('dialog[aria-label="Job filters"]');
      // The drawer is modal: while it is open the Filters button itself is
      // unreachable, so reuse the open drawer instead of clicking again.
      if (await drawer.isVisible().catch(() => false)) return drawer;
      await page.getByRole("button", { name: /filters/i }).first().click();
      await expect(drawer).toBeVisible({ timeout: 10_000 });
      return drawer;
    };
    // Clicking the "Remote" checkbox must land in the URL (filter state is URL-synced).
    await (await openFilters()).getByText("Remote", { exact: true }).click();
    await expect(page).toHaveURL(/workMode=remote/, { timeout: 10_000 });
    // Second filter on top.
    await (await openFilters()).getByText("Full-time", { exact: true }).click();
    await expect(page).toHaveURL(/workMode=remote/, { timeout: 10_000 });
    await expect(page).toHaveURL(/jobType=full_time/, { timeout: 10_000 });
    // Back button restores the previous filter state (workMode only).
    await page.goBack();
    await expect(page).toHaveURL(/workMode=remote/, { timeout: 10_000 });
    await expect(page).not.toHaveURL(/jobType=full_time/, { timeout: 10_000 });
  });

  test("jobs page: pagination works", async ({ page }) => {
    // 15 approved+open public jobs seeded -> pagination exists at the default page size.
    await waitForApp(page, "/jobs");
    const next = page.getByRole("button", { name: "Next page" });
    await expect(next).toBeVisible({ timeout: 10_000 });
    await next.click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByText(/Page 2 of/)).toBeVisible();
  });

  test("job detail: open job shows apply affordance; paused/closed show no longer accepting", async ({ page }) => {
    await waitForApp(page, "/jobs/e2e-open-job");
    await expect(page.getByRole("heading", { name: "E2E Open Job" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Apply/i })).toBeVisible();

    await waitForApp(page, "/jobs/e2e-paused-job");
    await expect(page.getByRole("heading", { name: "E2E Paused Job" })).toBeVisible();
    await expect(page.getByText(/no longer accepting/i)).toBeVisible();

    await waitForApp(page, "/jobs/e2e-closed-job");
    await expect(page.getByText(/no longer accepting/i)).toBeVisible();
  });

  test("pending (unverified company) jobs are not publicly visible", async ({ page }) => {
    const res = await page.request.get("http://localhost:8787/api/jobs/e2e-pending-job");
    expect(res.status()).toBe(404);
    await page.goto("/jobs/e2e-pending-job");
    await expect(page.getByText(/not found|no longer|404/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("company page shows the company and its open jobs; suspended company is 404", async ({ page }) => {
    await waitForApp(page, "/companies/e2e-verified-co");
    await expect(page.getByRole("heading", { name: "E2E Verified Co" })).toBeVisible();
    await expect(page.getByText("E2E Open Job").first()).toBeVisible();

    await page.goto("/companies/e2e-suspended-co");
    await expect(page.getByText(/not found/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("404 page renders for unknown routes", async ({ page }) => {
    await page.goto("/this-page-does-not-exist");
    await expect(page.getByText(/404|not found/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("Apply routes visitors to an auth shell (login/onboarding)", async ({ page }) => {
    await waitForApp(page, "/jobs/e2e-open-job");
    await page.getByRole("button", { name: /Apply/i }).first().click();
    // The product routes unauthenticated apply attempts to an auth shell:
    // /login for gated routes, /onboarding when the flow asks who you are.
    await expect(page).toHaveURL(/\/(login|signup|onboarding)/, { timeout: 10_000 });
  });

  test("wrong-role navigation redirects to the user's own home", async ({ page }) => {
    // The visitor mock is signed out; gated areas send unauthenticated users to /login.
    mockVisitor(page);
    await page.goto("/employer");
    await expect(page).toHaveURL(/\/login/, { timeout: 10_000 });
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login/, { timeout: 10_000 });
  });
});

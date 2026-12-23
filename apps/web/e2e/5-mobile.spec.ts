/**
 * Mobile viewport smoke tests (Phase 6B STEP 3) — Pixel 7 via the "mobile"
 * Playwright project. Covers the main read flows + the Kanban stage-tab view
 * and the moderation table as stacked cards (STEP 2f carry-over).
 */
import { test, expect, mockUser, installCloudinaryMocks, E2E_USERS, waitForApp } from "./helpers";

test.describe("mobile smoke", () => {
  // The file targets the mobile layout (stage tabs, stacked cards). The
  // desktop project runs the same file list, so non-mobile browsers skip.
  test.skip(({ isMobile }) => !isMobile, "mobile-viewport-only smoke tests");

  test("landing + jobs + detail + 404 in a mobile viewport", async ({ page }) => {
    await waitForApp(page, "/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Search jobs" })).toBeVisible();

    await waitForApp(page, "/jobs");
    await expect(page.getByRole("heading", { name: "Browse jobs" })).toBeVisible();
    // No horizontal scroll at 412px (reflow check, STEP 2e).
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    await waitForApp(page, "/jobs/e2e-open-job");
    await expect(page.getByRole("heading", { name: "E2E Open Job" })).toBeVisible();

    await page.goto("/does-not-exist");
    await expect(page.getByText(/404|not found/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("candidate my-applications list renders on mobile", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.candidate);
    await waitForApp(page, "/candidate/applications");
    await expect(page.getByText("E2E Open Job").first()).toBeVisible();
  });

  test("pipeline stage tabs on mobile show exact per-stage counts", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employer);
    const jobRow = await page.request.get("http://localhost:8787/api/jobs/e2e-hot-job");
    expect(jobRow.status()).toBe(200);
    // The exact submitted count comes from the server, not a constant: the
    // employer pipeline tests move cards between stages, so the seed value
    // may legitimately have shifted by the time this smoke runs.
    const hotId = ((await jobRow.json()) as { job?: { id?: string } }).job?.id ?? "";
    const appsRes = await page.request.get(`http://localhost:8787/api/employer/jobs/${hotId}/applications?stage=submitted&page=1`, {
      headers: { Authorization: "Bearer mock:e2e_employer" },
    });
    const submittedExact = ((await appsRes.json()) as { total?: number }).total ?? 0;
    expect(submittedExact).toBeGreaterThan(0);
    // Navigate via the employer jobs list. On mobile the table is hidden and
    // the list renders as stacked cards; the first matching link (the hidden
    // table cell one) is not visible, the card's "Applicants" link is last.
    await waitForApp(page, "/employer/jobs");
    await page.locator(`a[href="/employer/jobs/${hotId}/applicants"]`).last().click();
    await expect(page).toHaveURL(/\/applicants/, { timeout: 15_000 });
    await expect(page.getByRole("button", { name: new RegExp(`Submitted \\(${submittedExact}\\)`) })).toBeVisible({ timeout: 15_000 });
    // Switch to the Submitted tab: the paged list shows Load more.
    await page.getByRole("button", { name: new RegExp(`Submitted \\(${submittedExact}\\)`) }).click();
    await expect(page.getByRole("button", { name: /Load more/ })).toBeVisible({ timeout: 15_000 });
  });
});

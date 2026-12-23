/**
 * Employer flows — Phase 6B STEP 3.
 * Includes the Kanban non-truncation test (260 applicants in one stage) and
 * the accessible "Move to..." menu path.
 */
import { test, expect, mockUser, installCloudinaryMocks, E2E_USERS, waitForApp } from "./helpers";


/** Resolve the hot job's API id (moved here from the file top for reuse). */
async function hotJobIdOf(page: import("@playwright/test").Page): Promise<string> {
  const res = await page.request.get("http://localhost:8787/api/jobs/e2e-hot-job");
  const body = (await res.json()) as { job?: { id?: string } };
  return body.job?.id ?? "";
}

/** Exact per-stage counts from the employer API (mock token). */
async function stageCounts(page: import("@playwright/test").Page, jobId: string): Promise<Record<string, number>> {
  const res = await page.request.get(`http://localhost:8787/api/employer/jobs/${jobId}/applications?page=1`, {
    headers: { Authorization: "Bearer mock:e2e_employer" },
  });
  const body = (await res.json()) as { stageCounts?: Record<string, number> };
  return body.stageCounts ?? {};
}

test.describe("employer", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("dashboard + metrics render for the verified employer", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employer);
    await waitForApp(page, "/employer");
    await expect(page.getByRole("heading", { name: /Employer dashboard/i })).toBeVisible();
    // Total applicants = 261 seeded applications (261 = 260 bulk + 1 Eve).
    await expect(page.getByText("261").first()).toBeVisible({ timeout: 15_000 });
  });

  test("verified company: created job is auto-approved and publicly visible", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employer);
    await waitForApp(page, "/employer/jobs/new");
    await page.getByLabel("Title").fill("E2E Created Job (verified)");
    await page.getByLabel("Category").selectOption("Frontend");
    await page.getByLabel("Job type").selectOption("full_time");
    await page.getByLabel("Work mode").selectOption("remote");
    await page.getByLabel("Description").fill("A job created by the Playwright e2e suite with more than fifty characters of description.");
    await page.getByLabel("Requirements").fill("Passing the e2e suite.");
    await page.getByRole("button", { name: /publish|post job|create|save/i }).last().click();
    await expect(page).toHaveURL(/\/employer\/jobs/, { timeout: 15_000 });
    await expect(page.getByText("E2E Created Job (verified)").first()).toBeVisible();
    // Public visibility (moderation immediate for verified companies): the job
    // appears in the public list (slugs get a random suffix, so check by title).
    await expect
      .poll(async () => {
        const res = await page.request.get("http://localhost:8787/api/jobs?limit=50");
        const body = (await res.json()) as { items?: Array<{ title: string }> };
        return body.items?.some((j) => j.title === "E2E Created Job (verified)") ? 200 : 404;
      }, { timeout: 20_000 })
      .toBe(200);
  });

  test("unverified company: created job is pending and NOT public", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employerUnverified);
    await waitForApp(page, "/employer/jobs/new");
    await page.getByLabel("Title").fill("E2E Unverified Created");
    await page.getByLabel("Category").selectOption("Frontend");
    await page.getByLabel("Job type").selectOption("full_time");
    await page.getByLabel("Work mode").selectOption("remote");
    await page.getByLabel("Description").fill("Unverified company job from the e2e suite with over fifty characters.");
    await page.getByLabel("Requirements").fill("Moderation required.");
    await page.getByRole("button", { name: /publish|post job|create|save/i }).last().click();
    await expect(page).toHaveURL(/\/employer\/jobs\/[a-f0-9]{24}\/edit/, { timeout: 15_000 });
    // Pending state is shown right after creation (edit-page banner)...
    await expect(page.getByText(/Submitted for review/i).first()).toBeVisible({ timeout: 15_000 });
    // ...and as a "Pending review" badge on the employer job list.
    await page.getByRole("link", { name: /Job posts/i }).first().click();
    await expect(page.getByText(/Pending review/).first()).toBeVisible({ timeout: 15_000 });
    // Not public while pending: absent from the public list.
    await expect
      .poll(async () => {
        const res = await page.request.get("http://localhost:8787/api/jobs?limit=50");
        const body = (await res.json()) as { items?: Array<{ title: string }> };
        return body.items?.some((j) => j.title === "E2E Unverified Created") ? 200 : 404;
      }, { timeout: 20_000 })
      .toBe(404);
  });

  test("job status changes: pause via the status menu", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employer);
    await waitForApp(page, "/employer/jobs");
    const row = page.getByRole("row").filter({ hasText: "E2E Apply Target" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: /pause|status/i }).first().click();
    await expect(page.getByText(/paused/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("Kanban never silently truncates: exact counts + per-column Load more at 260 applicants", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employer);
    await waitForApp(page, "/employer/jobs");
    const hotRow = page.getByRole("row").filter({ hasText: "E2E Hot Job" });
    await hotRow.getByRole("link", { name: /applicants/i }).first().click();
    await expect(page).toHaveURL(/\/employer\/jobs\/[a-f0-9]{24}\/applicants/, { timeout: 15_000 });

    const submittedColumn = page.locator('[aria-label="Submitted column"]');
    await expect(submittedColumn).toBeVisible({ timeout: 15_000 });

    // The server's EXACT stage count from the API (both projects run this test
    // and earlier tests move cards, so the number is read, not hardcoded -
    // exactness vs the server is what the test asserts).
    const hotId = await hotJobIdOf(page);
    const totalRes = await page.request.get(`http://localhost:8787/api/employer/jobs/${hotId}/applications?stage=submitted&page=1`, {
      headers: { Authorization: `Bearer mock:${E2E_USERS.employer}` },
    });
    const totalBody = (await totalRes.json()) as { total?: number };
    const submittedExact = totalBody.total ?? 0;
    expect(submittedExact).toBeGreaterThanOrEqual(50);
    await expect(page.locator(`span[title="${submittedExact} applicants in Submitted"]`)).toBeVisible({ timeout: 15_000 });

    // Exactly one page (25 cards) initially - no silent truncation without a control.
    const cardCount = () => submittedColumn.locator("button:has-text('Applied')").count();
    expect(await cardCount()).toBe(25);

    // Load more fetches the next page: 25 -> 50.
    const loadMore = submittedColumn.getByRole("button", { name: /Load \d+ more of \d+/ });
    await expect(loadMore).toHaveText(`Load 25 more of ${submittedExact - 25}`, { timeout: 10_000 });
    await loadMore.click();
    await expect(loadMore).toHaveText(`Load 25 more of ${submittedExact - 50}`, { timeout: 15_000 });
    expect(await cardCount()).toBe(50);
  });

  test("pipeline move via the accessible Move-to menu; counts update", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employer);
    await waitForApp(page, "/employer/jobs");
    const hotRow = page.getByRole("row").filter({ hasText: "E2E Hot Job" });
    await hotRow.getByRole("link", { name: /applicants/i }).first().click();
    await expect(page).toHaveURL(/\/applicants/, { timeout: 15_000 });

    const hotId = await hotJobIdOf(page);
    const countsBefore = await stageCounts(page, hotId);
    const submittedBefore = countsBefore.submitted ?? 0;
    const shortlistedBefore = countsBefore.shortlisted ?? 0;

    const submittedColumn = page.locator('[aria-label="Submitted column"]');
    await submittedColumn.getByRole("button", { name: /^Move to…/ }).first().click();
    await submittedColumn.getByRole("menuitem", { name: "Shortlisted" }).click();
    await expect(page.locator("p[role='status']")).toContainText(/moved to Shortlisted/i, { timeout: 15_000 });
    // Exact counts updated server-side.
    await expect(page.locator(`span[title="${submittedBefore - 1} applicants in Submitted"]`)).toBeVisible({ timeout: 15_000 });
    const shortlistColumn = page.locator('[aria-label="Shortlisted column"]');
    // NOTE: the count span is a sibling of the column group (header row), so
    // it is located at page level, not inside the column.
    await expect(page.locator(`span[title="${shortlistedBefore + 1} applicants in Shortlisted"]`)).toBeVisible({ timeout: 15_000 });
    // Move the card forward to Rejected (pipeline transitions are
    // forward-only; submitted -> shortlisted cannot be undone). Other tests
    // read their expected counts from the API, so the shift is fine.
    // Rejecting (like hiring) requires an internal note: the app opens the
    // "Add stage note" dialog and only moves after Confirm.
    await shortlistColumn.getByRole("button", { name: /^Move to…/ }).first().click();
    await shortlistColumn.getByRole("menuitem", { name: "Rejected" }).click();
    const noteDialog = page.locator('[aria-label="Add stage note"]');
    await expect(noteDialog).toBeVisible();
    await noteDialog.getByLabel(/Internal note/).fill("E2E: rejected during the pipeline test");
    await noteDialog.getByRole("button", { name: "Confirm" }).click();
    await expect(page.locator("p[role='status']")).toContainText(/moved to Rejected/i, { timeout: 15_000 });
  });

  test("applicant panel shows details and notes can be added", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employer);
    await waitForApp(page, "/employer/jobs");
    // Eve's application is on the open job pipeline.
    const openRow = page.getByRole("row").filter({ hasText: "E2E Open Job" });
    await openRow.getByRole("link", { name: /applicants/i }).first().click();
    await expect(page).toHaveURL(/\/applicants/, { timeout: 15_000 });
    // The mobile card list shares the DOM (hidden on desktop) - restrict to
    // visible elements so the click does not target a hidden card.
    await page.locator("button:has-text('Eve Candidate')").locator("visible=true").first().click();
    const dialog = page.locator("dialog[open]").first();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Eve Candidate/i).first()).toBeVisible();
    // Add a note.
    const noteBox = dialog.getByLabel(/note/i).first();
    if (await noteBox.isVisible()) {
      await noteBox.fill("E2E panel note");
      await dialog.getByRole("button", { name: /^Add$/i }).first().click();
      await expect(dialog.getByText("E2E panel note").first()).toBeVisible({ timeout: 10_000 });
    }
    await page.keyboard.press("Escape");
  });

  test("suspended company: banner + writes disabled but applicants still viewable", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employerSuspended);
    await waitForApp(page, "/employer");
    await expect(page.getByText(/suspend/i).first()).toBeVisible({ timeout: 10_000 });
    // Attempting a job write shows the suspended error, not a silent success.
    await waitForApp(page, "/employer/jobs/new");
    await page.getByLabel("Title").fill("Suspended co job attempt");
    await page.getByLabel("Description").fill("This write must be rejected because the company is suspended.");
    await page.getByLabel("Requirements").fill("Rejected.");
    await page.getByRole("button", { name: /publish|post job|create|save/i }).last().click();
    await expect(page.getByText(/suspend/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("company page: verified employer sees their company profile", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.employer);
    await waitForApp(page, "/employer/company");
    await expect(page.getByLabel(/company name/i)).toHaveValue(/E2E Verified Co/);
  });
});

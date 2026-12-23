/**
 * Admin flows — Phase 6B STEP 3.
 * Moderation with immediate public effect, bulk approve, featured cap,
 * company verify/suspend, user role-change guard rails, audit log, analytics.
 */
import { test, expect, mockUser, installCloudinaryMocks, E2E_USERS, waitForApp, toastRegion } from "./helpers";

test.describe("admin", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("approve a pending job: immediate effect on the public jobs page", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.admin);
    await waitForApp(page, "/admin/moderation");
    await expect(page.getByRole("heading", { name: /job moderation/i })).toBeVisible();

    // Pending tab: the seeded "E2E Pending Job" is there. Exact match: the
    // filter chip must not collide with the seeded "E2E Pending Job" title.
    await page.getByRole("button", { name: "Pending", exact: true }).click();
    const row = page.getByRole("row").filter({ hasText: "E2E Pending Job" });
    await expect(row).toBeVisible();

    // Approve via the row checkbox + bulk approve (single selection).
    await row.getByRole("checkbox").check();
    await page.getByRole("button", { name: /Approve selected/i }).click();
    const confirm = page.locator('[aria-label="Confirm bulk approve"]');
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: /Confirm/i }).click();
    await expect(page.locator('[aria-label="Bulk approve results"]')).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");

    // Public effect: the job is now publicly fetchable.
    await expect
      .poll(async () => (await page.request.get("http://localhost:8787/api/jobs/e2e-pending-job")).status(), { timeout: 15_000 })
      .toBe(200);
  });

  test("flag with reason: flagged job leaves the public list", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.admin);
    await waitForApp(page, "/admin/moderation");
    await page.getByRole("button", { name: "Approved", exact: true }).click();
    // Open the preview for a dedicated approved job.
    await page.getByRole("button", { name: /E2E Featured Job 12/ }).click();
    const dialog = page.locator('[aria-label="Job moderation preview"]');
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /flag/i }).first().click();
    // "Flag reason" (not /Reason/i: the dialog itself is aria-label'd
    // "Flag job with reason" and would match a substring query).
    await dialog.getByLabel(/Flag reason/).fill("E2E: flagged by the automated suite");
    await dialog.getByRole("button", { name: /confirm|submit|flag/i }).last().click();
    // Immediate public effect: flagged job is gone from the public API.
    await expect
      .poll(async () => (await page.request.get("http://localhost:8787/api/jobs/e2e-featured-job-12")).status(), {
        timeout: 15_000,
      })
      .toBe(404);
  });

  test("bulk approve: multiple pending jobs approved in one action", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.admin);
    // Seed two pending jobs through the unverified employer's API.
    // NOTE: description must satisfy the shared JobInputSchema (min 50 chars).
    const desc = (s: string) => `${s}: created by the e2e suite as a bulk-approve target with well over fifty characters.`;
    const create = async (title: string) =>
      page.request.post("http://localhost:8787/api/employer/jobs", {
        headers: { Authorization: `Bearer mock:${E2E_USERS.employerUnverified}`, "Content-Type": "application/json" },
        data: {
          title,
          category: "Frontend",
          techStack: ["react"],
          jobType: "full_time",
          workMode: "remote",
          description: desc(title),
          requirements: "Bulk approve target.",
        },
      });
    const resA = await create("E2E Bulk Pending A");
    const resB = await create("E2E Bulk Pending B");
    expect(resA.status()).toBe(201);
    expect(resB.status()).toBe(201);
    // The server assigns slugs with a uniqueness suffix, so the public URL
    // must come from the create response, not from the title.
    const slugA = ((await resA.json()) as { job?: { slug?: string } }).job?.slug ?? "";

    await waitForApp(page, "/admin/moderation");
    await page.getByRole("button", { name: "Pending", exact: true }).click();
    await page.getByRole("checkbox", { name: /Select E2E Bulk Pending A/ }).check();
    await page.getByRole("checkbox", { name: /Select E2E Bulk Pending B/ }).check();
    await page.getByRole("button", { name: /Approve selected/i }).click();
    const confirm = page.locator('[aria-label="Confirm bulk approve"]');
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: /Confirm/i }).click();
    await expect(page.locator('[aria-label="Bulk approve results"]')).toBeVisible({ timeout: 15_000 });

    expect(slugA).not.toBe("");
    await expect
      .poll(async () => (await page.request.get(`http://localhost:8787/api/jobs/${slugA}`)).status(), { timeout: 15_000 })
      .toBe(200);
  });

  test("feature cap: featuring beyond the cap is refused with a clear error", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.admin);
    // 12 featured jobs are seeded (cap = MAX_FEATURED_JOBS default 12).
    await waitForApp(page, "/admin/moderation");
    await page.getByRole("button", { name: /approved/i }).click();
    // E2E Apply Target is approved+open but NOT featured; the 12 seeded
    // featured jobs already fill the cap (MAX_FEATURED_JOBS default 12).
    await page.getByRole("button", { name: /E2E Apply Target/ }).click();
    const dialog = page.locator('[aria-label="Job moderation preview"]');
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /feature/i }).click();
    // The server refuses; the UI surfaces the error toast.
    await expect(toastRegion(page)).toContainText(/cap reached/i, { timeout: 15_000 });
  });

  test("company verify and suspend/unsuspend with public effects", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.admin);
    await waitForApp(page, "/admin/companies");
    await expect(page.getByRole("heading", { name: /companies/i })).toBeVisible();

    // Verify the unverified company.
    const unverifiedRow = page.getByRole("row").filter({ hasText: "E2E Unverified Co" });
    await expect(unverifiedRow).toBeVisible();
    await unverifiedRow.getByRole("button", { name: /verify/i }).first().click();
    await expect(toastRegion(page).getByText(/verified/i)).toBeVisible({ timeout: 10_000 });

    // Suspend the verified company, unsuspend again.
    const verifiedRow = page.getByRole("row").filter({ hasText: "E2E Verified Co" });
    await verifiedRow.getByRole("button", { name: /suspend/i }).first().click();
    const suspendDialog = page.locator('[aria-label="Suspend company"]');
    await expect(suspendDialog).toBeVisible();
    await suspendDialog.getByLabel("Reason", { exact: false }).fill("E2E: temporary suspension");
    await suspendDialog.getByRole("button", { name: /Continue/i }).click();
    await suspendDialog.getByRole("button", { name: /Suspend company/i }).click();
    await expect(toastRegion(page).getByText(/suspend/i)).toBeVisible({ timeout: 15_000 });

    // Public effect: company page is 404 while suspended.
    await expect
      .poll(async () => (await page.request.get("http://localhost:8787/api/companies/e2e-verified-co")).status(), { timeout: 15_000 })
      .toBe(404);

    // Unsuspend restores it. Scope to the verified company's row: the seeded
    // "E2E Suspended Co" also offers an "Unsuspend" button and .first() could
    // hit it, unsuspending the wrong company.
    const verifiedRow2 = page.getByRole("row").filter({ hasText: "E2E Verified Co" });
    const unsuspendBtn = verifiedRow2.getByRole("button", { name: /unsuspend/i });
    await expect(unsuspendBtn).toBeVisible({ timeout: 10_000 });
    await unsuspendBtn.click();
    await expect
      .poll(async () => (await page.request.get("http://localhost:8787/api/companies/e2e-verified-co")).status(), { timeout: 15_000 })
      .toBe(200);
  });

  test("user role change: allowed for a non-last admin", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.admin);
    await waitForApp(page, "/admin/users");
    await expect(page.getByRole("heading", { name: /users/i })).toBeVisible();

    // Allowed: change E2E Admin Two (two admins exist; not the last one).
    // Admin Two sits on a later page (users are sorted newest first): search.
    await page.getByRole("textbox", { name: "Search users by name or email" }).fill("E2E Admin Two");
    await page.getByRole("textbox", { name: "Search users by name or email" }).press("Enter");
    const roleSelect = page.getByLabel(/Role for E2E Admin Two/);
    await expect(roleSelect).toBeVisible({ timeout: 15_000 });
    // Selecting a role opens a confirmation dialog; the change only happens
    // after "Change role" is confirmed.
    const confirmRole = async (role: string) => {
      await roleSelect.selectOption(role);
      const confirmDialog = page.locator(`[aria-label="Change role of E2E Admin Two to ${role}?"]`);
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: "Change role" }).click();
      await expect(toastRegion(page).getByText(/set to/i)).toBeVisible({ timeout: 10_000 });
    };
    await confirmRole("employer");

    // Restore E2E Admin Two to admin (keeps the two-admin precondition for reruns).
    await page.reload();
    await page.getByRole("textbox", { name: "Search users by name or email" }).fill("E2E Admin Two");
    await page.getByRole("textbox", { name: "Search users by name or email" }).press("Enter");
    await confirmRole("admin");
  });

  test("audit log shows entries for moderation actions", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.admin);
    await waitForApp(page, "/admin/audit-log");
    // Seeded entries: company.verify + job.approve.
    await expect(page.getByText(/Verified "E2E Verified Co"/).first()).toBeVisible();
    await expect(page.getByText(/Approved "E2E Open Job"/).first()).toBeVisible();
  });

  test("analytics page renders in light and dark themes", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.admin);
    // Light theme (default).
    await waitForApp(page, "/admin/analytics");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/applications/i).first()).toBeVisible();
    // Dark theme (persisted in localStorage; the admin layout has no toggle).
    await page.addInitScript(() => localStorage.setItem("hirepulse-theme", "dark"));
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/, { timeout: 10_000 });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/applications/i).first()).toBeVisible();
  });
});

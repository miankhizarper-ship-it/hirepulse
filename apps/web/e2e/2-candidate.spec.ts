/**
 * Candidate flows — Phase 6B STEP 3.
 * Cloudinary uploads + signed resume delivery are SIMULATED (route mocks in
 * helpers.ts); the API calls themselves are real.
 */
import { test, expect, mockUser, installCloudinaryMocks, E2E_USERS, waitForApp, toastRegion } from "./helpers";

/** Resolve the seeded open job's API id via the public detail endpoint. */
async function jobIdOfOpenJob(page: import("@playwright/test").Page): Promise<string> {
  const res = await page.request.get("http://localhost:8787/api/jobs/e2e-open-job");
  const body = (await res.json()) as { job?: { id?: string } };
  return body.job?.id ?? "";
}

test.describe("candidate", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("profile edit saves and shows the new headline", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.candidate);
    await waitForApp(page, "/candidate/profile");
    await expect(page.getByRole("heading", { name: /profile/i })).toBeVisible();
    const headline = page.getByLabel(/headline/i).first();
    await headline.fill("Senior frontend engineer (updated)");
    await page.getByRole("button", { name: /save/i }).first().click();
    await expect(page.getByText(/saved|updated/i).first()).toBeVisible({ timeout: 10_000 });
    // Value survives a reload (persisted server-side, not just client state).
    await waitForApp(page, "/candidate/profile");
    await expect(page.getByLabel(/headline/i).first()).toHaveValue(/updated/);
  });

  test("apply through the drawer (resume from profile, Cloudinary mocked)", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.candidate);
    await waitForApp(page, "/jobs/e2e-apply-target");
    // Both projects run this test and they share the seeded DB, so the
    // application may already exist from the first project's run (global
    // setup runs once per invocation). Idempotent: if the Applied state is
    // already there, the full drawer flow was verified by the other project.
    const applied = await page.getByText(/Applied/i).first().isVisible().catch(() => false);
    if (!applied) {
      await page.getByRole("button", { name: /Apply now/i }).first().click();
      await expect(page.getByRole("heading", { name: /Apply to E2E Apply Target/i })).toBeVisible();
      await page.getByLabel(/cover note/i).fill("Automated e2e application from the Playwright suite.");
      // Resume defaults to the profile resume (seeded private asset).
      await page.getByRole("button", { name: /submit application/i }).click();
      // Success closes the drawer and raises a toast.
      await expect(toastRegion(page)).toContainText(/Application submitted/i, { timeout: 15_000 });
    }
    // Listed in My Applications (success closes the drawer).
    await waitForApp(page, "/candidate/applications");
    await expect(page.getByText("E2E Apply Target").first()).toBeVisible();
  });

  test("duplicate apply: UI shows the Applied state; the API rejects a second application", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.candidate);
    // Eve already applied to e2e-open-job (seed): the UI replaces the Apply
    // button with the Applied state so a duplicate cannot even be attempted.
    await waitForApp(page, "/jobs/e2e-open-job");
    await expect(page.getByText(/Applied/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: /^Apply now$/i })).toHaveCount(0);
    // Defense in depth: a second API submission is still rejected 409.
    // The real create endpoint is POST /api/jobs/:id/apply (there is no
    // POST /api/applications route - verified against the API; this spec
    // previously drifted to the wrong path).
    const res = await page.request.post(`http://localhost:8787/api/jobs/${await jobIdOfOpenJob(page)}/apply`, {
      headers: { Authorization: `Bearer mock:${E2E_USERS.candidate}`, "Content-Type": "application/json" },
      // resumeAsset omitted on purpose: the server falls back to the
      // candidate's profile resume (Eve has one seeded).
      data: { coverNote: "Duplicate attempt from the e2e suite, long enough to pass validation." },
    });
    expect(res.status()).toBe(409);
    const body = (await res.json()) as { error?: { message?: string } };
    expect(body.error?.message ?? "").toMatch(/already/i);
  });

  test("My Applications list + detail timeline hides employer notes", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.candidate);
    await waitForApp(page, "/candidate/applications");
    await expect(page.getByText("E2E Open Job").first()).toBeVisible();
    // Detail page
    await page.getByRole("link", { name: /E2E Open Job/ }).first().click();
    await expect(page).toHaveURL(/\/candidate\/applications\//);
    // Timeline: seeded submitted -> shortlisted history.
    await expect(page.getByText(/shortlisted/i).first()).toBeVisible({ timeout: 10_000 });
    // Employer notes are NEVER visible to candidates (6A privacy rule).
    await expect(page.getByText(/SEED INTERNAL NOTE/i)).toHaveCount(0);
  });

  test("resume open flow uses a popup-blocker-safe tab (Cloudinary mocked)", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.candidate);
    await waitForApp(page, "/candidate/profile");
    await expect(page.getByText(/Private resume: eve-cv.pdf/i)).toBeVisible();
    const popupPromise = page.waitForEvent("popup", { timeout: 15_000 });
    await page.getByRole("button", { name: /Open resume/i }).click();
    const popup = await popupPromise;
    // The intercepted Cloudinary download endpoint serves the stub (NOTE:
    // the download endpoint may download the file instead of rendering it
    // inline - documented in the README).
    await expect(popup).toHaveURL(/api\.cloudinary\.com.*download/, { timeout: 10_000 });
  });

  test("onboarding gate for a role-less user", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.roleless);
    await waitForApp(page, "/candidate");
    // ProtectedRoute sends a role-less user to onboarding, not the dashboard.
    await expect(page).toHaveURL(/\/onboarding/, { timeout: 10_000 });
  });

  test("wrong-role navigation: candidate is sent to their own dashboard", async ({ page }) => {
    installCloudinaryMocks(page);
    mockUser(page, E2E_USERS.candidate);
    await page.goto("/employer");
    await expect(page).toHaveURL(/\/candidate/, { timeout: 10_000 });
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/candidate/, { timeout: 10_000 });
  });
});

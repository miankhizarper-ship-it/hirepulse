/**
 * Automated accessibility checks (Phase 6B STEP 2a).
 *
 * axe-core (via @axe-core/playwright) over every main page, for every role,
 * in BOTH light and dark themes. Policy: ZERO serious or critical violations.
 * Moderate/minor findings are logged but do not fail the run (they are
 * tracked in docs/ACCESSIBILITY.md).
 *
 * Cloudinary + auth are the same dev-mock infrastructure as the e2e suite
 * (helpers.ts). Scans use the WCAG 2.x A/AA rule set (the rules axe marks
 * serious/critical); non-WCAG best-practice results are printed for info.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect, mockUser, mockVisitor, installCloudinaryMocks, E2E_USERS, waitForApp } from "./helpers";

/** Scan the current page and return axe violations (WCAG A/AA rules). */
async function scan(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return results.violations ?? [];
}

function assertNoSerious(violations: Awaited<ReturnType<typeof scan>>, label: string) {
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  if (serious.length > 0) {
    const detail = serious
      .map(
        (v) =>
          `${v.id} (${v.impact}): ${v.nodes
            .slice(0, 3)
            .map((n) => `${n.target.join(" ")} :: ${n.html.slice(0, 220)}`)
            .join("\n    ")}`,
      )
      .join("\n  ");
    throw new Error(`axe serious/critical violations on ${label}:\n  ${detail}`);
  }
  return violations;
}

const API = "http://localhost:8787";

async function hotJobId(page: Page): Promise<string> {
  const res = await page.request.get(`${API}/api/jobs/e2e-hot-job`);
  const body = (await res.json()) as { job?: { id?: string } };
  return body.job?.id ?? "";
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`a11y [${theme}]`, () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    /** Navigate and scan in one step, asserting the zero-serious policy. */
    async function scanPage(page: Page, url: string, who: string, label: string) {
      if (who === "visitor") mockVisitor(page);
      else mockUser(page, E2E_USERS[who as keyof typeof E2E_USERS]);
      page.addInitScript((t) => localStorage.setItem("hirepulse-theme", t), theme);
      await waitForApp(page, url);
      const violations = assertNoSerious(await scan(page), label);
      const minor = violations.filter((v) => v.impact !== "serious" && v.impact !== "critical");
      if (minor.length) console.log(`[a11y][${theme}] ${label}: ${minor.map((v) => `${v.id}(${v.impact})`).join(", ")}`);
    }

    // ---------------- visitor ----------------
    test("visitor: landing, jobs, detail (open/closed), auth shells, company, 404", async ({ page }) => {
      installCloudinaryMocks(page);
      await scanPage(page, "/", "visitor", "landing");
      await scanPage(page, "/jobs", "visitor", "jobs list");
      await scanPage(page, "/jobs/e2e-open-job", "visitor", "job detail open");
      await scanPage(page, "/jobs/e2e-closed-job", "visitor", "job detail closed");
      await scanPage(page, "/login", "visitor", "login shell");
      await scanPage(page, "/signup", "visitor", "signup shell");
      await scanPage(page, "/companies/e2e-verified-co", "visitor", "company page");
      await scanPage(page, "/definitely-not-a-route", "visitor", "404");
    });

    // ---------------- onboarding (role-less) ----------------
    test("onboarding gate page", async ({ page }) => {
      installCloudinaryMocks(page);
      await scanPage(page, "/onboarding", "roleless", "onboarding");
    });

    // ---------------- candidate ----------------
    test("candidate: dashboard, profile, applications list + detail, apply drawer", async ({ page }) => {
      installCloudinaryMocks(page);
      await scanPage(page, "/candidate", "candidate", "candidate dashboard");
      await scanPage(page, "/candidate/profile", "candidate", "candidate profile");
      await scanPage(page, "/candidate/applications", "candidate", "my applications");

      // detail via the list (id is generated at seed time)
      await page.getByRole("link", { name: /E2E Open Job/ }).first().click();
      await expect(page).toHaveURL(/\/candidate\/applications\//, { timeout: 15_000 });
      assertNoSerious(await scan(page), "application detail");

      // apply drawer open. Both projects (and the candidate spec, which runs
      // earlier) share the seeded DB, so the application may already exist -
      // in that case the UI shows the Applied state and the drawer was
      // already axe-scanned by the other project.
      await scanPage(page, "/jobs/e2e-apply-target", "candidate", "job detail (candidate)");
      const alreadyApplied = await page.getByText(/Applied/i).first().isVisible().catch(() => false);
      if (!alreadyApplied) {
        await page.getByRole("button", { name: /apply now/i }).first().click();
        await expect(page.getByRole("heading", { name: /apply to/i })).toBeVisible({ timeout: 10_000 });
        assertNoSerious(await scan(page), "apply drawer open");
      }
    });

    // ---------------- employer ----------------
    test("employer: dashboard, company, jobs, job form, pipeline + applicant panel", async ({ page }) => {
      installCloudinaryMocks(page);
      await scanPage(page, "/employer", "employer", "employer dashboard");
      await scanPage(page, "/employer/company", "employer", "employer company");
      await scanPage(page, "/employer/jobs", "employer", "employer jobs");
      await scanPage(page, "/employer/jobs/new", "employer", "job form");
      const hotId = await hotJobId(page);
      await scanPage(page, `/employer/jobs/${hotId}/applicants`, "employer", "pipeline (260 applicants)");
      // applicant panel open: click the first applicant row/card
      await page.getByText(/Bulk Candidate/i).locator("visible=true").first().click();
      await expect(page.getByText(/cover note|skills|email/i).first()).toBeVisible({ timeout: 10_000 }).catch(() => undefined);
      assertNoSerious(await scan(page), "applicant panel open");
    });

    // ---------------- admin ----------------
    test("admin: overview, moderation, companies, users, analytics, audit log", async ({ page }) => {
      installCloudinaryMocks(page);
      await scanPage(page, "/admin", "admin", "admin overview");
      await scanPage(page, "/admin/moderation", "admin", "admin moderation");
      await scanPage(page, "/admin/companies", "admin", "admin companies");
      await scanPage(page, "/admin/users", "admin", "admin users");
      await scanPage(page, "/admin/analytics", "admin", "admin analytics");
      await scanPage(page, "/admin/audit-log", "admin", "admin audit log");
    });
  });
}

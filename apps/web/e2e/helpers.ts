/**
 * Shared e2e helpers (Phase 6B STEP 3).
 *
 * Cloudinary policy: NOTHING in this suite talks to Cloudinary. Uploads and
 * signed resume delivery are simulated:
 *  - API calls that would return upload signatures / resume links still hit
 *    the local API (signature math is local, no network needed);
 *  - the resulting Cloudinary HTTP fetches (api.cloudinary.com uploads,
 *    res.cloudinary.com downloads) are intercepted and fulfilled with stubs.
 */
import { test as base, expect, type Page, type Locator, type APIRequestContext } from "@playwright/test";

/** Switch the dev mock-auth user (see src/dev/clerkMock.tsx localStorage override). */
export function mockUser(page: Page, clerkId: string): void {
  page.addInitScript((user) => {
    localStorage.setItem("hp_mock_user", user);
  }, clerkId);
}

/** Signed-out visitor: the dev mock reports isSignedIn=false (no token). */
export function mockVisitor(page: Page): void {
  page.addInitScript(() => {
    localStorage.setItem("hp_mock_user", "anonymous");
  });
}

/**
 * Install Cloudinary + third-party network mocks on a context/page.
 * MUST be called before any navigation. Returns nothing; routes persist.
 */
export function installCloudinaryMocks(page: Page): void {
  // Signed resume link target: fulfill with a tiny valid PDF (the "download
  // endpoint may download instead of rendering inline" caveat is documented).
  page.route("**://res.cloudinary.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/pdf",
      headers: { "Content-Disposition": 'attachment; filename="eve-cv.pdf"' },
      body: Buffer.from("%PDF-1.4\n% e2e stub resume\n1 0 obj<</Type/Catalog>>endobj\ntrailer<<>>\n%%EOF"),
    }),
  );
  // Direct browser -> Cloudinary upload endpoint: return a minimal upload
  // result shaped like the real API response.
  page.route("**://api.cloudinary.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        public_id: "hirepulse/e2e/uploads/stub-resume",
        secure_url: "https://res.cloudinary.com/e2estub/raw/authenticated/stub-resume.pdf",
        bytes: 2048,
        format: "pdf",
        resource_type: "raw",
      }),
    }),
  );
}

export const ANONYMOUS = "anonymous";
export const E2E_USERS = {
  candidate: "e2e_candidate",
  candidate2: "e2e_candidate2",
  roleless: "e2e_roleless",
  employer: "e2e_employer",
  employerUnverified: "e2e_employer_unverified",
  employerSuspended: "e2e_employer_suspended",
  admin: "e2e_admin",
  admin2: "e2e_admin2",
} as const;

export type E2EUserId = keyof typeof E2E_USERS;

/** Authenticated API call using the dev mock token (API-side, no browser). */
export function apiAuthHeaders(clerkId: string): Record<string, string> {
  return { Authorization: `Bearer mock:${clerkId}`, "Content-Type": "application/json" };
}

export async function apiGet(request: APIRequestContext, path: string, clerkId: string): Promise<{ status: number; body: unknown }> {
  const res = await request.get(path, { headers: apiAuthHeaders(clerkId), failOnStatusCode: false });
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function apiPost(request: APIRequestContext, path: string, clerkId: string, data?: unknown): Promise<{ status: number; body: unknown }> {
  const res = await request.post(path, { headers: apiAuthHeaders(clerkId), data, failOnStatusCode: false });
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function apiPatch(request: APIRequestContext, path: string, clerkId: string, data?: unknown): Promise<{ status: number; body: unknown }> {
  const res = await request.patch(path, { headers: apiAuthHeaders(clerkId), data, failOnStatusCode: false });
  return { status: res.status(), body: await res.json().catch(() => null) };
}

/** Base test with auto-mocked Cloudinary routes on a fresh page. */
export const test = base.extend({});
test.use({ colorScheme: null });

export { expect };

/**
 * The app's toast region. Toasts auto-dismiss after ~4.5 s and the container
 * is the ONLY role="region" named "Notifications" on every page, so assertions
 * must scope through this helper instead of bare [aria-live] selectors (other
 * elements use aria-live too, e.g. inline status counters).
 */
export function toastRegion(page: Page): Locator {
  return page.getByRole("region", { name: "Notifications" });
}

export async function gotoAndWait(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

/** Wait until the page's main content heading is rendered (auth gate settled). */
export async function waitForApp(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("h1", { timeout: 15_000 });
}

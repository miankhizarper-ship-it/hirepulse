/**
 * Playwright configuration (Phase 6B STEP 3).
 *
 * Stack under test:
 *  - API: `wrangler dev` on :8787, forced onto the dedicated e2e database
 *    (hirepulse_e2e) and dev mock-auth via --var overrides (the dev DB and
 *    any developer .dev.vars are never touched).
 *  - Web: Vite dev server on :5173 with VITE_MOCK_CLERK=1 (the dev mock-auth
 *    path; a production build cannot serve the mock, by design).
 *
 * No arbitrary sleeps: auto-waiting + explicit conditions only.
 * Traces + screenshots are retained on failure (trace: retain-on-failure).
 * Retries are 0 by policy: flakiness must be fixed, not papered over.
 */
import { defineConfig, devices } from "@playwright/test";

const API_PORT = 8787;
const WEB_PORT = 5173;
const API_URL = `http://localhost:${API_PORT}`;
const WEB_URL = `http://localhost:${WEB_PORT}`;

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1, // shared seeded DB; serial by design (see e2e/README note in TESTING.md)
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
  },
  projects: [
    // Each browser project starts with e2e/0-reset-db.spec.ts (alphabetically
    // first file in the project): it re-seeds the dedicated e2e database so
    // the project always runs against pristine fixtures. A dedicated "reset"
    // setup project would NOT work here: Playwright executes the two
    // independent setup projects (and their dependents) in listed order, so
    // the second reset would fire before the first project's tests, and the
    // second project would inherit the first project's mutations.
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command: `cd ../.. && npm run dev -w apps/api -- --var MONGODB_URI:mongodb://localhost:27017 --var MOCK_CLERK_AUTH:1 --var MONGO_DB_NAME:hirepulse_e2e --var CLERK_SECRET_KEY:sk_test_local_placeholder --var CLERK_WEBHOOK_SECRET:whsec_e2e_placeholder --var CLOUDINARY_CLOUD_NAME:e2e-cloud --var CLOUDINARY_API_KEY:123456789012345 --var CLOUDINARY_API_SECRET:e2e_cloudinary_secret_placeholder --var CLOUDINARY_UPLOAD_PRESET:hirepulse_resume_e2e --var WEB_ORIGIN:http://localhost:${WEB_PORT}`,
      url: `${API_URL}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 90_000,
    },
    {
      command: `VITE_MOCK_CLERK=1 VITE_CLERK_PUBLISHABLE_KEY=pk_test_e2e_placeholder npm run dev -- --port ${WEB_PORT} --strictPort`,
      url: WEB_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});

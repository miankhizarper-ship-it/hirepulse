/**
 * Per-project database reset (Phase 6B STEP 3).
 *
 * The desktop and mobile projects run the SAME flows against the SAME API
 * process and database. The desktop project mutates fixture state (approves
 * jobs, submits applications, moves pipeline stages), so the mobile project
 * must start from pristine fixtures or it hits duplicate-apply 409s and
 * shifted stage counts.
 *
 * This file runs as the first test of each project via the "reset" setup
 * projects declared in playwright.config.ts (dependencies). It contains no
 * browser assertions, so no browser is launched; it simply re-seeds the
 * dedicated e2e database with the exact fixtures from global-setup.ts.
 */
import { test } from "./helpers";
import { resetAndSeedE2eDb } from "./global-setup";

test("reset e2e database to pristine fixtures", async () => {
  await resetAndSeedE2eDb();
});

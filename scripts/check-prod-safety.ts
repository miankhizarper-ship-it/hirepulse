/**
 * Production-safety CLI (Phase 7A-1). Thin wrapper over scripts/
 * prod-safety-lib.ts so the test suite shares the exact same checks.
 *
 * Usage:
 *   npm run check:prod-safety
 *   npm run check:prod-safety -- --strict-env staging|production
 *
 * Strict mode is used by the deploy wrappers and fails while the target
 * environment still has placeholder values, a missing web .env file, or a
 * dist that was not built for it. Exit code 1 on any failure.
 */
import { runProdSafetyChecks, type DeployEnv } from "./prod-safety-lib";
import { join } from "node:path";

const args = process.argv.slice(2);
let strictEnv: DeployEnv | undefined;
let strictScope: "api" | "web" = "web";
let root = join(import.meta.dirname, "..");

for (let i = 0; i < args.length; i++) {
  const arg = args[i]!;
  if (arg === "--strict-env") {
    const value = args[i + 1];
    if (value !== "staging" && value !== "production") {
      console.error("--strict-env requires 'staging' or 'production'");
      process.exit(2);
    }
    strictEnv = value;
    i++;
  } else if (arg === "--scope") {
    const value = args[i + 1];
    if (value !== "api" && value !== "web") {
      console.error("--scope requires 'api' or 'web'");
      process.exit(2);
    }
    strictScope = value;
    i++;
  } else if (arg === "--root") {
    root = args[i + 1]!;
    i++;
  } else {
    console.error(`unknown argument: ${arg}`);
    console.error("usage: check-prod-safety [--strict-env staging|production] [--scope api|web] [--root <dir>]");
    process.exit(2);
  }
}

const { failures, passes } = runProdSafetyChecks({ root, strictEnv, strictScope });
for (const p of passes) console.log(`ok:   ${p}`);
for (const f of failures) console.error(`FAIL: ${f}`);

if (failures.length > 0) {
  console.error(`\ncheck:prod-safety FAILED with ${failures.length} problem(s).`);
  process.exit(1);
}
console.log("\ncheck:prod-safety passed.");

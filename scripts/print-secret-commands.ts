/**
 * Secrets setup helper (Phase 7A-1 STEP 3).
 *
 * PRINTS the exact `wrangler secret put ... --env ...` commands for each
 * deployable environment. It NEVER accepts secret values as CLI arguments
 * (any argument is refused), never writes secrets to disk, and never echoes
 * values back - you run the printed commands yourself and paste the values
 * interactively when wrangler prompts.
 *
 * Usage: npm run secrets:print
 */
const SECRET_NAMES = [
  "MONGODB_URI",
  "CLERK_SECRET_KEY",
  "CLERK_WEBHOOK_SECRET",
  "CLOUDINARY_API_SECRET",
  "SENTRY_DSN (optional - only if/when error reporting is wired up)",
];

const OPTIONAL = new Set(["SENTRY_DSN (optional - only if/when error reporting is wired up)"]);

if (process.argv.length > 2) {
  console.error("refused: this command takes no arguments and never accepts secret values");
  console.error("usage: npm run secrets:print");
  process.exit(2);
}

console.log(`HirePulse Worker secrets - run these commands from the repo root
(they are executed inside apps/api by npm, or cd apps/api and drop the "-w").

Secrets are environment-scoped: setting a secret for one environment does
NOT set it for the other. Values are entered interactively at the prompt -
they are not stored by this script, not passed on any command line, and
never written to disk or logs.
`);

for (const envName of ["staging", "production"]) {
  console.log(`── ${envName} ─────────────────────────────────────────────`);
  for (const name of SECRET_NAMES) {
    const flag = OPTIONAL.has(name) ? "# optional" : "";
    console.log(`  cd apps/api && npx wrangler secret put ${name.split(" ")[0]} --env ${envName}   ${flag}`);
  }
  console.log("");
}

console.log(`After setting secrets for an environment, verify the environment is
fully configured before deploying:

  npm run check:prod-safety -- --strict-env staging --scope api
  npm run check:prod-safety -- --strict-env production --scope api

See docs/ENVIRONMENTS.md for what each secret must contain.`);

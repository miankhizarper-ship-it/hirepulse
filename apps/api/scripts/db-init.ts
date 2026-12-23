/**
 * db:init - idempotent database initialization for staging/production
 * (Phase 7A-2 STEP 2). Deploy-time equivalent of `npm run init-indexes`,
 * with dry-run as the default and hard guards.
 *
 *   npm run db:init -- --env staging                          # DRY-RUN (default)
 *   npm run db:init -- --env staging --apply
 *   npm run db:init -- --env production --apply --yes-production
 *   npm run db:init -- --env production --apply --yes-production --confirm-db hirepulse
 *
 * Guarantees:
 *  - MONGODB_URI comes ONLY from the local shell environment variable. It is
 *    never accepted as a CLI argument, never read from files, never logged.
 *  - The database name comes from apps/api/wrangler.jsonc
 *    (env.<name>.vars.MONGO_DB_NAME). A database name embedded in the URI
 *    must match it.
 *  - localhost URIs are refused in staging/production mode.
 *  - Default is a DRY-RUN: prints the plan (indexes to create/drop/recreate,
 *    migration document counts) and mutates NOTHING.
 *  - --apply executes; production additionally requires --yes-production and
 *    typing the database name (or --confirm-db <name>).
 *  - NEVER seeds data. Seed scripts are dev-only and separately guarded.
 */
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { MongoClient } from "mongodb";
import {
  DbGuardError,
  checkProductionConfirm,
  describeTarget,
  resolveDbTarget,
  type DbEnv,
} from "./lib/db-guard";
import { INDEX_SPECS, LEGACY_DROPS, ensureIndexes, listExistingIndexes, planIndexes } from "./init-indexes";
import { planMigration, applyMigration } from "./lib/phase5-migration";
import { readWranglerEnv } from "../../../scripts/prod-safety-lib";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function parseArgs(argv: string[]): {
  envName?: string;
  apply: boolean;
  yesProduction: boolean;
  confirmDb?: string;
} {
  const out: { envName?: string; apply: boolean; yesProduction: boolean; confirmDb?: string } = {
    apply: false,
    yesProduction: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--env") out.envName = argv[++i];
    else if (a === "--apply") out.apply = true;
    else if (a === "--yes-production") out.yesProduction = true;
    else if (a === "--confirm-db") out.confirmDb = argv[++i];
    else if (a === "--help" || a === "-h") {
      console.log(
        "usage: npm run db:init -- --env <staging|production> [--apply] [--yes-production] [--confirm-db <name>]",
      );
      process.exit(0);
    }
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.envName !== "staging" && args.envName !== "production") {
    console.error("usage: npm run db:init -- --env <staging|production> [--apply] [--yes-production] [--confirm-db <name>]");
    process.exit(2);
  }
  const envName: DbEnv = args.envName;

  // Database name comes from the wrangler env config - never from the URI.
  const { envSection } = readWranglerEnv(ROOT, envName);
  const vars = (envSection as { vars?: Record<string, string> }).vars ?? {};
  const configDbName = vars["MONGO_DB_NAME"];
  if (!configDbName) {
    console.error(`wrangler env.${envName} has no MONGO_DB_NAME var - fix apps/api/wrangler.jsonc first.`);
    process.exit(2);
  }

  // Guard: URI only from the shell env; no localhost; db-name consistency.
  let target;
  try {
    target = resolveDbTarget(envName, process.env.MONGODB_URI, configDbName);
  } catch (err) {
    if (err instanceof DbGuardError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  console.log(`db:init - environment: ${envName}`);
  console.log(`target (credentials masked): ${describeTarget(target.info, target.dbName)}`);
  if (!target.info.hasCredentials) {
    console.error("Refusing: the URI carries no credentials - double-check MONGODB_URI (value not printed).");
    process.exit(1);
  }

  const client = new MongoClient(process.env.MONGODB_URI!, {
    serverSelectionTimeoutMS: 8_000,
    maxPoolSize: 2,
    appName: "hirepulse-db-init",
  });

  try {
    console.log("connecting...");
    await client.connect();
    const db = client.db(target.dbName);
    console.log(`connected (database: ${target.dbName}).`);

    // --- index plan (read-only) ---
    const existing = await listExistingIndexes(db);
    const plan = planIndexes(existing);
    console.log("\n--- INDEX PLAN ---");
    console.log(`indexes already correct : ${plan.unchanged.length}`);
    for (const line of plan.unchanged) console.log(`  unchanged  ${line}`);
    console.log(`would CREATE           : ${plan.wouldCreate.length}`);
    for (const line of plan.wouldCreate) console.log(`  create     ${line}`);
    console.log(`would DROP (legacy)    : ${plan.wouldDrop.length}`);
    for (const line of plan.wouldDrop) console.log(`  drop       ${line}`);
    console.log(`DIFFERENT definition   : ${plan.wouldRecreateDifferentDefinition.length}`);
    for (const line of plan.wouldRecreateDifferentDefinition) console.log(`  recreate   ${line}`);
    console.log(`(total spec entries: ${INDEX_SPECS.length}, legacy drops: ${LEGACY_DROPS.length})`);

    // --- migration plan (read-only counts) ---
    const migPlan = await planMigration(db);
    console.log("\n--- PHASE-5 MIGRATION PLAN ---");
    console.log(`companies missing moderation/verification fields : ${migPlan.companiesMissingFields} would be backfilled`);
    console.log(`jobs missing moderation fields                   : ${migPlan.jobsMissingFields} would be backfilled`);
    console.log(`suspended companies (their jobs get companySuspended=true): ${migPlan.suspendedCompanies}`);

    if (!args.apply) {
      console.log("\nDRY-RUN: nothing was written. Re-run with --apply to execute.");
      return;
    }

    // --- confirmation for production ---
    if (envName === "production") {
      const confirm = checkProductionConfirm({
        dbName: target.dbName,
        yesProduction: args.yesProduction,
        confirmDb: args.confirmDb,
        stdinIsTty: stdin.isTTY ?? false,
      });
      if (!confirm.ok) {
        console.error(confirm.reason);
        process.exit(1);
      }
      if (confirm.needsPrompt) {
        const rl = createInterface({ input: stdin, output: stdout });
        const answer = await rl.question(`Type the production database name to confirm (${target.dbName}): `);
        rl.close();
        if (answer.trim() !== target.dbName) {
          console.error(`Refusing: typed name "${answer.trim()}" does not match "${target.dbName}".`);
          process.exit(1);
        }
      }
    }

    // --- apply ---
    console.log("\nAPPLY: creating indexes (idempotent)...");
    const created = await ensureIndexes(db);
    for (const line of created) console.log(`  ensured  ${line}`);

    console.log("APPLY: running phase-5 migration (idempotent backfills)...");
    const applied = await applyMigration(db);
    console.log(`  companies backfilled: ${applied.companiesUpdated}`);
    console.log(`  jobs backfilled     : ${applied.jobsUpdated}`);

    console.log("\ndb:init complete. NO seed data was written (seeding is dev-only by design).");
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  if (err instanceof DbGuardError) {
    console.error(err.message);
    process.exit(1);
  }
  console.error(err);
  process.exit(1);
});

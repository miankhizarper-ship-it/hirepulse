/**
 * Local dry-run demonstration of the db:init planner (Phase 7A-2 STEP 6).
 *
 * The production CLI (db-init.ts) refuses localhost in staging/production
 * mode - by design - so this script runs the SAME plan functions
 * (listExistingIndexes + planIndexes + planMigration from db-init's code
 * path) against a LOCAL, dev-guarded database (localhost URI + a db name
 * containing "dev") to show the real dry-run output. It mutates nothing:
 * it only lists indexes and counts documents.
 *
 *   node node_modules/tsx/dist/cli.mjs apps/api/scripts/db-plan-local.ts
 *     (env: MONGODB_URI, MONGO_DB_NAME - defaults mongodb://localhost:27017 / hirepulse_dev)
 */
import { MongoClient } from "mongodb";
import { assertDevDatabase, DbGuardError, describeTarget, parseMongoUri } from "./lib/db-guard";
import { listExistingIndexes, planIndexes, INDEX_SPECS, LEGACY_DROPS } from "./init-indexes";
import { planMigration } from "./lib/phase5-migration";

const uri = process.env.MONGODB_URI ?? "mongodb://localhost:27017";
const dbName = process.env.MONGO_DB_NAME ?? "hirepulse_dev";

try {
  assertDevDatabase(uri, dbName);
} catch (err) {
  if (err instanceof DbGuardError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

console.log("db:init dry-run (LOCAL SIMULATION of the staging/production planner)");
console.log(`target (credentials masked): ${describeTarget(parseMongoUri(uri), dbName)}`);

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8_000 });
try {
  await client.connect();
  const db = client.db(dbName);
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

  const migPlan = await planMigration(db);
  console.log("\n--- PHASE-5 MIGRATION PLAN ---");
  console.log(`companies missing moderation/verification fields : ${migPlan.companiesMissingFields} would be backfilled`);
  console.log(`jobs missing moderation fields                   : ${migPlan.jobsMissingFields} would be backfilled`);
  console.log(`suspended companies (their jobs get companySuspended=true): ${migPlan.suspendedCompanies}`);
  console.log("\nDRY-RUN: nothing was written. (In staging/production the same plan");
  console.log("comes from `npm run db:init -- --env <name>` against Atlas.)");
} finally {
  await client.close();
}
process.exit(0);

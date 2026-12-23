/**
 * Phase 5 migration (manual, idempotent, dev/ops tool) - standalone entry.
 * Phase 7A-2: the logic lives in scripts/lib/phase5-migration.ts so db:init
 * can PLAN it (dry-run counts) before applying; this script applies directly.
 *
 * Prefer the gated path for real environments:
 *   npm run db:init -- --env staging --apply
 * This standalone script is for local/dev databases (guarded) only.
 */
import { MongoClient, type Db } from "mongodb";
import { assertDevDatabase, DbGuardError, parseMongoUri } from "./lib/db-guard";
import { applyMigration } from "./lib/phase5-migration";

const uri = process.env.MONGODB_URI ?? "mongodb://localhost:27017";
const dbName = process.env.MONGO_DB_NAME ?? "hirepulse_dev";

// DEV-ONLY guard: never against a hosted host or a non-dev database name.
try {
  assertDevDatabase(uri, dbName);
} catch (err) {
  if (err instanceof DbGuardError) {
    console.error(err.message);
    console.error("For staging/production use: npm run db:init -- --env <staging|production> --apply");
    process.exit(1);
  }
  throw err;
}

const client = new MongoClient(uri);
try {
  await client.connect();
  const db: Db = client.db(dbName);
  const applied = await applyMigration(db);
  console.log(`companies backfilled: ${applied.companiesUpdated}`);
  console.log(`jobs backfilled     : ${applied.jobsUpdated}`);
  console.log(`Migration phase5 complete on ${parseMongoUri(uri).masked} (db: ${dbName}).`);
} finally {
  await client.close();
}
process.exit(0);

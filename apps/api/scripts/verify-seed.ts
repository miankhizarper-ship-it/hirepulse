/**
 * One-off verification of the Phase 4 seed data.
 * DEV-ONLY (Phase 7A-2): guarded to a localhost URI and a database name
 * containing dev/test/e2e/scale, like the seeders it verifies.
 */
import { MongoClient } from "mongodb";
import { assertDevDatabase, DbGuardError } from "./lib/db-guard";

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

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8_000 });
try {
  await client.connect();
  const db = client.db(dbName);
  const apps = await db.collection("applications").find({ companyName: "Demo Co" }).toArray();
  const eventIds = apps.map((d) => String(d._id));
  const events = await db.collection("application_events").countDocuments({ applicationId: { $in: eventIds } });
  const company = await db.collection("companies").findOne({ slug: "demo-co" });
  const employer = await db.collection("users").findOne({ clerkId: "user_seed_employer" });
  console.log(
    JSON.stringify(
      {
        demoApps: apps.length,
        stages: apps.reduce<Record<string, number>>((acc, a) => ({ ...acc, [a.stage]: (acc[a.stage] ?? 0) + 1 }), {}),
        events,
        companyOwnerMatchesEmployer: String(company?.ownerId) === employer?.clerkId,
      },
      null,
      2,
    ),
  );
} finally {
  await client.close();
}
process.exit(0);

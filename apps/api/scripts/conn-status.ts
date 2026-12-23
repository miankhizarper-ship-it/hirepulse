/**
 * One-off connection watcher for Phase 5 STEP 1c.
 * Prints serverStatus().connections (current/active/available) once, or in a
 * poll loop with --watch <seconds>. Baseline -> peak -> baseline evidence.
 */
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI ?? "mongodb://localhost:27017";
const watchSeconds = (() => {
  const i = process.argv.indexOf("--watch");
  return i > -1 ? Number(process.argv[i + 1]) : 0;
})();

const client = new MongoClient(uri);
await client.connect();
const admin = client.db().admin();

async function sample(): Promise<{ current: number; active: number; available: number; totalCreated: number }> {
  const status = (await admin.command({ serverStatus: 1 })) as {
    connections: { current: number; active: number; available: number; totalCreated: number };
  };
  return status.connections;
}

if (!watchSeconds) {
  console.log(JSON.stringify(await sample()));
} else {
  let peak = 0;
  const end = Date.now() + watchSeconds * 1000;
  while (Date.now() < end) {
    const c = await sample();
    peak = Math.max(peak, c.current);
    console.log(`${new Date().toISOString()} current=${c.current} active=${c.active} totalCreated=${c.totalCreated}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log(`PEAK current=${peak}`);
}
await client.close();

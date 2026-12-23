/** One-off: explain() of the main public jobs list query after the Phase 5 index change. */
import { MongoClient } from "mongodb";

const db = new MongoClient(process.env.MONGODB_URI ?? "mongodb://localhost:27017").db(
  process.env.MONGO_DB_NAME ?? "hirepulse",
);
const result = await db
  .collection("jobs")
  .find({
    moderationStatus: "approved",
    status: "open",
    companySuspended: false,
  })
  .sort({ createdAt: -1 })
  .limit(12)
  .explain("queryPlanner");

const qp = (result as unknown as { queryPlanner: { winningPlan: Record<string, unknown> } }).queryPlanner.winningPlan;
function findStage(plan: Record<string, unknown>, name: string): Record<string, unknown> | null {
  if (plan.stage === name) return plan;
  for (const key of ["inputStage", "thenStage", "elseStage"]) {
    if (plan[key] && typeof plan[key] === "object") {
      const found = findStage(plan[key] as Record<string, unknown>, name);
      if (found) return found;
    }
  }
  if (Array.isArray(plan.shards)) {
    for (const shard of plan.shards as Array<Record<string, unknown>>) {
      const found = findStage(shard.winningPlan as Record<string, unknown>, name);
      if (found) return found;
    }
  }
  return null;
}
const ixScan = findStage(qp, "IXSCAN");
const collScan = findStage(qp, "COLLSCAN");
console.log("winningPlan stage:", qp.stage);
console.log("index scan:", ixScan ? JSON.stringify(ixScan.indexName ?? ixScan) : "NONE");
console.log("collection scan:", collScan ? "PRESENT (BAD)" : "none");

// The planner picks whichever index it estimates cheapest; show that the
// Phase 5 index is also usable for the same query (hinted):
const hinted = await db
  .collection("jobs")
  .find({ moderationStatus: "approved", status: "open", companySuspended: false })
  .sort({ createdAt: -1 })
  .limit(12)
  .hint("jobs_public_list")
  .explain("queryPlanner");
const qp2 = (hinted as unknown as { queryPlanner: { winningPlan: Record<string, unknown> } }).queryPlanner.winningPlan;
const ix2 = findStage(qp2, "IXSCAN");
console.log("hinted index scan:", ix2 ? String(ix2.indexName) : "NONE");
console.log("hinted collection scan:", findStage(qp2, "COLLSCAN") ? "PRESENT" : "none");
process.exit(0);

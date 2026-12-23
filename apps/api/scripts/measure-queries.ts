/**
 * Scale measurement harness (Phase 6B STEP 1b).
 *
 * Runs explain("executionStats") + wall-clock timings for every major query
 * the API performs, against the scale dataset (hirepulse_scale, see
 * scripts/seed-scale.ts). For each query reports: index used,
 * totalDocsExamined vs nReturned, executionTimeMillis (DB time) and median
 * wall-clock over 3 driver round-trips.
 *
 * Flags (printed per row and in the verdict): COLLSCAN, docsExamined/nReturned
 * ratio > 10, in-memory sort (SORT stage without an index-backed sort), DB
 * time > 100 ms.
 *
 * Usage: MONGODB_URI=mongodb://localhost:27017 npm run measure
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MongoClient } from "mongodb";

async function readDevVars(): Promise<Record<string, string>> {
  try {
    const raw = await readFile(join(dirname(fileURLToPath(import.meta.url)), "../.dev.vars"), "utf8");
    const vars: Record<string, string> = {};
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
      if (m?.[1] && !line.trimStart().startsWith("#")) vars[m[1]] = m[2] ?? "";
    }
    return vars;
  } catch {
    return {};
  }
}

interface Row {
  name: string;
  index: string;
  examined: number;
  returned: number;
  dbMs: number;
  wallMs: number;
  flags: string[];
}

const rows: Row[] = [];

/** Recursively find index names + problem stages in a winning plan tree. */
function analyzePlan(plan: Record<string, unknown> | undefined | null): { indexes: Set<string>; stages: Set<string> } {
  const indexes = new Set<string>();
  const stages = new Set<string>();
  function walk(node: Record<string, unknown> | null | undefined): void {
    if (!node || typeof node !== "object") return;
    if (typeof node.stage === "string") stages.add(node.stage);
    if (typeof node.indexName === "string") indexes.add(node.indexName);
    for (const key of ["inputStage", "then", "else"]) {
      if (node[key] && typeof node[key] === "object") walk(node[key] as Record<string, unknown>);
    }
    if (Array.isArray(node.stages)) for (const s of node.stages) walk(s as Record<string, unknown>);
    if (node.shards) {
      for (const shard of Object.values(node.shards as Record<string, unknown>)) {
        const w = (shard as Record<string, unknown>).winningPlan;
        if (w) walk(w as Record<string, unknown>);
      }
    }
  }
  walk(plan);
  return { indexes, stages };
}

function printRow(r: Row): void {
  const flagStr = r.flags.length ? `  FLAG: ${r.flags.join("; ")}` : "";
  console.log(
    `${r.name.padEnd(38)} | ${r.index.padEnd(34)} | examined ${String(r.examined).padStart(7)} | returned ${String(r.returned).padStart(6)} | db ${String(r.dbMs).padStart(5)} ms | wall ${r.wallMs.toFixed(1).padStart(6)} ms${flagStr}`,
  );
}

async function measureFind(
  db: import("mongodb").Db,
  name: string,
  coll: string,
  op: Record<string, unknown>,
  run: (c: import("mongodb").Collection) => Promise<unknown>,
): Promise<void> {
  const res = await db.command({ explain: { [coll === "jobs" ? "find" : "find"]: coll, ...op }, verbosity: "executionStats" });
  const stats = res.executionStats ?? {};
  const { indexes, stages } = analyzePlan(res.queryPlanner?.winningPlan);
  const index = indexes.size ? [...indexes].join("+") : stages.has("COLLSCAN") ? "COLLSCAN" : "n/a";
  // wall-clock: 3 real executions, take the median.
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    const c = db.collection(coll);
    const t0 = performance.now();
    await run(c);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const examined = stats.totalDocsExamined ?? -1;
  const returned = stats.nReturned ?? -1;
  const dbMs = stats.executionTimeMillis ?? -1;
  const flags: string[] = [];
  if (index === "COLLSCAN") flags.push("COLLSCAN");
  if (returned > 0 && examined / returned > 10) flags.push(`examined/returned=${(examined / returned).toFixed(0)}`);
  if (dbMs > 100) flags.push(`db>100ms`);
  const row: Row = { name, index, examined, returned, dbMs, wallMs: times[1]!, flags };
  rows.push(row);
  printRow(row);
}

/** Depth-first search for the first occurrence of a key in the explain result. */
function findKey(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  const rec = obj as Record<string, unknown>;
  if (key in rec) return rec[key];
  for (const v of Object.values(rec)) {
    const hit = findKey(v, key);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

async function measureAgg(
  db: import("mongodb").Db,
  name: string,
  coll: string,
  pipeline: Record<string, unknown>[],
  run: (c: import("mongodb").Collection) => Promise<unknown>,
): Promise<void> {
  const res = await db.command({ explain: { aggregate: coll, pipeline, cursor: {} }, verbosity: "executionStats" });
  const found = findKey(res, "executionStats") as Record<string, number> | null;
  const stats = found ?? {};
  const planOwner = findKey(res, "winningPlan") as Record<string, unknown> | undefined;
  const { indexes, stages } = analyzePlan(planOwner);
  const index = indexes.size ? [...indexes].join("+") : stages.has("COLLSCAN") ? "COLLSCAN" : "n/a";
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    const c = db.collection(coll);
    const t0 = performance.now();
    await run(c);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const examined = stats.totalDocsExamined ?? -1;
  const returned = stats.nReturned ?? -1;
  const dbMs = stats.executionTimeMillis ?? -1;
  const flags: string[] = [];
  if (index === "COLLSCAN") flags.push("COLLSCAN");
  if (returned > 0 && examined / returned > 10) flags.push(`examined/returned=${(examined / returned).toFixed(0)}`);
  if (dbMs > 100) flags.push(`db>100ms`);
  if (stages.has("SORT")) flags.push("in-memory SORT");
  const row: Row = { name, index, examined, returned, dbMs, wallMs: times[1]!, flags };
  rows.push(row);
  printRow(row);
}

async function main(): Promise<void> {
  const devVars = await readDevVars();
  const uri = process.env.MONGODB_URI || devVars["MONGODB_URI"];
  if (!uri) {
    console.error("MONGODB_URI is not set.");
    process.exit(1);
  }
  const dbName = process.env.SCALE_DB || "hirepulse_scale";
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const db = client.db(dbName);
  const jobs = db.collection("jobs");
  const apps = db.collection("applications");

  // Pick representative ids from the dataset.
  const hotJob = await apps.aggregate<{ _id: string; count: number }>([
    { $group: { _id: "$jobId", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 1 },
  ]).next();
  const hotCompanyId = await jobs.findOne({ _id: new (await import("mongodb")).ObjectId(hotJob!._id) }, { projection: { companyId: 1 } });
  const heavyCandidate = await apps.aggregate<{ _id: string }>([{ $group: { _id: "$candidateId", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 1 }]).next();
  const candCount = heavyCandidate ? await apps.countDocuments({ candidateId: heavyCandidate._id }) : 0;
  console.log(`db=${dbName}  hotJob=${hotJob!._id} (apps=${hotJob!.count})  heavyCandidate apps=${candCount}`);
  console.log("=".repeat(150));

  const LIST_PROJ = {
    _id: 1, companyId: 1, title: 1, slug: 1, category: 1, techStack: 1, jobType: 1, workMode: 1,
    location: 1, salaryMin: 1, salaryMax: 1, currency: 1, salaryPeriod: 1, status: 1, isFeatured: 1, createdAt: 1, updatedAt: 1,
  } as const;

  // --- 1. public list -----------------------------------------------------
  const PUBLIC = { moderationStatus: "approved", status: "open", companySuspended: false };
  await measureFind(db, "public_list_default_sort", "jobs", {
    filter: PUBLIC, sort: { isFeatured: -1, createdAt: -1 }, skip: 0, limit: 20, projection: LIST_PROJ,
  }, (c) => c.find(PUBLIC, { projection: LIST_PROJ }).sort({ isFeatured: -1, createdAt: -1 }).limit(20).toArray());

  await measureFind(db, "public_list_deep_page", "jobs", {
    filter: PUBLIC, sort: { isFeatured: -1, createdAt: -1 }, skip: 180, limit: 20, projection: LIST_PROJ,
  }, (c) => c.find(PUBLIC, { projection: LIST_PROJ }).sort({ isFeatured: -1, createdAt: -1 }).skip(180).limit(20).toArray());

  await measureAgg(db, "public_list_count", "jobs", [
    { $match: PUBLIC }, { $group: { _id: 1, n: { $sum: 1 } } },
  ], (c) => c.countDocuments(PUBLIC));

  // --- 2. filter combinations --------------------------------------------
  const combos: [string, Record<string, unknown>][] = [
    ["filter_jobType", { jobType: { $in: ["full_time", "contract"] } }],
    ["filter_workMode", { workMode: { $in: ["remote", "hybrid"] } }],
    ["filter_category", { category: "engineering" }],
    ["filter_techStack", { techStack: { $in: ["react", "typescript"] } }],
    ["filter_combo_all", { jobType: { $in: ["full_time"] }, workMode: { $in: ["remote"] }, category: "engineering", techStack: { $in: ["react"] } }],
  ];
  for (const [label, extra] of combos) {
    const filter = { ...PUBLIC, ...extra };
    await measureFind(db, `${label} (page1)`, "jobs", {
      filter, sort: { isFeatured: -1, createdAt: -1 }, skip: 0, limit: 20, projection: LIST_PROJ,
    }, (c) => c.find(filter, { projection: LIST_PROJ }).sort({ isFeatured: -1, createdAt: -1 }).limit(20).toArray());
  }

  // --- 3. text search -----------------------------------------------------
  const TEXT_FILTER = { ...PUBLIC, $text: { $search: "react engineer" } };
  await measureFind(db, "text_search_q_react", "jobs", {
    filter: TEXT_FILTER, sort: { score: { $meta: "textScore" }, isFeatured: -1, createdAt: -1 }, skip: 0, limit: 20, projection: LIST_PROJ,
  }, (c) => c.find(TEXT_FILTER, { projection: LIST_PROJ }).sort({ score: { $meta: "textScore" }, isFeatured: -1, createdAt: -1 }).limit(20).toArray());

  // --- 4. /api/jobs/filters aggregations ----------------------------------
  await measureAgg(db, "filters_agg_categories", "jobs", [
    { $match: PUBLIC }, { $group: { _id: "$category", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 30 },
  ], (c) => c.aggregate([{ $match: PUBLIC }, { $group: { _id: "$category", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 30 }]).toArray());

  await measureAgg(db, "filters_agg_techStack", "jobs", [
    { $match: PUBLIC }, { $unwind: "$techStack" }, { $group: { _id: "$techStack", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 40 },
  ], (c) => c.aggregate([{ $match: PUBLIC }, { $unwind: "$techStack" }, { $group: { _id: "$techStack", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 40 }]).toArray());

  await measureAgg(db, "filters_agg_jobType+workMode", "jobs", [
    { $match: PUBLIC }, { $group: { _id: "$jobType", count: { $sum: 1 } } },
  ], (c) => c.aggregate([{ $match: PUBLIC }, { $group: { _id: "$jobType", count: { $sum: 1 } } }]).toArray());

  // --- 5. job detail ------------------------------------------------------
  const sampleSlugDoc = await jobs.findOne({ moderationStatus: "approved" }, { projection: { slug: 1 } });
  await measureFind(db, "job_detail_by_slug", "jobs", {
    filter: { slug: sampleSlugDoc!.slug, moderationStatus: "approved", companySuspended: { $ne: true } }, limit: 1,
  }, (c) => c.findOne({ slug: sampleSlugDoc!.slug, moderationStatus: "approved", companySuspended: { $ne: true } }));

  // --- 6. candidate my applications ---------------------------------------
  const candId = heavyCandidate!._id;
  await measureFind(db, "candidate_my_applications", "applications", {
    filter: { candidateId: candId }, sort: { createdAt: -1 }, skip: 0, limit: 10,
  }, (c) => c.find({ candidateId: candId }).sort({ createdAt: -1 }).limit(10).toArray());

  // --- 7. employer job list + applicant counts ----------------------------
  const companyId = String(hotCompanyId!.companyId);
  await measureFind(db, "employer_jobs_list", "jobs", {
    filter: { companyId, status: { $in: ["open", "paused"] } }, sort: { createdAt: -1 }, skip: 0, limit: 20,
  }, (c) => c.find({ companyId, status: { $in: ["open", "paused"] } }).sort({ createdAt: -1 }).limit(20).toArray());

  await measureAgg(db, "employer_jobs_appCounts", "applications", [
    { $match: { companyId } }, { $group: { _id: { jobId: "$jobId", stage: "$stage" }, count: { $sum: 1 } } },
  ], (c) => c.aggregate([{ $match: { companyId } }, { $group: { _id: { jobId: "$jobId", stage: "$stage" }, count: { $sum: 1 } } }]).toArray());

  // --- 8. employer applicants list (regular + hot job) --------------------
  const jobId = hotJob!._id;
  await measureFind(db, "employer_applicants_page1", "applications", {
    filter: { jobId, companyId }, sort: { createdAt: -1 }, skip: 0, limit: 25,
  }, (c) => c.find({ jobId, companyId }).sort({ createdAt: -1 }).limit(25).toArray());

  await measureFind(db, "employer_applicants_stage_page1", "applications", {
    filter: { jobId, companyId, stage: "submitted" }, sort: { createdAt: -1 }, skip: 200, limit: 25,
  }, (c) => c.find({ jobId, companyId, stage: "submitted" }).sort({ createdAt: -1 }).skip(200).limit(25).toArray());

  await measureAgg(db, "employer_applicants_stageCounts", "applications", [
    { $match: { jobId, companyId } }, { $group: { _id: "$stage", count: { $sum: 1 } } },
  ], (c) => c.aggregate([{ $match: { jobId, companyId } }, { $group: { _id: "$stage", count: { $sum: 1 } } }]).toArray());

  // --- 9. employer metrics -------------------------------------------------
  await measureAgg(db, "employer_metrics_stageGroups", "applications", [
    { $match: { companyId } }, { $group: { _id: "$stage", count: { $sum: 1 } } },
  ], (c) => c.aggregate([{ $match: { companyId } }, { $group: { _id: "$stage", count: { $sum: 1 } } }]).toArray());

  await measureAgg(db, "employer_metrics_topJobs", "applications", [
    { $match: { companyId } }, { $group: { _id: "$jobId", count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 5 },
  ], (c) => c.aggregate([{ $match: { companyId } }, { $group: { _id: "$jobId", count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 5 }]).toArray());

  // --- 10. admin moderation lists -----------------------------------------
  await measureFind(db, "admin_moderation_pending", "jobs", {
    filter: { moderationStatus: "pending" }, sort: { createdAt: -1 }, skip: 0, limit: 25,
  }, (c) => c.find({ moderationStatus: "pending" }).sort({ createdAt: -1 }).limit(25).toArray());

  await measureFind(db, "admin_moderation_flagged", "jobs", {
    filter: { moderationStatus: "flagged" }, sort: { createdAt: -1 }, skip: 0, limit: 25,
  }, (c) => c.find({ moderationStatus: "flagged" }).sort({ createdAt: -1 }).limit(25).toArray());

  // --- 11. admin companies / users lists -----------------------------------
  await measureFind(db, "admin_companies_list", "companies", {
    filter: {}, sort: { createdAt: -1 }, skip: 0, limit: 25,
  }, () => db.collection("companies").find({}).sort({ createdAt: -1 }).limit(25).toArray());

  await measureFind(db, "admin_companies_suspended", "companies", {
    filter: { isSuspended: true }, sort: { createdAt: -1 }, skip: 0, limit: 25,
  }, () => db.collection("companies").find({ isSuspended: true }).sort({ createdAt: -1 }).limit(25).toArray());

  await measureFind(db, "admin_users_list", "users", {
    filter: { role: "candidate" }, sort: { createdAt: -1 }, skip: 0, limit: 25,
  }, () => db.collection("users").find({ role: "candidate" }).sort({ createdAt: -1 }).limit(25).toArray());

  // --- 12. admin analytics (30d window; 7d/90d same shape) ------------------
  const rangeStart = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  await measureAgg(db, "analytics_apps_in_range(30d)", "applications", [
    { $match: { createdAt: { $gte: rangeStart } } }, { $group: { _id: 1, n: { $sum: 1 } } },
  ], () => apps.countDocuments({ createdAt: { $gte: rangeStart } }));

  await measureAgg(db, "analytics_apps_daily_series(30d)", "applications", [
    { $match: { createdAt: { $gte: rangeStart } } },
    { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ], () => apps.aggregate([{ $match: { createdAt: { $gte: rangeStart } } }, { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]).toArray());

  // Phase 6B STEP 1c: mirrors the rewritten route pipeline (group first,
  // then one $lookup per DISTINCT job).
  await measureAgg(db, "analytics_apps_by_category", "applications", [
    { $group: { _id: "$jobId", count: { $sum: 1 } } },
    { $lookup: { from: "jobs", localField: "_id", foreignField: "_id", as: "job" } },
    { $unwind: "$job" },
    { $group: { _id: "$job.category", count: { $sum: "$count" } } },
    { $sort: { count: -1 } },
    { $limit: 8 },
  ], () => apps.aggregate([
    { $group: { _id: "$jobId", count: { $sum: 1 } } },
    { $lookup: { from: "jobs", localField: "_id", foreignField: "_id", as: "job" } },
    { $unwind: "$job" },
    { $group: { _id: "$job.category", count: { $sum: "$count" } } },
    { $sort: { count: -1 } },
    { $limit: 8 },
  ]).toArray());

  await measureAgg(db, "analytics_apps_stage_counts", "applications", [
    { $group: { _id: "$stage", count: { $sum: 1 } } },
  ], () => apps.aggregate([{ $group: { _id: "$stage", count: { $sum: 1 } } }]).toArray());

  await measureAgg(db, "analytics_jobs_daily_series(30d)", "jobs", [
    { $match: { createdAt: { $gte: rangeStart } } },
    { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ], () => jobs.aggregate([{ $match: { createdAt: { $gte: rangeStart } } }, { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]).toArray());

  console.log("=".repeat(150));
  const flagged = rows.filter((r) => r.flags.length);
  console.log(`\nSUMMARY: ${rows.length} queries measured, ${flagged.length} flagged.`);
  await client.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

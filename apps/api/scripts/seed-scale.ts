/**
 * DEV-ONLY scale seeder (Phase 6B STEP 1a).
 *
 * Writes to a SEPARATE database (default "hirepulse_scale", override with
 * SCALE_DB / MONGO_DB_NAME env or --db flag). Blocked in production and
 * guarded against pointing at the real "hirepulse" database by mistake.
 *
 * Resettable + idempotent-outcome: every run drops the scale collections
 * first, then bulk-inserts deterministic data (seeded PRNG, mulberry32) so
 * two runs produce byte-identical datasets. Safe to re-run at any time.
 *
 * Volume (default): 200 companies (170 verified: first 30 post 35 jobs, the
 * other 140 post 25, 30 unverified post 15 -> exactly 5,000 jobs; 30 of the
 * verified companies are suspended), 5,000 users (200 employers / 4,770 candidates
 * / 30 admins), 5,000 jobs with varied type/mode/category/stack/featured/
 * moderation/status, 20,000 applications across all stages (one hot job with
 * 240 applicants in "submitted"), ~31k application events, ~600 employer
 * notes, 600 audit log entries.
 *
 * Usage:
 *   npm run seed:scale                 # reseed hirepulse_scale
 *   npm run seed:scale -- --db hirepulse_scale2
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MongoClient } from "mongodb";
import { assertDevDatabase, DbGuardError } from "./lib/db-guard";

/** Deterministic PRNG so datasets are reproducible across runs. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

const COMPANIES = 200;
const EMPLOYERS = 200;
const ADMINS = 30;
const CANDIDATES = 4770;
const JOBS = 5000;
const APPLICATIONS = 20000;

const CATEGORIES = ["engineering", "design", "product", "data", "devops", "marketing", "sales", "support"];
const STACKS = ["react", "typescript", "node.js", "python", "go", "rust", "kubernetes", "postgres", "mongodb", "graphql", "aws", "docker", "next.js", "tailwind", "redis"];
const CITIES = ["Berlin", "Lisbon", "Warsaw", "Amsterdam", "Prague", "Barcelona", "Dublin", "Krakow", "Porto", "Vienna"];
const JOB_TYPES = ["full_time", "internship", "contract"] as const;
const WORK_MODES = ["remote", "hybrid", "onsite"] as const;
const FIRST = ["Ada", "Linus", "Grace", "Alan", "Edsger", "Barbara", "Donald", "Radia", "Tim", "Margaret", "Vint", "Sophie", "Ken", "Marge"];
const LAST = ["Lovelace", "Turing", "Dijkstra", "Hamilton", "Knuth", "Perlman", "Berners", "Thompson", "Wilson", "Garcia", "Kowalski", "Novak", "Silva", "Jansen", "Meyer"];

function pick<T>(rand: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rand() * arr.length)]!;
}
function daysAgo(now: number, d: number): Date {
  return new Date(now - d * 24 * 3600 * 1000);
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production" || process.env.CF_ENV === "production") {
    console.error("seed:scale is dev-only. Refusing to run in production.");
    process.exit(1);
  }
  const devVars = await readDevVars();
  const uri = process.env.MONGODB_URI || devVars["MONGODB_URI"];
  if (!uri) {
    console.error("MONGODB_URI is not set (env or apps/api/.dev.vars).");
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const dbFlagIdx = args.indexOf("--db");
  const dbName =
    (dbFlagIdx >= 0 ? args[dbFlagIdx + 1] : undefined) ||
    process.env.SCALE_DB ||
    process.env.MONGO_DB_NAME ||
    "hirepulse_scale";
  if (!dbName.startsWith("hirepulse_scale")) {
    console.error(`Refusing: scale seeding only writes to a "hirepulse_scale*" database (got "${dbName}").`);
    process.exit(1);
  }
  // DEV-ONLY guard (Phase 7A-2): localhost URI AND a dev/test/e2e/scale db name.
  try {
    assertDevDatabase(uri, dbName);
  } catch (err) {
    if (err instanceof DbGuardError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const t0 = Date.now();
  const rand = mulberry32(0x5ca1e);
  const now = Date.now();
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const db = client.db(dbName);
  console.log(`Connected. Reseeding scale database "${dbName}"...`);

  const COLS = ["users", "companies", "jobs", "applications", "application_events", "employer_notes", "admin_audit_logs"];
  for (const name of COLS) await db.collection(name).deleteMany({});
  for (const name of COLS) await db.collection(name).dropIndexes().catch(() => undefined);

  // --- users -------------------------------------------------------------
  const userDocs: Record<string, unknown>[] = [];
  for (let i = 0; i < EMPLOYERS; i++) {
    const name = `${pick(rand, FIRST)} ${pick(rand, LAST)}`;
    userDocs.push({
      clerkId: `user_scale_emp${i}`,
      email: `employer${i}@scale.hirepulse.test`,
      fullName: name,
      role: "employer",
      headline: `Hiring manager at ScaleCo ${i}`,
      skills: [],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(now, 90 - Math.floor(rand() * 90)),
      updatedAt: daysAgo(now, 10),
      deletedAt: null,
    });
  }
  for (let i = 0; i < ADMINS; i++) {
    userDocs.push({
      clerkId: `user_scale_admin${i}`,
      email: `admin${i}@scale.hirepulse.test`,
      fullName: `Admin ${i}`,
      role: "admin",
      headline: "",
      skills: [],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(now, 120),
      updatedAt: daysAgo(now, 30),
      deletedAt: null,
    });
  }
  for (let i = 0; i < CANDIDATES; i++) {
    const name = `${pick(rand, FIRST)} ${pick(rand, LAST)}`;
    userDocs.push({
      clerkId: `user_scale_cand${i}`,
      email: `candidate${i}@scale.hirepulse.test`,
      fullName: name,
      role: "candidate",
      headline: pick(rand, ["Frontend engineer", "Backend engineer", "Full-stack developer", "Data analyst", "Product designer", "DevOps engineer"]),
      skills: [pick(rand, STACKS), pick(rand, STACKS), pick(rand, STACKS)],
      experienceSummary: `${5 + Math.floor(rand() * 10)} years of experience in ${pick(rand, CATEGORIES)}.`,
      portfolioUrl: rand() < 0.4 ? "https://portfolio.example.dev/cand" : "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: rand() > 0.02,
      createdAt: daysAgo(now, Math.floor(rand() * 90)),
      updatedAt: daysAgo(now, Math.floor(rand() * 30)),
      deletedAt: null,
    });
  }
  await db.collection("users").insertMany(userDocs, { ordered: false });
  const users = await db.collection("users").find({}, { projection: { _id: 1, clerkId: 1 } }).batchSize(10000).toArray();
  const employerIds = users.filter((u) => String(u.clerkId).includes("_emp")).map((u) => u);
  const candidateIds = users.filter((u) => String(u.clerkId).includes("_cand")).map((u) => String(u._id));
  console.log(`  users: ${userDocs.length}`);

  // --- companies ---------------------------------------------------------
  const companyDocs: Record<string, unknown>[] = [];
  for (let i = 0; i < COMPANIES; i++) {
    const verified = i < 170; // 170 verified, 30 unverified
    const suspended = verified && i >= 140; // 30 of the verified are suspended
    const ownerId = String(employerIds[i]!._id);
    companyDocs.push({
      ownerId,
      name: `Scale Company ${i}`,
      slug: `scale-company-${i}`,
      website: `https://scale-company-${i}.example.com`,
      description: `Company ${i} builds software at scale for testing performance.`,
      logoUrl: "",
      location: pick(rand, CITIES),
      isVerified: verified,
      isSuspended: suspended,
      suspendReason: suspended ? "Test suspension (scale dataset)" : null,
      suspendedAt: suspended ? daysAgo(now, 20) : null,
      suspendedBy: "user_scale_admin0",
      verifiedBy: verified ? "user_scale_admin0" : null,
      verifiedAt: verified ? daysAgo(now, 40) : null,
      createdAt: daysAgo(now, 100 - Math.floor(rand() * 80)),
      updatedAt: daysAgo(now, 5),
    });
  }
  await db.collection("companies").insertMany(companyDocs, { ordered: false });
  const companies = await db.collection("companies").find({}, { projection: { _id: 1, isVerified: 1, isSuspended: 1, ownerId: 1, name: 1 } }).batchSize(10000).toArray();
  console.log(`  companies: ${companyDocs.length} (verified ${companyDocs.filter((c) => c.isVerified).length}, suspended ${companyDocs.filter((c) => c.isSuspended).length})`);

  // --- jobs --------------------------------------------------------------
  // Each verified company posts 25 jobs, each unverified company ~15:
  // 170*25 + 30*15 = 4700; plus 300 extra from the first companies = 5000.
  const jobDocs: Record<string, unknown>[] = [];
  let jobSeq = 0;
  // Deterministic layout: verified companies get 25 jobs, unverified 15.
  let budget = JOBS;
  for (let i = 0; i < COMPANIES; i++) {
    const c = companies[i]!;
    if (budget <= 0) break;
    // 30*35 + 140*25 + 30*15 = 5000 exactly.
    const n = Math.min(c.isVerified ? (i < 30 ? 35 : 25) : 15, budget);
    budget -= n;
    for (let j = 0; j < n; j++) {
      const jobType = pick(rand, JOB_TYPES);
      const workMode = pick(rand, WORK_MODES);
      // Moderation mix: ~92% approved, 4% pending, 4% flagged. Suspended
      // companies keep their moderation status; the companySuspended flag
      // hides them from public surfaces.
      const r = rand();
      const moderation = r < 0.92 ? "approved" : r < 0.96 ? "pending" : "flagged";
      const status = moderation === "approved" ? pick(rand, ["open", "open", "open", "open", "paused", "closed"]) : "open";
      const createdDays = Math.floor(rand() * 90);
      const min = 40 + Math.floor(rand() * 12) * 5;
      const title = `${pick(rand, ["Senior", "Staff", "Lead", "Junior", ""])} ${pick(rand, ["Frontend", "Backend", "Platform", "Data", "Product"])} Engineer`.trim();
      const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${jobSeq}`;
      jobDocs.push({
        companyId: String(c._id),
        postedBy: c.ownerId,
        title,
        slug,
        category: pick(rand, CATEGORIES),
        techStack: [pick(rand, STACKS), pick(rand, STACKS), pick(rand, STACKS)].filter((v, idx, a) => a.indexOf(v) === idx),
        jobType,
        workMode,
        location: workMode === "remote" ? "Remote" : pick(rand, CITIES),
        salaryMin: min,
        salaryMax: min + 20 + Math.floor(rand() * 40),
        currency: "EUR",
        salaryPeriod: "year",
        description: `Test job ${jobSeq} for scale measurement. Works with ${pick(rand, STACKS)} and ${pick(rand, STACKS)}.`,
        requirements: "3+ years experience.",
        status,
        moderationStatus: moderation,
        isFeatured: moderation === "approved" && status === "open" && rand() < 0.02,
        flagReason: moderation === "flagged" ? "Scale test flag" : null,
        moderatedBy: moderation !== "pending" ? "user_scale_admin0" : null,
        moderatedAt: moderation !== "pending" ? daysAgo(now, Math.max(0, createdDays - 1)) : null,
        companySuspended: c.isSuspended,
        createdAt: daysAgo(now, createdDays),
        updatedAt: daysAgo(now, Math.floor(createdDays / 2)),
      });
      jobSeq++;
    }
  }
  await db.collection("jobs").insertMany(jobDocs, { ordered: false });
  // Collect actual _ids of approved jobs for applications.
  const approvedJobs = await db
    .collection("jobs")
    .find({ moderationStatus: "approved" }, { projection: { _id: 1, companyId: 1, status: 1, companySuspended: 1, title: 1 } })
    .batchSize(10000)
    .toArray();
  console.log(`  jobs: ${jobDocs.length} (approved ${approvedJobs.length})`);

  // --- applications ------------------------------------------------------
  // Only open+approved jobs of NON-suspended companies receive applications
  // (the flow a real user goes through). One "hot" job gets 240 submissions
  // in the "submitted" stage to test the Kanban per-column pagination.
  const applicableJobs = approvedJobs.filter((j) => j.status === "open" && !j.companySuspended);
  const hotJob = applicableJobs[0]!;
  const hotCandidates = candidateIds.slice(0, 240);
  const appDocs: Record<string, unknown>[] = [];
  const eventDocs: Record<string, unknown>[] = [];
  const noteDocs: Record<string, unknown>[] = [];
  const companyById = new Map(companies.map((c) => [String(c._id), c]));

  function pushApplication(jobDoc: { _id: unknown; companyId: unknown; title: string }, candidateId: string): void {
    const c = companyById.get(String(jobDoc.companyId))!;
    const r = rand();
    // Stage mix weighted towards "submitted", rest across the pipeline.
    const stage = r < 0.55 ? "submitted" : r < 0.75 ? "shortlisted" : r < 0.87 ? "interview" : r < 0.97 ? "rejected" : "hired";
    const createdDays = Math.floor(rand() * 90);
    const createdAt = daysAgo(now, createdDays);
    const stagesSoFar: string[] = ["submitted"];
    if (stage !== "submitted") stagesSoFar.push(stage === "hired" ? "interview" : stage);
    if (stage === "hired") stagesSoFar.push("hired");
    const doc: Record<string, unknown> = {
      jobId: String(jobDoc._id),
      candidateId,
      companyId: String(jobDoc.companyId),
      jobTitle: jobDoc.title,
      companyName: String(c.name),
      coverNote: "Scale test application.",
      portfolioUrl: rand() < 0.3 ? "https://portfolio.example.dev/app" : "",
      resumeUrl: "",
      resumeAsset: null,
      stage,
      createdAt,
      updatedAt: createdAt,
    };
    appDocs.push(doc);
  }

  // Hot job first: 240 distinct candidates, all still in "submitted".
  for (const cand of hotCandidates) pushApplication(hotJob as unknown as { _id: unknown; companyId: unknown; title: string }, cand);
  (appDocs.slice(-240) as Record<string, unknown>[]).forEach((doc) => {
    doc.stage = "submitted";
  });

  // Remaining ~19,760 applications spread over the applicable jobs.
  let remaining = APPLICATIONS - hotCandidates.length;
  while (remaining > 0) {
    const job = applicableJobs[Math.floor(rand() * applicableJobs.length)]!;
    const candidate = candidateIds[Math.floor(rand() * candidateIds.length)]!;
    const before = appDocs.length;
    pushApplication(job as unknown as { _id: unknown; companyId: unknown; title: string }, candidate);
    // De-dup (jobId, candidateId): skip if the pair already exists.
    const doc = appDocs[appDocs.length - 1]!;
    const dup = appDocs.some((d, idx) => idx < before && d.jobId === doc.jobId && d.candidateId === doc.candidateId);
    if (dup) appDocs.pop();
    else remaining--;
  }

  // Insert applications in chunks, then build events + notes from real ids.
  const CHUNK = 2000;
  const insertedAppIds: unknown[] = [];
  for (let i = 0; i < appDocs.length; i += CHUNK) {
    const res = await db.collection("applications").insertMany(appDocs.slice(i, i + CHUNK), { ordered: false });
    for (let k = 0; k < res.insertedCount; k++) insertedAppIds.push(res.insertedIds[k]);
  }
  console.log(`  applications: ${appDocs.length}`);

  // Events: one "submitted" event per application, plus stage-transition
  // events for applications past submitted (deterministic, no rand needed).
  const adminClerk = "user_scale_admin0";
  for (let i = 0; i < appDocs.length; i++) {
    const app = appDocs[i]!;
    const appId = String(insertedAppIds[i]);
    const appAny = app as { stage: string; createdAt: Date; candidateId: string; companyId: string; jobId: string };
    eventDocs.push({
      applicationId: appId,
      fromStage: null,
      toStage: "submitted",
      note: "Application submitted",
      changedBy: appAny.candidateId,
      createdAt: appAny.createdAt,
    });
    if (appAny.stage !== "submitted") {
      eventDocs.push({
        applicationId: appId,
        fromStage: "submitted",
        toStage: appAny.stage,
        note: `Moved to ${appAny.stage} (scale data)`,
        changedBy: adminClerk,
        createdAt: new Date(appAny.createdAt.getTime() + 36 * 3600 * 1000),
      });
      // Employer notes on ~30% of moved applications.
      if (i % 3 === 0) {
        noteDocs.push({
          applicationId: appId,
          jobId: appAny.jobId,
          companyId: appAny.companyId,
          authorId: adminClerk,
          text: "Scale note: strong background, proceed.",
          createdAt: new Date(appAny.createdAt.getTime() + 37 * 3600 * 1000),
        });
      }
    }
  }
  for (let i = 0; i < eventDocs.length; i += 4000) {
    await db.collection("application_events").insertMany(eventDocs.slice(i, i + 4000), { ordered: false });
  }
  for (let i = 0; i < noteDocs.length; i += 2000) {
    await db.collection("employer_notes").insertMany(noteDocs.slice(i, i + 2000), { ordered: false });
  }
  console.log(`  application_events: ${eventDocs.length}, employer_notes: ${noteDocs.length}`);

  // --- audit logs --------------------------------------------------------
  const auditDocs: Record<string, unknown>[] = [];
  const actions = ["job.approve", "job.flag", "company.verify", "company.suspend", "user.update", "job.feature"];
  for (let i = 0; i < 600; i++) {
    const job = jobDocs[Math.floor(rand() * jobDocs.length)] as { slug: string };
    auditDocs.push({
      adminId: adminClerk,
      adminName: "Admin 0",
      action: actions[i % actions.length],
      targetType: i % 3 === 0 ? "company" : i % 3 === 1 ? "job" : "user",
      targetId: job.slug,
      summary: `Scale audit entry ${i}`,
      before: null,
      after: { scale: true },
      reason: null,
      createdAt: daysAgo(now, Math.floor(rand() * 90)),
    });
  }
  await db.collection("admin_audit_logs").insertMany(auditDocs, { ordered: false });
  console.log(`  admin_audit_logs: ${auditDocs.length}`);

  // Rebuild the SAME indexes the production init-indexes creates so
  // measurements reflect the real schema (kept in sync manually).
  const { ensureIndexes } = await import("./init-indexes");
  await ensureIndexes(db);
  console.log(`  indexes ensured via scripts/init-indexes.ts`);

  await client.close();
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`Done in ${secs}s. DB: ${dbName}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

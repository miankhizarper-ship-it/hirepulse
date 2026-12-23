/**
 * Admin-safe collection index initialization.
 * Run ONCE per environment (not on every request):
 *   cd apps/api && npm run init-indexes        (reads MONGODB_URI from .dev.vars or env)
 *
 * Phase 7A-2: the definitions live in the exported INDEX_SPECS array so the
 * db:init planner can diff them against a live database WITHOUT creating
 * anything (dry-run). ensureIndexes() remains the apply path and keeps its
 * old signature (used by the test suites).
 *
 * Creates:
 *   users:     { clerkId: 1 } unique, { email: 1 }
 *   companies: { slug: 1 } unique, { ownerId: 1 }
 *   jobs:      public-list compound, { slug: 1 } unique, { companyId: 1 }, weighted text index
 *   ... (full rationale per index in docs/ARCHITECTURE.md)
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Db, Document } from "mongodb";

const DB_NAME = "hirepulse_dev";

export interface IndexSpec {
  collection: string;
  name: string;
  keys: Document;
  options?: Document;
  reason?: string;
}

/** Index names from earlier phases that must be dropped before re-creation. */
export const LEGACY_DROPS: Array<{ collection: string; name: string; reason: string }> = [
  {
    collection: "jobs",
    name: "jobs_public_list",
    reason: "superseded definition without companySuspended is recreated below with the same name",
  },
  {
    collection: "applications",
    name: "applications_job_stage",
    reason: "recreated with createdAt appended for Kanban per-stage pages",
  },
];

export const INDEX_SPECS: IndexSpec[] = [
  // Users: Clerk id is the only access path for token/webhook sync.
  { collection: "users", name: "users_clerkId_unique", keys: { clerkId: 1 }, options: { unique: true }, reason: "webhook + token lookups; idempotent sync" },
  { collection: "users", name: "users_email", keys: { email: 1 }, reason: "admin user search" },
  { collection: "users", name: "users_created_desc", keys: { createdAt: -1 }, reason: "analytics: newUsersInRange + daily series" },

  // Companies (Phase 2): slug is the only public access path.
  { collection: "companies", name: "companies_slug_unique", keys: { slug: 1 }, options: { unique: true }, reason: "public company pages" },
  { collection: "companies", name: "companies_ownerId", keys: { ownerId: 1 }, reason: "employer company lookup" },
  { collection: "companies", name: "companies_created_desc", keys: { createdAt: -1 }, reason: "admin companies list newest-first (COLLSCAN at scale without it)" },

  // Phase 6A STEP 5: webhook idempotency ledger.
  { collection: "webhook_events", name: "webhook_events_svixId_unique", keys: { svixId: 1 }, options: { unique: true }, reason: "svix-id unique (exactly-once processing)" },
  { collection: "webhook_events", name: "webhook_events_expiresAt_ttl", keys: { expiresAt: 1 }, options: { expireAfterSeconds: 0 }, reason: "7-day cleanup of the ledger" },

  // Jobs (Phase 2, extended Phase 5/6B).
  {
    collection: "jobs",
    name: "jobs_public_list",
    keys: { moderationStatus: 1, status: 1, companySuspended: 1, jobType: 1, workMode: 1, createdAt: -1 },
    reason: "public list WITH filters (equality prefix matches the filter, trailing key matches newest-first sort)",
  },
  {
    collection: "jobs",
    name: "jobs_public_sort_featured",
    keys: { moderationStatus: 1, status: 1, companySuspended: 1, isFeatured: -1, createdAt: -1 },
    reason: "public list default sort (featured, then newest): page reads examine exactly 'limit' documents (measured 2585 examined -> 20)",
  },
  {
    collection: "jobs",
    name: "jobs_public_sort_recent",
    keys: { moderationStatus: 1, status: 1, companySuspended: 1, createdAt: -1 },
    reason: "public 'recent' sort",
  },
  { collection: "jobs", name: "jobs_slug_unique", keys: { slug: 1 }, options: { unique: true }, reason: "/jobs/:slug detail lookups (1 examined / 1 returned)" },
  { collection: "jobs", name: "jobs_companyId", keys: { companyId: 1 }, reason: "company page job list" },
  {
    collection: "jobs",
    name: "jobs_text_search",
    keys: { title: "text", techStack: "text", category: "text" },
    options: { weights: { title: 10, techStack: 5, category: 3 } },
    reason: "?q= search",
  },
  { collection: "jobs", name: "jobs_created_desc", keys: { createdAt: -1 }, reason: "analytics: newJobsInRange + daily series" },
  { collection: "jobs", name: "jobs_company_status_recent", keys: { companyId: 1, status: 1, createdAt: -1 }, reason: "employer jobs table" },

  // Applications (Phase 3, extended 6B).
  { collection: "applications", name: "applications_job_candidate_unique", keys: { jobId: 1, candidateId: 1 }, options: { unique: true }, reason: "duplicate applications impossible at the database level (race-safe apply)" },
  { collection: "applications", name: "applications_candidate_recent", keys: { candidateId: 1, createdAt: -1 }, reason: "'My Applications' newest first" },
  { collection: "applications", name: "applications_job_stage", keys: { jobId: 1, stage: 1, createdAt: -1 }, reason: "Kanban per-stage pages and counts (sort inside the index)" },
  { collection: "applications", name: "applications_created_desc", keys: { createdAt: -1 }, reason: "analytics: applicationsInRange + daily series" },
  { collection: "applications", name: "applications_company_stage", keys: { companyId: 1, stage: 1 }, reason: "employer metrics" },
  { collection: "applications", name: "applications_job_recent", keys: { jobId: 1, createdAt: -1 }, reason: "per-job applicant pipeline" },

  // Application events (Phase 3): stage history is always read in order.
  { collection: "application_events", name: "application_events_application_asc", keys: { applicationId: 1, createdAt: 1 }, reason: "application timeline" },

  // Employer notes.
  { collection: "employer_notes", name: "employer_notes_application_asc", keys: { applicationId: 1, createdAt: 1 }, reason: "notes list" },

  // Audit log (Phase 5/6B).
  { collection: "admin_audit_logs", name: "audit_created_desc", keys: { createdAt: -1 }, reason: "audit log newest first" },
  { collection: "admin_audit_logs", name: "audit_target_recent", keys: { targetType: 1, targetId: 1, createdAt: -1 }, reason: "per-target moderation history" },
];

async function readDevVars(): Promise<Record<string, string>> {
  try {
    const raw = await readFile(join(dirname(fileURLToPath(import.meta.url)), "../.dev.vars"), "utf8");
    const vars: Record<string, string> = {};
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
      if (m?.[1] && !line.trimStart().startsWith("#")) vars[m[1]!] = m[2] ?? "";
    }
    return vars;
  } catch {
    return {};
  }
}

/**
 * Canonical string of an index definition for dry-run comparison:
 * keys + the options that change behavior (unique, TTL, weights, partial).
 */
function comparableDefinition(keys: Document, options?: Document): string {
  const picked: Document = { keys };
  for (const opt of ["unique", "expireAfterSeconds", "weights", "partialFilterExpression", "sparse", "collation"]) {
    if (options && options[opt] !== undefined) picked[opt] = options[opt];
  }
  return JSON.stringify(picked);
}

export async function ensureIndexes(db: Db): Promise<string[]> {
  const created: string[] = [];
  for (const drop of LEGACY_DROPS) {
    try {
      await db.collection(drop.collection).dropIndex(drop.name);
    } catch {
      // not present - fine
    }
  }
  for (const spec of INDEX_SPECS) {
    await db.collection(spec.collection).createIndex(spec.keys, { name: spec.name, ...spec.options });
    created.push(`${spec.collection}: ${spec.name}${spec.options?.unique ? " unique" : ""}${spec.reason ? `  // ${spec.reason}` : ""}`);
  }
  return created;
}

/** Read-only: list existing indexes per collection (names + definitions). */
export async function listExistingIndexes(db: Db): Promise<Map<string, Array<{ name: string; def: string }>>> {
  const out = new Map<string, Array<{ name: string; def: string }>>();
  const collections = [...new Set([...INDEX_SPECS.map((s) => s.collection), ...LEGACY_DROPS.map((d) => d.collection)])];
  for (const coll of collections) {
    try {
      const indexes = await db.collection(coll).listIndexes().toArray();
      out.set(
        coll,
        indexes.map((ix: { name: string; key?: Document }) => ({
          name: ix.name,
          // _id index and internal fields are compared by keys only.
          def: comparableDefinition((ix.key ?? {}) as Document),
        })),
      );
    } catch {
      // collection does not exist yet
    }
  }
  return out;
}

export interface IndexPlan {
  wouldCreate: string[];
  wouldDrop: string[];
  wouldRecreateDifferentDefinition: string[];
  unchanged: string[];
}

/** Diff INDEX_SPECS/LEGACY_DROPS against a live DB. Mutates NOTHING. */
export function planIndexes(existing: Map<string, Array<{ name: string; def: string }>>): IndexPlan {
  const plan: IndexPlan = { wouldCreate: [], wouldDrop: [], wouldRecreateDifferentDefinition: [], unchanged: [] };
  for (const drop of LEGACY_DROPS) {
    if (existing.get(drop.collection)?.some((ix) => ix.name === drop.name)) {
      plan.wouldDrop.push(`${drop.collection}: ${drop.name}  // ${drop.reason}`);
    }
  }
  const specsByCollection = new Map<string, IndexSpec[]>();
  for (const spec of INDEX_SPECS) {
    const list = specsByCollection.get(spec.collection) ?? [];
    list.push(spec);
    specsByCollection.set(spec.collection, list);
  }
  for (const [coll, specs] of specsByCollection) {
    const existingList = existing.get(coll) ?? [];
    for (const spec of specs) {
      const found = existingList.find((ix) => ix.name === spec.name);
      if (!found) {
        plan.wouldCreate.push(`${coll}: ${spec.name}${spec.reason ? `  // ${spec.reason}` : ""}`);
      } else if (found.def !== comparableDefinition(spec.keys, spec.options)) {
        plan.wouldRecreateDifferentDefinition.push(`${coll}: ${spec.name} (exists with a different definition)`);
      } else {
        plan.unchanged.push(`${coll}: ${spec.name}`);
      }
    }
  }
  return plan;
}

async function main(): Promise<void> {
  const devVars = await readDevVars();
  const uri = process.env.MONGODB_URI || devVars["MONGODB_URI"];
  if (!uri) {
    console.error("MONGODB_URI is not set (env or apps/api/.dev.vars).");
    process.exit(1);
  }
  const dbName = process.env.MONGO_DB_NAME || devVars["MONGO_DB_NAME"] || DB_NAME;
  const client = new (await import("mongodb")).MongoClient(uri, { serverSelectionTimeoutMS: 8_000 });
  try {
    await client.connect();
    const created = await ensureIndexes(client.db(dbName));
    console.log(`Connected to MongoDB (db: ${dbName}). Indexes ensured:`);
    for (const line of created) console.log(`  - ${line}`);
  } finally {
    await client.close();
  }
}

// Only run when executed directly (not when imported for ensureIndexes()).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

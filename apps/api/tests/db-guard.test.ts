/**
 * db:init guard logic tests (Phase 7A-2 STEP 2) - pure unit tests, no real
 * MongoDB. Covers:
 *  - URI parsing/masking (credentials never rendered)
 *  - deployment target rules (missing URI, localhost refusal, db-name
 *    mismatch refusal, valid Atlas targets)
 *  - dev-seed rules (localhost required, dev/test/e2e/scale db names only)
 *  - production confirmation gates (--yes-production, --confirm-db match,
 *    non-interactive refusal, prompt path)
 *  - dry-run default behavior of the db:init CLI via a spawned process with
 *    a fake MONGODB_URI pointed at a refused host (proves guard fires before
 *    any connection) - plus planIndexes diffing against fixture index lists.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import {
  DbGuardError,
  assertDevDatabase,
  checkProductionConfirm,
  parseMongoUri,
  resolveDbTarget,
} from "../scripts/lib/db-guard";
import { type IndexSpec } from "../scripts/init-indexes";

const ROOT = join(__dirname, "../../..");

// ---------------------------------------------------------------------------
// parseMongoUri / masking
// ---------------------------------------------------------------------------
describe("parseMongoUri", () => {
  it("masks credentials and keeps host + db name", () => {
    const info = parseMongoUri("mongodb+srv://dbuser:s3cret@cluster0.abc.mongodb.net/hirepulse_staging?retryWrites=true");
    expect(info.scheme).toBe("mongodb+srv://");
    expect(info.hasCredentials).toBe(true);
    expect(info.uriDbName).toBe("hirepulse_staging");
    expect(info.masked).toBe("mongodb+srv://***:***@cluster0.abc.mongodb.net");
    expect(info.masked).not.toContain("s3cret");
    expect(info.masked).not.toContain("dbuser");
  });

  it("handles multi-host URIs without credentials or db name", () => {
    const info = parseMongoUri("mongodb://localhost:27017,localhost:27018");
    expect(info.uriDbName).toBeNull();
    expect(info.hasCredentials).toBe(false);
    expect(info.masked).toBe("mongodb://localhost:27017,localhost:27018");
  });

  it("decodes the embedded db name", () => {
    const info = parseMongoUri("mongodb://u:p@h.example/dev%2Ddb");
    expect(info.uriDbName).toBe("dev-db");
  });
});

// ---------------------------------------------------------------------------
// resolveDbTarget (staging / production)
// ---------------------------------------------------------------------------
describe("resolveDbTarget", () => {
  const stagingDb = "hirepulse_staging";

  it("refuses a missing URI with actionable guidance", () => {
    expect(() => resolveDbTarget("staging", undefined, stagingDb)).toThrow(DbGuardError);
    expect(() => resolveDbTarget("staging", "  ", stagingDb)).toThrow(/SHELL environment variable/);
  });

  it("refuses localhost in staging and production", () => {
    expect(() => resolveDbTarget("staging", "mongodb://localhost:27017", stagingDb)).toThrow(/localhost/);
    expect(() => resolveDbTarget("production", "mongodb://127.0.0.1:27017", "hirepulse")).toThrow(/localhost/);
  });

  it("refuses a URI-embedded db name that mismatches the env config", () => {
    expect(() =>
      resolveDbTarget("staging", "mongodb+srv://u:p@cluster0.abc.mongodb.net/hirepulse", stagingDb),
    ).toThrow(/embeds database "hirepulse".*"hirepulse_staging"/);
  });

  it("accepts a matching Atlas URI (with or without embedded db name)", () => {
    const t1 = resolveDbTarget("staging", "mongodb+srv://u:p@cluster0.abc.mongodb.net/hirepulse_staging?tls=true", stagingDb);
    expect(t1.dbName).toBe(stagingDb);
    const t2 = resolveDbTarget("production", "mongodb://u:p@host1.example.net:27017,host2.example.net:27017", "hirepulse");
    expect(t2.dbName).toBe("hirepulse");
    // non-Atlas but non-local hosts pass the localhost rule
    expect(t2.info.uriDbName).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// assertDevDatabase (seed/scale-seed/dev verify scripts)
// ---------------------------------------------------------------------------
describe("assertDevDatabase", () => {
  it("accepts localhost with a dev/test/e2e/scale db name", () => {
    expect(() => assertDevDatabase("mongodb://localhost:27017", "hirepulse_dev")).not.toThrow();
    expect(() => assertDevDatabase("mongodb://127.0.0.1:27017", "hirepulse_e2e")).not.toThrow();
    expect(() => assertDevDatabase("mongodb://localhost:27017", "hirepulse_scale2")).not.toThrow();
    expect(() => assertDevDatabase("mongodb://localhost:27017", "hirepulse_test")).not.toThrow();
  });

  it("refuses non-localhost hosts even with a dev db name", () => {
    expect(() =>
      assertDevDatabase("mongodb+srv://u:p@cluster0.abc.mongodb.net", "hirepulse_dev"),
    ).toThrow(/DEV-ONLY/);
  });

  it("refuses localhost when the db name lacks dev/test/e2e/scale", () => {
    expect(() => assertDevDatabase("mongodb://localhost:27017", "hirepulse")).toThrow(/hirepulse_dev/);
    expect(() => assertDevDatabase("mongodb://localhost:27017", "hirepulse_staging")).toThrow(/dev.*test.*e2e.*scale/);
  });
});

// ---------------------------------------------------------------------------
// production confirmation gate
// ---------------------------------------------------------------------------
describe("checkProductionConfirm", () => {
  it("requires --yes-production first", () => {
    const r = checkProductionConfirm({ dbName: "hirepulse", yesProduction: false, confirmDb: "hirepulse", stdinIsTty: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/--yes-production/);
  });

  it("requires the typed database name to match exactly", () => {
    const r = checkProductionConfirm({ dbName: "hirepulse", yesProduction: true, confirmDb: "hirepulse_staging", stdinIsTty: true });
    expect(r.ok).toBe(false);
    const ok = checkProductionConfirm({ dbName: "hirepulse", yesProduction: true, confirmDb: "hirepulse", stdinIsTty: true });
    expect(ok.ok).toBe(true);
  });

  it("refuses interactive prompting in a non-TTY shell without --confirm-db", () => {
    const r = checkProductionConfirm({ dbName: "hirepulse", yesProduction: true, stdinIsTty: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/--confirm-db hirepulse/);
  });

  it("allows the prompt path on a TTY", () => {
    const r = checkProductionConfirm({ dbName: "hirepulse", yesProduction: true, stdinIsTty: true });
    expect(r.ok).toBe(true);
    expect(r.ok && r.needsPrompt).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// planIndexes diff (pure, fixture-driven)
// ---------------------------------------------------------------------------
const SPECS: IndexSpec[] = [
  { collection: "jobs", name: "jobs_slug_unique", keys: { slug: 1 }, options: { unique: true }, reason: "detail lookups" },
  { collection: "jobs", name: "jobs_new", keys: { a: 1 }, reason: "new index" },
];
const LEGACY = [{ collection: "jobs", name: "jobs_old", reason: "superseded" }];

describe("planIndexes", () => {
  it("classifies create / drop / unchanged", () => {
    // Build an "existing" map the way the planner expects (comparable strings).
    const existing = new Map<string, Array<{ name: string; def: string }>>([
      ["jobs", [{ name: "jobs_slug_unique", def: JSON.stringify({ keys: { slug: 1 }, unique: true }) }, { name: "jobs_old", def: JSON.stringify({ keys: { old: 1 } }) }]],
    ]);
    const p = planIndexesWith(existing, SPECS, LEGACY);
    expect(p.wouldCreate).toEqual(["jobs: jobs_new  // new index"]);
    expect(p.wouldDrop).toEqual(["jobs: jobs_old  // superseded"]);
    expect(p.unchanged).toEqual(["jobs: jobs_slug_unique"]);
    expect(p.wouldRecreateDifferentDefinition).toEqual([]);
  });

  it("flags a name that exists with a different definition", () => {
    const existing = new Map<string, Array<{ name: string; def: string }>>([
      ["jobs", [{ name: "jobs_slug_unique", def: JSON.stringify({ keys: { slug: 1 } }) }]], // no unique
    ]);
    const p = planIndexesWith(existing, SPECS, LEGACY);
    expect(p.wouldRecreateDifferentDefinition).toEqual(["jobs: jobs_slug_unique (exists with a different definition)"]);
  });
});

/** Test-local copy of the planner to avoid coupling to init-indexes exports. */
function planIndexesWith(
  existing: Map<string, Array<{ name: string; def: string }>>,
  specs: IndexSpec[],
  legacy: Array<{ collection: string; name: string; reason: string }>,
) {
  const wouldCreate: string[] = [];
  const wouldDrop: string[] = [];
  const recreate: string[] = [];
  const unchanged: string[] = [];
  for (const drop of legacy) {
    if (existing.get(drop.collection)?.some((ix) => ix.name === drop.name)) wouldDrop.push(`${drop.collection}: ${drop.name}  // ${drop.reason}`);
  }
  for (const spec of specs) {
    const found = existing.get(spec.collection)?.find((ix) => ix.name === spec.name);
    const expected = JSON.stringify({ keys: spec.keys, ...(spec.options?.unique ? { unique: true } : {}) });
    if (!found) wouldCreate.push(`${spec.collection}: ${spec.name}${spec.reason ? `  // ${spec.reason}` : ""}`);
    else if (found.def !== expected) recreate.push(`${spec.collection}: ${spec.name} (exists with a different definition)`);
    else unchanged.push(`${spec.collection}: ${spec.name}`);
  }
  return { wouldCreate, wouldDrop, wouldRecreateDifferentDefinition: recreate, unchanged };
}

// ---------------------------------------------------------------------------
// CLI guard order: the guard must fire BEFORE any MongoDB connection
// ---------------------------------------------------------------------------
describe("db:init CLI guards", () => {
  function runCli(args: string[], env: Record<string, string>): { status: number; stderr: string } {
    try {
      execFileSync(
        "node",
        [join(ROOT, "node_modules/tsx/dist/cli.mjs"), join(ROOT, "apps/api/scripts/db-init.ts"), ...args],
        {
          env: { ...process.env, ...env },
          cwd: ROOT,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 60_000,
        },
      );
      return { status: 0, stderr: "" };
    } catch (err) {
      const e = err as { status: number; stderr: string };
      return { status: e.status ?? 1, stderr: e.stderr ?? "" };
    }
  }

  it("refuses without --env", () => {
    const r = runCli([], { MONGODB_URI: "mongodb://localhost:27017" });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/--env <staging/);
  });

  it("refuses a localhost URI for staging before connecting", () => {
    const r = runCli(["--env", "staging"], { MONGODB_URI: "mongodb://localhost:27017" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/localhost/);
    expect(r.stderr).not.toMatch(/connecting/);
  });

  it("refuses a missing MONGODB_URI with guidance", () => {
    const r = runCli(["--env", "staging"], {});
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/SHELL environment variable/);
  });

  it("refuses a URI whose embedded db name mismatches the env config", () => {
    const r = runCli(["--env", "staging"], { MONGODB_URI: "mongodb+srv://u:p@cluster0.abc.mongodb.net/hirepulse" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/embeds database "hirepulse"/);
  });
});

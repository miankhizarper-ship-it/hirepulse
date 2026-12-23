/**
 * Database target guards (Phase 7A-2 STEP 2).
 *
 * Pure functions shared by:
 *  - scripts/db-init.ts (deployment tool: staging/production Atlas targets)
 *  - the dev-only seed/verify scripts (localhost-only targets)
 *  - apps/api/tests/db-guard.test.ts (no real MongoDB involved)
 *
 * Rules:
 *  - Deployment mode (staging/production): the URI must come from the SHELL
 *    environment variable MONGODB_URI (never .dev.vars, never a CLI
 *    argument); it must not point at localhost; and any database name
 *    embedded in the URI must match the environment's configured
 *    MONGO_DB_NAME from apps/api/wrangler.jsonc.
 *  - Dev-seed mode: the URI MUST point at localhost/127.0.0.1 and the
 *    database name MUST contain "dev", "test", "e2e" or "scale", so fixtures
 *    can never land in a real Atlas database.
 *  - Secrets are never printed: parseMongoUri returns a masked rendering.
 */
export type DbEnv = "staging" | "production";

export class DbGuardError extends Error {}

// ---------------------------------------------------------------------------
// URI parsing / masking
// ---------------------------------------------------------------------------
export interface MongoUriInfo {
  scheme: string;
  hosts: string;
  hasCredentials: boolean;
  uriDbName: string | null;
  masked: string;
}

/**
 * Parse a MongoDB connection string. Tolerant: only the pieces the guards
 * need (scheme, credential presence, hosts, embedded db name) are extracted.
 */
export function parseMongoUri(uri: string): MongoUriInfo {
  const schemeMatch = uri.match(/^(mongodb(\+srv)?:\/\/)/);
  const scheme = schemeMatch ? schemeMatch[1]! : "";
  const rest = uri.slice(scheme.length);
  const at = rest.lastIndexOf("@");
  const hasCredentials = at !== -1;
  const afterCreds = hasCredentials ? rest.slice(at + 1) : rest;
  const slash = afterCreds.indexOf("/");
  const qmark = afterCreds.indexOf("?");
  const hostsPart =
    slash === -1 ? (qmark === -1 ? afterCreds : afterCreds.slice(0, qmark)) : afterCreds.slice(0, slash);
  let uriDbName: string | null = null;
  if (slash !== -1) {
    const afterSlash = afterCreds.slice(slash + 1);
    const end = afterSlash.indexOf("?");
    const rawName = (end === -1 ? afterSlash : afterSlash.slice(0, end)) || "";
    uriDbName = rawName ? decodeURIComponent(rawName) : null;
  }
  const creds = hasCredentials ? rest.slice(0, at) : "";
  const hasUser = hasCredentials && creds.includes(":") ? creds.slice(0, creds.indexOf(":")).length > 0 : hasCredentials;
  const masked = `${scheme}${hasUser ? "***:***@" : ""}${hostsPart}`;
  return { scheme, hosts: hostsPart, hasCredentials, uriDbName, masked };
}

// ---------------------------------------------------------------------------
// Deployment target guard (staging / production)
// ---------------------------------------------------------------------------
export interface DbTarget {
  info: MongoUriInfo;
  dbName: string;
}

function hostnamesOf(info: MongoUriInfo): string[] {
  return info.hosts
    .split(",")
    .map((h) => (h.includes("@") ? h.slice(h.lastIndexOf("@") + 1) : h).replace(/^\[|\](:\d+)?$/g, "").split(":")[0]!.toLowerCase())
    .filter(Boolean);
}

function isLocalHost(h: string): boolean {
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "0.0.0.0";
}

/**
 * Validate a staging/production database target.
 * Throws DbGuardError with an actionable message on any violation.
 */
export function resolveDbTarget(envName: DbEnv, uri: string | undefined, configDbName: string): DbTarget {
  if (!uri || !uri.trim()) {
    throw new DbGuardError(
      `MONGODB_URI is not set. It must come from the SHELL environment variable, e.g.\n` +
        `  export MONGODB_URI="mongodb+srv://..."   # never a CLI argument, never a file`,
    );
  }
  const info = parseMongoUri(uri.trim());
  if (!info.scheme) {
    throw new DbGuardError(
      "MONGODB_URI does not look like a mongodb:// or mongodb+srv:// URI (value never printed).",
    );
  }
  if (!info.hosts) {
    throw new DbGuardError("MONGODB_URI has no host part (value never printed).");
  }
  const hostnames = hostnamesOf(info);
  if (hostnames.some(isLocalHost)) {
    throw new DbGuardError(
      `Refusing: --env ${envName} must run against Atlas, but the URI points at localhost (${hostnames.join(", ")}). Local development belongs in the dev environment, not in deployment databases.`,
    );
  }
  if (info.uriDbName && info.uriDbName !== configDbName) {
    throw new DbGuardError(
      `Refusing: the URI embeds database "${info.uriDbName}" but --env ${envName} is configured for "${configDbName}" (wrangler env.${envName}.vars.MONGO_DB_NAME). Remove the database from the URI or fix the config.`,
    );
  }
  return { info, dbName: configDbName };
}

// ---------------------------------------------------------------------------
// Dev-seed guard
// ---------------------------------------------------------------------------
const DEV_DB_MARKERS = ["dev", "test", "e2e", "scale"] as const;

/**
 * Guard for seed / scale-seed / dev verify scripts: ONLY localhost and ONLY
 * a database whose name contains dev/test/e2e/scale. Anything else is a
 * mistake that could write fixtures into a real database.
 */
export function assertDevDatabase(uri: string, dbName: string): void {
  const info = parseMongoUri(uri.trim());
  const hostnames = hostnamesOf(info);
  const local = hostnames.length > 0 && hostnames.every(isLocalHost);
  if (!local) {
    throw new DbGuardError(
      `Refusing to run: this is a DEV-ONLY script and the URI host (${hostnames.join(", ") || "unknown"}) is not localhost/127.0.0.1. Seeding fixtures must never target a hosted database.`,
    );
  }
  const lower = dbName.toLowerCase();
  if (!DEV_DB_MARKERS.some((m) => lower.includes(m))) {
    throw new DbGuardError(
      `Refusing to run: database name "${dbName}" does not contain "dev", "test", "e2e" or "scale". Use a dedicated dev database, e.g. MONGO_DB_NAME=hirepulse_dev.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Production apply confirmation
// ---------------------------------------------------------------------------
export interface ProductionConfirmInput {
  dbName: string;
  yesProduction: boolean;
  confirmDb?: string;
  stdinIsTty: boolean;
}

export type ProductionConfirmResult =
  | { ok: true; needsPrompt: boolean }
  | { ok: false; reason: string; needsPrompt: false };

/**
 * Pure check for the production --apply gate: requires --yes-production and
 * either --confirm-db <name> (exact match) or an interactive prompt.
 */
export function checkProductionConfirm(input: ProductionConfirmInput): ProductionConfirmResult {
  if (!input.yesProduction) {
    return {
      ok: false,
      reason: "Refusing: production --apply requires the explicit flag --yes-production.",
      needsPrompt: false,
    };
  }
  if (input.confirmDb !== undefined) {
    return input.confirmDb === input.dbName
      ? { ok: true, needsPrompt: false }
      : {
          ok: false,
          reason: `Refusing: --confirm-db "${input.confirmDb}" does not match the configured database "${input.dbName}".`,
          needsPrompt: false,
        };
  }
  if (!input.stdinIsTty) {
    return {
      ok: false,
      reason: `Refusing: non-interactive shell - pass --confirm-db ${input.dbName} to confirm the target database.`,
      needsPrompt: false,
    };
  }
  return { ok: true, needsPrompt: true };
}

/** Masked "host + database" line to print before any connection. */
export function describeTarget(info: MongoUriInfo, dbName: string): string {
  return `${info.masked} (db: ${dbName})`;
}

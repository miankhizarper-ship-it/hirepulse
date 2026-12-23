/**
 * _headers generator (Phase 7A-1 STEP 2).
 *
 * Builds apps/web/dist/_headers from headers/_headers.template, filling the
 * real API origin and Clerk Frontend API origin into the CSP directives from
 * the environment values, and records the deployment environment in
 * dist/deploy-env.json for the strict check:prod-safety mode.
 *
 * CSP mode: CSP_MODE unset/"report" -> Content-Security-Policy-Report-Only
 * (default); CSP_MODE="enforce" -> Content-Security-Policy. See
 * docs/CSP-ENFORCEMENT.md before switching.
 *
 * CLI:
 *   npm run gen:headers                      (default/local values)
 *   npm run gen:headers -- --env staging     (reads apps/web/.env.staging)
 *   npm run gen:headers -- --env production
 *
 * The --env modes REQUIRE VITE_API_URL (https) and CLERK_FAPI_ORIGIN to be
 * set in apps/web/.env.<name> and fail with a clear error otherwise.
 * Exports are pure so tests (src/headers.test.ts) cover the same logic.
 */
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface HeadersEnvValues {
  /** Deployed Worker API origin (VITE_API_URL). */
  apiOrigin: string;
  /** Clerk Frontend API origin (CLERK_FAPI_ORIGIN). Optional for local builds. */
  clerkFapiOrigin?: string;
  /** "report" (default) or "enforce". */
  cspMode: "report" | "enforce";
}

export type DeployEnv = "default" | "staging" | "production";

// ---------------------------------------------------------------------------
// Minimal dotenv-style parser (KEY=VALUE, quotes stripped, # comments).
// ---------------------------------------------------------------------------
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/** Extract VITE_API_URL from a build env var map (cross-mode fallback). */
function pickApiOrigin(env: Record<string, string>): string | undefined {
  return env.VITE_API_URL || env.API_URL;
}

function isHttpsOrigin(origin: string): boolean {
  return /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin);
}

/**
 * Build the CSP directive value for the given environment values.
 * Keep in sync with headers/_headers.template (Clerk CSP guidance,
 * checked 2026-12).
 */
export function buildCsp(values: HeadersEnvValues): string {
  const fapi = values.clerkFapiOrigin?.replace(/\/$/, "");
  // Generic accounts.dev wildcard is only included when no custom FAPI
  // origin is configured (or the configured one IS a <instance>.clerk.
  // accounts.dev origin, e.g. https://clear-mammal-12.clerk.accounts.dev).
  const needsAccountsWildcard = !fapi || /\.clerk\.accounts\.dev$/i.test(fapi);
  const fapiScript = needsAccountsWildcard ? "https://*.clerk.accounts.dev" : fapi!;
  const fapiConnect = needsAccountsWildcard ? "https://*.clerk.accounts.dev" : fapi!;

  const scriptSrc = `'self' 'unsafe-inline' 'unsafe-eval' ${fapiScript} https://challenges.cloudflare.com https://*.protect.clerk.com`;
  const connectSrc = `'self' ${fapiConnect} https://*.protect.clerk.com:* https://challenges.cloudflare.com ${values.apiOrigin} https://api.cloudinary.com https://res.cloudinary.com`;
  const frameSrc = `https://challenges.cloudflare.com https://*.protect.clerk.com${needsAccountsWildcard ? " https://*.clerk.accounts.dev" : ` ${fapi}`}`;

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://img.clerk.com https://res.cloudinary.com",
    "font-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com",
    `connect-src ${connectSrc}`,
    "frame-src " + frameSrc,
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
  ].join("; ");
}

/** Render the complete _headers file content for the given values. */
export function renderHeaders(values: HeadersEnvValues): string {
  const template = readFileSync(join(webDir, "headers", "_headers.template"), "utf8");
  const csp = buildCsp(values);
  const headerLine =
    values.cspMode === "enforce"
      ? `Content-Security-Policy: ${csp}`
      : `Content-Security-Policy-Report-Only: ${csp}`;
  return template.replaceAll("{{CSP_HEADER_LINE}}", headerLine);
}

/** Resolve the environment values for a named mode. */
export function resolveEnvValues(envName: DeployEnv, baseDir: string = webDir): HeadersEnvValues {
  if (envName === "default") {
    return { apiOrigin: "http://localhost:8787", cspMode: "report" };
  }
  const envPath = join(baseDir, `.env.${envName}`);
  let env: Record<string, string> = {};
  try {
    env = parseEnvFile(readFileSync(envPath, "utf8"));
  } catch {
    throw new Error(
      `apps/web/.env.${envName} is missing - copy apps/web/.env.${envName}.example and fill the real values`,
    );
  }
  const apiOrigin = pickApiOrigin(env);
  if (!apiOrigin) {
    throw new Error(`apps/web/.env.${envName} must set VITE_API_URL (the deployed Worker origin)`);
  }
  if (!isHttpsOrigin(apiOrigin)) {
    throw new Error(`apps/web/.env.${envName}: VITE_API_URL must be an https origin for deployment, got "${apiOrigin}"`);
  }
  const fapi = env.CLERK_FAPI_ORIGIN?.replace(/\/$/, "");
  if (!fapi) {
    throw new Error(
      `apps/web/.env.${envName} must set CLERK_FAPI_ORIGIN (the Clerk Frontend API origin - shown on the Clerk dashboard) for the CSP`,
    );
  }
  if (!fapi.startsWith("https://")) {
    throw new Error(`apps/web/.env.${envName}: CLERK_FAPI_ORIGIN must be an https origin, got "${fapi}"`);
  }
  const cspMode = (env.CSP_MODE ?? "report").toLowerCase() === "enforce" ? "enforce" : "report";
  return { apiOrigin, clerkFapiOrigin: fapi, cspMode };
}

export interface GeneratedFiles {
  headersPath: string;
  deployEnvPath: string;
}

/** Write dist/_headers and dist/deploy-env.json for the named environment. */
export function generateDistHeaders(
  envName: DeployEnv,
  distDir?: string,
  baseDir: string = webDir,
): GeneratedFiles {
  const dist = distDir ?? join(webDir, "dist");
  const values = resolveEnvValues(envName, baseDir);
  const headers = renderHeaders(values);
  const headersPath = join(dist, "_headers");
  const deployEnvPath = join(dist, "deploy-env.json");
  writeFileSync(headersPath, headers);
  writeFileSync(
    deployEnvPath,
    `${JSON.stringify({ env: envName, cspMode: values.cspMode, apiOrigin: values.apiOrigin }, null, 2)}\n`,
  );
  return { headersPath, deployEnvPath };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function isMain(): boolean {
  const arg1 = process.argv[1];
  if (!arg1) return false;
  try {
    return realpathSync(arg1) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

function main(): void {
  const args = process.argv.slice(2);
  let envName: DeployEnv = "default";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--env") {
      const value = args[i + 1];
      if (value !== "default" && value !== "staging" && value !== "production") {
        console.error("--env must be default, staging or production");
        process.exit(2);
      }
      envName = value;
      i++;
    } else {
      console.error(`unknown argument: ${args[i]} (usage: generate-headers [--env default|staging|production])`);
      process.exit(2);
    }
  }
  try {
    const { headersPath, deployEnvPath } = generateDistHeaders(envName);
    const values = resolveEnvValues(envName);
    console.log(`generated ${headersPath}`);
    console.log(`generated ${deployEnvPath}`);
    console.log(
      `env=${envName} api=${values.apiOrigin} fapi=${values.clerkFapiOrigin ?? "(accounts.dev wildcard)"} csp=${values.cspMode}`,
    );
  } catch (err) {
    console.error(`FAIL: ${(err as Error).message}`);
    process.exit(1);
  }
}

if (isMain()) {
  main();
}

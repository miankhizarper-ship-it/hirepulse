/**
 * Production-safety checks (Phase 4 + 6A STEP 10 + Phase 7A-1 STEP 1/2).
 *
 * The library exports pure check functions so the CLI (check-prod-safety.ts)
 * and the test suite (apps/api/tests/prod-safety.test.ts) share one code
 * path. The CLI prints the same "ok:" / "FAIL:" lines as before and exits 1
 * on any failure.
 *
 * Checks (always on):
 *  1. wrangler.jsonc must not reference MOCK_* anywhere.
 *  2. The `env.staging` / `env.production` wrangler sections must not contain
 *     MOCK vars, dev-auth flags or localhost values (Phase 7A-1: "vars" are
 *     NOT inherited, so each env section is scanned separately).
 *  3. .dev.vars.example must keep MOCK_CLERK_AUTH commented out.
 *  4. The built web bundle must not contain the Clerk mock module/flag or
 *     the dev candidate id.
 *  5. vite.config.ts must gate the alias on development mode AND the flag.
 *  6. Secret scan: repo source + built bundles must not contain credentials.
 *  7. No root 404.html in web source or output - Cloudflare Pages falls back
 *     to index.html for SPA deep links only while NO root 404.html exists.
 *
 * Strict mode (--strict-env <staging|production>, used by the deploy
 * wrappers) additionally fails while the target environment is still
 * unconfigured:
 *  8. wrangler env.<name> section has no placeholder values (YOUR-*, *.example).
 *  9. apps/web/.env.<name> exists (required to build that environment).
 * 10. dist/deploy-env.json exists and names the same environment.
 * 11. The built web bundle has no localhost URLs and no placeholder tokens
 *     (proves VITE_API_URL/VITE_CLERK_PUBLISHABLE_KEY were really injected).
 * 12. dist/_headers was generated for this environment and embeds the real
 *     API origin (no unresolved {{TOKENS}}).
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export type DeployEnv = "staging" | "production";

export interface SafetyOptions {
  /** Repo root (contains apps/, scripts/, ...). */
  root: string;
  /** Strict deployment mode: verify the named environment is fully configured. */
  strictEnv?: DeployEnv;
  /**
   * Strict scope: "api" verifies only the wrangler env section (deploying
   * the Worker), "web" (default) also verifies the built web dist + .env
   * file + generated headers.
   */
  strictScope?: "api" | "web";
}

export interface SafetyResult {
  failures: string[];
  passes: string[];
}

function scanDir(
  dir: string,
  extensions: string[],
  visit: (path: string, content: string) => void,
): void {
  const walk = (d: string): void => {
    let entries: string[] = [];
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }
    for (const name of entries) {
      const full = join(d, name);
      let st: import("node:fs").Stats;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(full);
      else if (extensions.some((e) => name.endsWith(e))) {
        try {
          visit(full, readFileSync(full, "utf8"));
        } catch {
          /* unreadable file: skip */
        }
      }
    }
  };
  walk(dir);
}

// ---------------------------------------------------------------------------
// JSONC parsing (comment + trailing-comma tolerant) for wrangler.jsonc.
// ---------------------------------------------------------------------------
/** Strip // line comments (outside string literals) from JSONC text. */
export function stripJsoncComments(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      // Skip to end of line.
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++; // consume the closing '/'
      continue;
    }
    out += ch;
  }
  return out;
}

/** Parse a JSONC document (comments removed; trailing commas tolerated). */
export function parseJsonc(text: string): unknown {
  const stripped = stripJsoncComments(text).replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(stripped);
}

export interface WranglerEnvInfo {
  wranglerRaw: string;
  envSection?: Record<string, unknown>;
}

/** Read wrangler.jsonc and extract the named `env` section (or top level). */
export function readWranglerEnv(root: string, envName?: string): WranglerEnvInfo {
  const wranglerPath = join(root, "apps/api/wrangler.jsonc");
  const wranglerRaw = readFileSync(wranglerPath, "utf8");
  if (!envName) return { wranglerRaw };
  const config = parseJsonc(wranglerRaw) as { env?: Record<string, unknown> };
  const section = config.env?.[envName];
  if (!section || typeof section !== "object") {
    throw new Error(`wrangler.jsonc has no "env.${envName}" section`);
  }
  return { wranglerRaw, envSection: section as Record<string, unknown> };
}

/** Serialized vars/ratelimits of an env section, for forbidden-value scans. */
export function envSectionText(section: Record<string, unknown>): string {
  return JSON.stringify(section);
}

// ---------------------------------------------------------------------------
// Forbidden-value patterns.
// ---------------------------------------------------------------------------
export const DEV_VALUE_PATTERNS: Array<[string, RegExp]> = [
  ["MOCK variable", /MOCK_/],
  ["mock-auth flag", /mock-clerk|MOCK_CLERK_AUTH/i],
  ["localhost value", /localhost|127\.0\.0\.1/],
];

/** Values that mark a not-yet-configured deployment (strict mode). */
export const PLACEHOLDER_PATTERNS: Array<[string, RegExp]> = [
  ["YOUR- placeholder", /YOUR-/],
  ["PLACEHOLDER marker", /PLACEHOLDER/i],
  ["replace_me marker", /replace_me/i],
  [".example domain", /\.example\b/],
  ["TODO marker", /TODO/],
];

/**
 * Dev-fallback signatures for the BUILT BUNDLE (strict mode). Deliberately
 * narrower than DEV_VALUE_PATTERNS: third-party SDKs (Clerk) legitimately
 * contain plain "http://localhost" URL-resolution fallbacks, so only OUR
 * fallback origins (with ports) prove the env vars were not injected.
 */
export const BUNDLE_DEV_PATTERNS: Array<[string, RegExp]> = [
  ["dev API fallback (http://localhost:8787)", /http:\/\/localhost:8787/],
  ["dev web origin (http://localhost:5173)", /http:\/\/localhost:5173/],
];

/**
 * Placeholder markers for the BUILT BUNDLE (strict mode). Case-sensitive and
 * narrower than PLACEHOLDER_PATTERNS: JSX `placeholder:` attributes (lowercase)
 * and RFC-2606 example URLs in UI helper text are legitimate bundle content.
 */
export const BUNDLE_PLACEHOLDER_PATTERNS: Array<[string, RegExp]> = [
  ["YOUR- placeholder", /YOUR-/],
  ["PLACEHOLDER marker (uppercase)", /PLACEHOLDER/],
  // Bare "replace_me" is Clerk SDK's own key-validation literal; match only
  // an actually unconfigured publishable key value.
  ["unconfigured Clerk key (pk_*_replace_me)", /pk_(test|live)_replace_me/],
];

// ---------------------------------------------------------------------------
// Main entry point.
// ---------------------------------------------------------------------------
export function runProdSafetyChecks(options: SafetyOptions): SafetyResult {
  const { root, strictEnv, strictScope = "web" } = options;
  const failures: string[] = [];
  const passes: string[] = [];

  const fail = (message: string): void => {
    failures.push(message);
  };
  const pass = (message: string): void => {
    passes.push(message);
  };
  const rel = (full: string): string => full.startsWith(root + "/") ? full.slice(root.length + 1) : full;

  // --- 1. wrangler.jsonc: no MOCK references anywhere ----------------------
  let wranglerRaw = "";
  try {
    const info = readWranglerEnv(root);
    wranglerRaw = info.wranglerRaw;
  } catch (err) {
    fail(`cannot read apps/api/wrangler.jsonc: ${(err as Error).message}`);
  }
  if (wranglerRaw.includes("MOCK")) {
    fail("apps/api/wrangler.jsonc references MOCK_* - remove dev-only vars from production config");
  } else {
    pass("wrangler.jsonc has no MOCK_* references");
  }

  // --- 2. staging/production env sections: no dev values -------------------
  for (const envName of ["staging", "production"] as const) {
    try {
      const { envSection } = readWranglerEnv(root, envName);
      const text = envSectionText(envSection!);
      const hits = DEV_VALUE_PATTERNS.filter(([, re]) => re.test(text)).map(([label]) => label);
      if (hits.length) {
        fail(`wrangler env.${envName} contains dev-only values (${hits.join(", ")}) - deployable envs must never point at localhost or enable mock auth`);
      } else {
        pass(`wrangler env.${envName} is free of MOCK/localhost dev values`);
      }
    } catch (err) {
      fail(`wrangler env.${envName}: ${(err as Error).message}`);
    }
  }

  // --- 3. .dev.vars.example -------------------------------------------------
  const devVarsPath = join(root, "apps/api/.dev.vars.example");
  if (!existsSync(devVarsPath)) {
    fail("apps/api/.dev.vars.example missing");
  } else {
    const devVarsExample = readFileSync(devVarsPath, "utf8");
    const uncommentedMock = devVarsExample
      .split("\n")
      .some((l) => !l.trim().startsWith("#") && l.includes("MOCK_CLERK_AUTH"));
    if (uncommentedMock) fail(".dev.vars.example sets MOCK_CLERK_AUTH uncommented");
    else pass(".dev.vars.example keeps MOCK_CLERK_AUTH commented");
  }

  // --- 4. built web bundle: dev-auth markers --------------------------------
  const dist = join(root, "apps/web/dist");
  if (!existsSync(dist)) {
    pass("web dist not built yet (bundle marker check skipped - run the web build)");
  } else {
    const markers = ["clerkMock", "VITE_MOCK_CLERK", "user_seed_candidate", "mock:user_"];
    const hits: string[] = [];
    scanDir(dist, [".js", ".html", ".css"], (full, content) => {
      for (const marker of markers) {
        if (content.includes(marker)) hits.push(`${marker} in ${rel(full)}`);
      }
    });
    if (hits.length) fail(`web bundle contains dev-auth markers: ${hits.join("; ")}`);
    else pass("web bundle is free of dev-auth mock markers");
  }

  // --- 5. vite alias gating -------------------------------------------------
  const viteConfigPath = join(root, "apps/web/vite.config.ts");
  if (!existsSync(viteConfigPath)) {
    fail("apps/web/vite.config.ts missing");
  } else {
    const viteConfig = readFileSync(viteConfigPath, "utf8");
    const gated =
      viteConfig.includes('mode === "development"') &&
      viteConfig.includes("VITE_MOCK_CLERK") &&
      viteConfig.includes("clerkMock.tsx");
    if (!gated) fail("vite.config.ts does not gate the Clerk mock alias on development mode + VITE_MOCK_CLERK");
    else pass("vite.config.ts gates the Clerk mock alias on development mode + VITE_MOCK_CLERK");
  }

  // --- 6. secret scans -------------------------------------------------------
  const SECRET_PATTERNS: Array<[string, RegExp]> = [
    ["Clerk secret key (sk_live_/sk_test_)", /sk_(live|test)_[A-Za-z0-9]{20,}/],
    ["svix signing secret (whsec_)", /whsec_[A-Za-z0-9+/=]{16,}/],
    ["MongoDB URI with credentials", /mongodb(\+srv)?:\/\/[^\s/:@]+:[^\s/@]+@/],
    ["private key block", /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
    ["Cloudinary api_secret assignment", /api_secret\s*[:=]\s*["'][A-Za-z0-9_-]{16,}/],
    ["generic hardcoded secret assignment", /(API_SECRET|API_KEY|CLIENT_SECRET)\s*[:=]\s*["'][A-Za-z0-9_+/-]{24,}["']/],
  ];
  const SOURCE_SKIP_DIRS = ["node_modules", ".git", "dist", "dist-web", "build", "coverage", ".tools", "data"];
  function scanSources(dir: string, relPath: string, hits: string[]): void {
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (SOURCE_SKIP_DIRS.includes(name)) continue;
      const full = join(dir, name);
      const relFull = relPath ? join(relPath, name) : name;
      let st: import("node:fs").Stats;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        scanSources(full, relFull, hits);
      } else if (
        st.isFile() &&
        (name.endsWith(".ts") || name.endsWith(".tsx") || name.endsWith(".js") || name.endsWith(".json") || name.endsWith(".html") || name.endsWith(".css") || name === ".dev.vars" || name.startsWith(".env"))
      ) {
        const content = readFileSync(full, "utf8");
        for (const [label, re] of SECRET_PATTERNS) {
          // This file contains the pattern LITERALS; test files deliberately
          // contain FAKE credentials (sk_test_mock, whsec_test_...) which are
          // not secrets - scanned bundles cover the real exposure surface.
          if (relFull.includes("check-prod-safety") || relFull.includes("prod-safety-lib")) continue;
          if (relFull.startsWith("apps/") && relFull.split("/").includes("tests")) continue;
          if (re.test(content)) hits.push(`${label} in ${relFull}`);
        }
      }
    }
  }
  const sourceHits: string[] = [];
  scanSources(root, "", sourceHits);
  if (sourceHits.length) fail(`secret scan (source): ${sourceHits.join("; ")}`);
  else pass("secret scan: no credentials in repo source");

  const bundleDirs = ["apps/web/dist", "apps/api/dist", "apps/api/build"].filter((d) => existsSync(join(root, d)));
  const bundleHits: string[] = [];
  for (const dir of bundleDirs) {
    scanDir(join(root, dir), [".js", ".html", ".css"], (full, content) => {
      for (const [label, re] of SECRET_PATTERNS) {
        if (re.test(content)) bundleHits.push(`${label} in ${rel(full)}`);
      }
    });
  }
  if (bundleHits.length) fail(`secret scan (bundles): ${bundleHits.join("; ")}`);
  else pass(bundleDirs.length ? "secret scan: built bundles clean" : "secret scan: no built bundles present (run builds first)");

  // --- 7. 404.html guard (Phase 7A-1: Pages SPA fallback) --------------------
  for (const candidate of ["apps/web/public/404.html", "apps/web/dist/404.html"]) {
    if (existsSync(join(root, candidate))) {
      fail(`${candidate} exists - a root 404.html disables the Cloudflare Pages SPA fallback for deep links; delete it (the app renders its own NotFoundPage)`);
    }
  }
  if (!existsSync(join(root, "apps/web/public/404.html")) && !existsSync(join(root, "apps/web/dist/404.html"))) {
    pass("no root 404.html in web source or output (Pages SPA fallback intact)");
  }

  // --- Strict deployment checks (8-12) ---------------------------------------
  if (strictEnv) {
    const envName = strictEnv;

    // 8. env section fully configured (no placeholders). [api + web scope]
    try {
      const { envSection } = readWranglerEnv(root, envName);
      const text = envSectionText(envSection!);
      const hits = PLACEHOLDER_PATTERNS.filter(([, re]) => re.test(text)).map(([label]) => label);
      if (hits.length) {
        fail(`wrangler env.${envName} still contains placeholder values (${hits.join(", ")}) - edit apps/api/wrangler.jsonc with the real values before deploying`);
      } else {
        pass(`wrangler env.${envName} has real values (no placeholders)`);
      }
    } catch (err) {
      fail(`wrangler env.${envName}: ${(err as Error).message}`);
    }

    // 9-12. Web build verification (web scope only - the API deploy wrapper
    // must not require a web dist).
    if (strictScope !== "api") {
      // 9. apps/web/.env.<name> exists.
      const webEnvFile = join(root, `apps/web/.env.${envName}`);
      if (!existsSync(webEnvFile)) {
        fail(`apps/web/.env.${envName} missing - copy apps/web/.env.${envName}.example and fill the real values`);
      } else {
        pass(`apps/web/.env.${envName} present`);
      }

      // 10. dist/deploy-env.json names the same environment.
      const deployEnvPath = join(dist, "deploy-env.json");
      if (!existsSync(deployEnvPath)) {
        fail(`apps/web/dist/deploy-env.json missing - the dist was not built with "npm run build:${envName} -w apps/web"`);
      } else {
        try {
          const meta = JSON.parse(readFileSync(deployEnvPath, "utf8")) as { env?: string };
          if (meta.env !== envName) {
            fail(`apps/web/dist was built for "${meta.env ?? "unknown"}", not "${envName}" - rebuild with npm run build:${envName} -w apps/web`);
          } else {
            pass(`dist was built for the "${envName}" environment`);
          }
        } catch (err) {
          fail(`cannot parse apps/web/dist/deploy-env.json: ${(err as Error).message}`);
        }
      }

      // 11. built bundle: no dev fallbacks, no placeholders (proves env vars injected).
      if (existsSync(dist)) {
        const forbidden = [...BUNDLE_DEV_PATTERNS, ...BUNDLE_PLACEHOLDER_PATTERNS];
        const hits: string[] = [];
        scanDir(dist, [".js", ".html", ".css"], (full, content) => {
          for (const [label, re] of forbidden) {
            if (re.test(content)) hits.push(`${label} in ${rel(full)}`);
          }
        });
        if (hits.length) {
          fail(`deployed web bundle contains dev/placeholder values: ${hits.slice(0, 6).join("; ")}${hits.length > 6 ? ` (+${hits.length - 6} more)` : ""} - rebuild with the real apps/web/.env.${envName}`);
        } else {
          pass(`deployed web bundle has no localhost/placeholder values (${envName})`);
        }
      }

      // 12. dist/_headers generated for this environment with the real API origin.
      const headersPath = join(dist, "_headers");
      if (!existsSync(headersPath)) {
        fail("apps/web/dist/_headers missing - regenerate with npm run gen:headers -w apps/web");
      } else {
        const headersRaw = readFileSync(headersPath, "utf8");
        const problems: string[] = [];
        if (headersRaw.includes("{{")) problems.push("unresolved {{TOKENS}}");
        if (!/content-security-policy(-report-only)?:/i.test(headersRaw)) problems.push("no CSP header");
        if (!headersRaw.includes("X-Content-Type-Options: nosniff")) problems.push("missing X-Content-Type-Options");
        if (problems.length) fail(`apps/web/dist/_headers invalid: ${problems.join(", ")}`);
        else pass("dist/_headers is generated and complete");
      }
    }
  }

  return { failures, passes };
}

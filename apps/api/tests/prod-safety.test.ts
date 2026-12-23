/**
 * Production-safety check tests (Phase 7A-1 STEP 1/2).
 *
 * Runs the real CLI (scripts/check-prod-safety.ts) via tsx against small
 * fixture trees in a temp dir, so the tests exercise the exact same code
 * path used by CI and the deploy wrappers:
 *  - clean fixture passes;
 *  - MOCK / localhost values in wrangler env.staging / env.production FAIL;
 *  - a root 404.html in web source FAILS (Pages SPA fallback guard);
 *  - strict mode FAILS while placeholders remain, dist/deploy-env.json
 *    mismatches, or the built bundle contains localhost;
 *  - a fully configured strict environment passes.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tsxCli = join(repoRoot, "node_modules", ".bin", "tsx");
const cliScript = join(repoRoot, "scripts", "check-prod-safety.ts");

/** Minimal wrangler config fixture. `envVars` overrides per-env vars. */
function wranglerConfig(envVars: Record<string, Record<string, string>>): string {
  const section = (name: string): string => {
    const vars = envVars[name] ?? {
      WEB_ORIGIN: "https://hirepulse.fixture-domain.test",
      MONGO_DB_NAME: `hirepulse_${name}`,
      CLOUDINARY_CLOUD_NAME: "fixture-cloud",
    };
    const lines = Object.entries(vars)
      .map(([k, v]) => `        "${k}": "${v}"`)
      .join(",\n");
    return `      "${name}": {
        "name": "hirepulse-api-${name}",
        "observability": { "enabled": true },
        "vars": {
${lines}
        },
        "ratelimits": [
          { "name": "RL_APPLY", "namespace_id": "${name === "staging" ? "2001" : "3001"}", "simple": { "limit": 3, "period": 60 } }
        ]
      }`;
  };
  return `{
    "name": "hirepulse-api-dev",
    "main": "src/index.ts",
    "compatibility_date": "2026-12-11",
    "compatibility_flags": ["nodejs_compat"],
    "vars": { "WEB_ORIGIN": "http://localhost:5173" },
    "env": {
${section("staging")},
${section("production")}
    }
  }`;
}

const DEV_VARS = `MONGODB_URI="mongodb://localhost:27017"
CLERK_SECRET_KEY="sk_test_replace_me"
# MOCK_CLERK_AUTH="1"
`;

const VITE_CONFIG = `export default {
  // mode === "development" gate marker
  gate: "VITE_MOCK_CLERK",
  alias: "clerkMock.tsx",
};`;

function makeFixture(wrangler: string, extra: (root: string) => void): string {
  const root = mkdtempSync(join(tmpdir(), "hirepulse-safety-"));
  mkdirSync(join(root, "apps/api"), { recursive: true });
  mkdirSync(join(root, "apps/web"), { recursive: true });
  writeFileSync(join(root, "apps/api/wrangler.jsonc"), wrangler);
  writeFileSync(join(root, "apps/api/.dev.vars.example"), DEV_VARS);
  writeFileSync(join(root, "apps/web/vite.config.ts"), VITE_CONFIG);
  extra(root);
  return root;
}

function runCli(fixture: string, ...args: string[]): { status: number; output: string } {
  const res = spawnSync(tsxCli, [cliScript, "--root", fixture, ...args], {
    encoding: "utf8",
    timeout: 60_000,
  });
  return { status: res.status ?? -1, output: `${res.stdout ?? ""}${res.stderr ?? ""}` };
}

describe("check:prod-safety (CLI, fixture-based)", () => {
  it("clean fixture passes", () => {
    const fixture = makeFixture(wranglerConfig({}), () => {});
    try {
      const { status, output } = runCli(fixture);
      expect(status, output).toBe(0);
      expect(output).toContain("env.staging is free of MOCK/localhost");
      expect(output).toContain("env.production is free of MOCK/localhost");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("FAILS when a localhost value appears in env.staging", () => {
    const fixture = makeFixture(
      wranglerConfig({ staging: { WEB_ORIGIN: "http://localhost:5173" } }),
      () => {},
    );
    try {
      const { status, output } = runCli(fixture);
      expect(status).toBe(1);
      expect(output).toContain("env.staging contains dev-only values");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("FAILS when MOCK_CLERK_AUTH appears in env.production", () => {
    const fixture = makeFixture(
      wranglerConfig({ production: { MOCK_CLERK_AUTH: "1" } }),
      () => {},
    );
    try {
      const { status, output } = runCli(fixture);
      expect(status).toBe(1);
      expect(output).toContain("env.production contains dev-only values");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("FAILS when a root 404.html exists in web source", () => {
    const fixture = makeFixture(wranglerConfig({}), (root) => {
      mkdirSync(join(root, "apps/web/public"), { recursive: true });
      writeFileSync(join(root, "apps/web/public/404.html"), "<html>404</html>");
    });
    try {
      const { status, output } = runCli(fixture);
      expect(status).toBe(1);
      expect(output).toContain("404.html");
      expect(output).toContain("SPA fallback");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("strict mode FAILS while placeholder values remain", () => {
    const fixture = makeFixture(
      wranglerConfig({ staging: { CLOUDINARY_CLOUD_NAME: "YOUR-CLOUD-NAME" } }),
      (root) => {
        writeFileSync(join(root, "apps/web/.env.staging"), 'VITE_API_URL="https://api.fixture-domain.test"');
      },
    );
    try {
      const { status, output } = runCli(fixture, "--strict-env", "staging");
      expect(status).toBe(1);
      expect(output).toContain("placeholder values");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("strict mode FAILS on deploy-env.json environment mismatch", () => {
    const fixture = makeFixture(
      wranglerConfig({
        production: {
          WEB_ORIGIN: "https://hirepulse.fixture-domain.test",
          MONGO_DB_NAME: "hirepulse",
          CLOUDINARY_CLOUD_NAME: "fixture-cloud",
        },
      }),
      (root) => {
        writeFileSync(join(root, "apps/web/.env.production"), 'VITE_API_URL="https://api.fixture.test"');
        mkdirSync(join(root, "apps/web/dist/assets"), { recursive: true });
        writeFileSync(join(root, "apps/web/dist/deploy-env.json"), JSON.stringify({ env: "staging" }));
        writeFileSync(join(root, "apps/web/dist/assets/index.js"), 'const api="https://api.fixture.test";');
        writeFileSync(
          join(root, "apps/web/dist/_headers"),
          "/*\n  X-Content-Type-Options: nosniff\n  Content-Security-Policy-Report-Only: default-src 'self'\n",
        );
      },
    );
    try {
      const { status, output } = runCli(fixture, "--strict-env", "production");
      expect(status).toBe(1);
      expect(output).toContain('built for "staging", not "production"');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("strict mode FAILS when the built bundle contains localhost", () => {
    const fixture = makeFixture(
      wranglerConfig({
        production: {
          WEB_ORIGIN: "https://hirepulse.fixture-domain.test",
          MONGO_DB_NAME: "hirepulse",
          CLOUDINARY_CLOUD_NAME: "fixture-cloud",
        },
      }),
      (root) => {
        writeFileSync(join(root, "apps/web/.env.production"), 'VITE_API_URL="https://api.fixture.test"');
        mkdirSync(join(root, "apps/web/dist/assets"), { recursive: true });
        writeFileSync(join(root, "apps/web/dist/deploy-env.json"), JSON.stringify({ env: "production" }));
        writeFileSync(
          join(root, "apps/web/dist/assets/index.js"),
          'const fallback="http://localhost:8787";const api="https://api.fixture.test";',
        );
        writeFileSync(
          join(root, "apps/web/dist/_headers"),
          "/*\n  X-Content-Type-Options: nosniff\n  Content-Security-Policy-Report-Only: default-src 'self'\n",
        );
      },
    );
    try {
      const { status, output } = runCli(fixture, "--strict-env", "production");
      expect(status).toBe(1);
      expect(output).toContain("dev/placeholder values");
      expect(output).toContain("dev API fallback (http://localhost:8787)");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("a fully configured strict environment passes", () => {
    const fixture = makeFixture(
      wranglerConfig({
        production: {
          WEB_ORIGIN: "https://hirepulse.fixture-domain.test",
          MONGO_DB_NAME: "hirepulse",
          CLOUDINARY_CLOUD_NAME: "fixture-cloud",
        },
      }),
      (root) => {
        writeFileSync(join(root, "apps/web/.env.production"), 'VITE_API_URL="https://api.fixture.test"');
        mkdirSync(join(root, "apps/web/dist/assets"), { recursive: true });
        writeFileSync(join(root, "apps/web/dist/deploy-env.json"), JSON.stringify({ env: "production" }));
        writeFileSync(join(root, "apps/web/dist/assets/index.js"), 'const api="https://api.fixture.test";');
        writeFileSync(
          join(root, "apps/web/dist/_headers"),
          "/*\n  X-Content-Type-Options: nosniff\n  Content-Security-Policy-Report-Only: default-src 'self'\n",
        );
      },
    );
    try {
      const { status, output } = runCli(fixture, "--strict-env", "production");
      expect(status, output).toBe(0);
      expect(output).toContain('dist was built for the "production" environment');
      expect(output).toContain("has real values (no placeholders)");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("strict --scope api passes without a web dist (API deploy wrapper)", () => {
    const fixture = makeFixture(
      wranglerConfig({
        production: {
          WEB_ORIGIN: "https://hirepulse.fixture-domain.test",
          MONGO_DB_NAME: "hirepulse",
          CLOUDINARY_CLOUD_NAME: "fixture-cloud",
        },
      }),
      () => {},
    );
    try {
      const { status, output } = runCli(fixture, "--strict-env", "production", "--scope", "api");
      expect(status, output).toBe(0);
      expect(output).toContain("has real values (no placeholders)");
      expect(output).not.toContain("deploy-env.json");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

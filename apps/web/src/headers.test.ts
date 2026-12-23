/**
 * _headers generator tests (Phase 7A-1 STEP 2).
 *
 * The static public/_headers file was replaced by build-time generation:
 * apps/web/scripts/generate-headers.ts fills headers/_headers.template with
 * the real API origin + Clerk Frontend API origin and picks the CSP header
 * name from CSP_MODE. These tests assert the generated file has the right
 * origins and mode for each environment and that every required security
 * header exists.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCsp,
  generateDistHeaders,
  renderHeaders,
  resolveEnvValues,
  type HeadersEnvValues,
} from "../scripts/generate-headers";

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, "..");

/** Parse a Cloudflare Pages _headers file into { pattern: {name: value} }. */
function parseHeaders(text: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  let current: string | null = null;
  for (const lineRaw of text.split("\n")) {
    const line = lineRaw.trim();
    if (!line || line.startsWith("#")) continue;
    if (!line.startsWith("/") && !line.includes(":")) continue;
    if (!line.includes(":") || line.startsWith("/")) {
      current = line;
      out[current!] = {};
      continue;
    }
    const idx = line.indexOf(":");
    const name = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (current) out[current]![name.toLowerCase()] = value;
  }
  return out;
}

const DEFAULTS: HeadersEnvValues = { apiOrigin: "http://localhost:8787", cspMode: "report" };
const STAGING: HeadersEnvValues = {
  apiOrigin: "https://api.staging-hirepulse.test",
  clerkFapiOrigin: "https://staging-instance.clerk.accounts.dev",
  cspMode: "report",
};
const CUSTOM_FAPI: HeadersEnvValues = {
  apiOrigin: "https://api.hirepulse.test",
  clerkFapiOrigin: "https://clerk.hirepulse.test",
  cspMode: "enforce",
};

describe("headers generator", () => {
  it("default build: Report-Only CSP with the localhost API origin and accounts.dev wildcard", () => {
    const raw = renderHeaders(DEFAULTS);
    const root = parseHeaders(raw)["/*"] ?? {};
    expect(root["content-security-policy-report-only"]).toBeDefined();
    expect(root["content-security-policy"]).toBeUndefined();
    const csp = root["content-security-policy-report-only"]!;
    expect(csp).toContain("http://localhost:8787");
    expect(csp).toContain("https://*.clerk.accounts.dev");
    expect(csp).not.toContain("{{");
  });

  it("required security headers exist and are single-line", () => {
    const root = parseHeaders(renderHeaders(STAGING))["/*"] ?? {};
    expect(root["x-content-type-options"]).toBe("nosniff");
    expect(root["x-frame-options"]).toBe("DENY");
    expect(root["referrer-policy"]).toBe("no-referrer");
    expect(root["cross-origin-opener-policy"]).toBe("same-origin");
    expect(root["cross-origin-embedder-policy"]).toBe("credentialless");
    expect(root["strict-transport-security"]).toMatch(/max-age=\d+/);
    expect(root["permissions-policy"]).toContain("camera=()");
    for (const [name, value] of Object.entries(root)) {
      expect(value.length, `header ${name} must not be empty`).toBeGreaterThan(0);
      expect(value.includes("\n")).toBe(false);
    }
  });

  it("staging CSP embeds the real API and Clerk Frontend API origins", () => {
    const csp = buildCsp(STAGING);
    expect(csp).toContain("https://api.staging-hirepulse.test");
    // accounts.dev FAPI keeps the generic wildcard in script/connect.
    expect(csp).toContain("https://*.clerk.accounts.dev");
    expect(csp).toContain("https://*.protect.clerk.com:*");
    expect(csp).toContain("https://challenges.cloudflare.com");
    expect(csp).toContain("https://img.clerk.com");
    expect(csp).toContain("https://res.cloudinary.com");
    expect(csp).toContain("https://api.cloudinary.com");
    expect(csp).toContain("fonts.gstatic.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("worker-src 'self' blob:");
  });

  it("a custom Clerk FAPI origin replaces the accounts.dev wildcard", () => {
    const csp = buildCsp(CUSTOM_FAPI);
    expect(csp).toContain("https://clerk.hirepulse.test");
    expect(csp).not.toContain("*.clerk.accounts.dev");
    expect(csp).toContain("https://api.hirepulse.test");
  });

  it("CSP_MODE=enforce switches to the enforcing header and drops Report-Only", () => {
    const raw = renderHeaders(CUSTOM_FAPI);
    const root = parseHeaders(raw)["/*"] ?? {};
    expect(root["content-security-policy"]).toBeDefined();
    expect(root["content-security-policy-report-only"]).toBeUndefined();
    expect(root["content-security-policy"]).toContain("default-src 'self'");
  });

  it("resolveEnvValues reads .env.<name> files (parser handles quotes/comments)", () => {
    const dir = mkdtempSync(join(tmpdir(), "hirepulse-headers-"));
    try {
      writeFileSync(
        join(dir, ".env.staging"),
        [
          "# comment",
          'VITE_API_URL="https://api.staging-hirepulse.test"',
          "CLERK_FAPI_ORIGIN='https://staging-instance.clerk.accounts.dev'",
          "CSP_MODE=enforce",
        ].join("\n"),
      );
      const values = resolveEnvValues("staging", dir);
      expect(values.apiOrigin).toBe("https://api.staging-hirepulse.test");
      expect(values.clerkFapiOrigin).toBe("https://staging-instance.clerk.accounts.dev");
      expect(values.cspMode).toBe("enforce");
      expect(renderHeaders(values)).toContain("Content-Security-Policy: ");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolveEnvValues fails loudly for missing/incomplete deployment env files", () => {
    const dir = mkdtempSync(join(tmpdir(), "hirepulse-headers-"));
    try {
      // Missing file.
      expect(() => resolveEnvValues("staging", dir)).toThrow(/\.env\.staging/);
      // Missing VITE_API_URL.
      writeFileSync(join(dir, ".env.production"), 'VITE_CLERK_PUBLISHABLE_KEY="pk_live_fixture"');
      expect(() => resolveEnvValues("production", dir)).toThrow(/VITE_API_URL/);
      // http:// origin refused for deployment envs.
      writeFileSync(join(dir, ".env.production"), 'VITE_API_URL="http://localhost:8787"');
      expect(() => resolveEnvValues("production", dir)).toThrow(/https origin/);
      // Missing CLERK_FAPI_ORIGIN.
      writeFileSync(join(dir, ".env.production"), 'VITE_API_URL="https://api.hirepulse.test"');
      expect(() => resolveEnvValues("production", dir)).toThrow(/CLERK_FAPI_ORIGIN/);
      // default mode needs no file.
      const def = resolveEnvValues("default");
      expect(def.apiOrigin).toBe("http://localhost:8787");
      expect(def.cspMode).toBe("report");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("generateDistHeaders writes dist/_headers and dist/deploy-env.json", () => {
    const dist = mkdtempSync(join(tmpdir(), "hirepulse-dist-"));
    try {
      const { headersPath, deployEnvPath } = generateDistHeaders("default", dist);
      const headers = readFileSync(headersPath, "utf8");
      expect(headers).toContain("Content-Security-Policy-Report-Only: ");
      expect(headers).toContain("http://localhost:8787");
      expect(headers).not.toContain("{{");
      const meta = JSON.parse(readFileSync(deployEnvPath, "utf8")) as {
        env: string;
        cspMode: string;
        apiOrigin: string;
      };
      expect(meta.env).toBe("default");
      expect(meta.cspMode).toBe("report");
      expect(meta.apiOrigin).toBe("http://localhost:8787");
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it("the template file exists and lists the tokens the generator fills", () => {
    const template = readFileSync(join(webDir, "headers", "_headers.template"), "utf8");
    expect(template).toContain("{{CSP_HEADER_LINE}}");
    expect(template).toContain("X-Content-Type-Options: nosniff");
    expect(template).toContain("Strict-Transport-Security:");
    expect(template).toContain("Permissions-Policy:");
    // The template lives OUTSIDE public/ so it is never shipped unresolved.
    expect(template).toContain("generate-headers.ts");
  });
});

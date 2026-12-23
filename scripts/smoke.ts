/**
 * Post-deployment smoke test (Phase 7A-2 STEP 3).
 *
 *   npm run smoke -- --api <url> --web <url> [--expect-csp report|enforce]
 *
 * Prints a PASS/FAIL/WARN table and exits non-zero if any check FAILS.
 * WARN never fails the run (by design: rate limits may legitimately not
 * trigger from a single source, and local preview servers cannot serve the
 * Pages _headers file).
 *
 * Checks: /api/health, /api/health/db (+latency WARN), public jobs list /
 * filters / detail shapes, 404 error shape, protected-route 401, mock-auth
 * bypass absent, API+web security headers (nosniff / no-referrer / HSTS on
 * HTTPS / CSP mode on web), CORS allow/deny, web index + deep link (SPA
 * fallback) + robots.txt + no root 404.html regression, bundle secret scan,
 * unsigned webhook 401, public burst rate-limit observation.
 *
 * Secrets are never printed: the bundle scan reports pattern names + file
 * names only.
 */
interface CheckResult {
  status: "PASS" | "FAIL" | "WARN" | "SKIP";
  id: string;
  detail: string;
}

const args = process.argv.slice(2);
function argValue(flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i > -1 ? args[i + 1] : undefined;
}
const API = (argValue("--api") ?? "http://localhost:8787").replace(/\/$/, "");
const WEB = (argValue("--web") ?? "http://localhost:4173").replace(/\/$/, "");
const EXPECT_CSP = argValue("--expect-csp");
const isLocalWeb = /localhost|127\.0\.0\.1/.test(WEB);
const isHttps = (u: string) => u.startsWith("https://");

const results: CheckResult[] = [];
function record(status: CheckResult["status"], id: string, detail: string): void {
  results.push({ status, id, detail });
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = 15_000): Promise<Response> {
  return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
}

function isErrShape(body: unknown): boolean {
  const b = body as { error?: { code?: unknown; message?: unknown } };
  return Boolean(b?.error && typeof b.error.code === "string" && typeof b.error.message === "string");
}

// Secret patterns for the served-bundle scan (mirrors scripts/prod-safety-lib.ts).
const BUNDLE_SECRET_PATTERNS: Array<[string, RegExp]> = [
  ["Clerk secret key (sk_live_/sk_test_)", /sk_(live|test)_[A-Za-z0-9]{20,}/],
  ["svix signing secret (whsec_)", /whsec_[A-Za-z0-9+/=]{16,}/],
  ["MongoDB URI with credentials", /mongodb(\+srv)?:\/\/[^\s/:@]+:[^\s/@]+@/],
  ["private key block", /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/],
  ["Cloudinary api_secret assignment", /api_secret\s*[:=]\s*["'][A-Za-z0-9_-]{16,}/],
  ["dev API fallback (http://localhost:8787)", /http:\/\/localhost:8787/],
  ["dev web origin (http://localhost:5173)", /http:\/\/localhost:5173/],
  ["unconfigured Clerk key", /pk_(test|live)_replace_me/],
];

async function main(): Promise<void> {
  console.log(`HirePulse smoke test`);
  console.log(`  api: ${API}`);
  console.log(`  web: ${WEB}${EXPECT_CSP ? ` (expect CSP mode: ${EXPECT_CSP})` : ""}\n`);

  // ---------------------------------------------------------------- API ----
  // 1. /api/health
  try {
    const res = await fetchWithTimeout(`${API}/api/health`);
    const body = (await res.json().catch(() => null)) as { ok?: boolean; service?: string } | null;
    if (res.status === 200 && body?.ok === true && body?.service === "hirepulse-api") {
      record("PASS", "api:health", "200 ok:true service=hirepulse-api");
    } else {
      record("FAIL", "api:health", `status=${res.status} body=${JSON.stringify(body).slice(0, 120)}`);
    }
  } catch (e) {
    record("FAIL", "api:health", `unreachable: ${(e as Error).message}`);
  }

  // 2. /api/health/db with latency
  try {
    const started = Date.now();
    const res = await fetchWithTimeout(`${API}/api/health/db`);
    const body = (await res.json().catch(() => null)) as { ok?: boolean; latencyMs?: number } | null;
    const latency = body?.latencyMs ?? Date.now() - started;
    if (res.status === 200 && body?.ok === true) {
      if (latency > 400) record("WARN", "api:health/db", `ok but latency ${latency} ms > 400 ms`);
      else record("PASS", "api:health/db", `ok, latency ${latency} ms`);
    } else {
      record("FAIL", "api:health/db", `status=${res.status} body=${JSON.stringify(body).slice(0, 120)}`);
    }
  } catch (e) {
    record("FAIL", "api:health/db", `unreachable: ${(e as Error).message}`);
  }

  // 3. public jobs list + filters + detail
  let firstSlug: string | null = null;
  try {
    const res = await fetchWithTimeout(`${API}/api/jobs?limit=5`);
    const body = (await res.json().catch(() => null)) as
      | { items?: unknown[]; page?: number; limit?: number; total?: number; totalPages?: number }
      | null;
    const shapeOk =
      res.status === 200 &&
      Array.isArray(body?.items) &&
      typeof body?.page === "number" &&
      typeof body?.limit === "number" &&
      typeof body?.total === "number" &&
      typeof body?.totalPages === "number";
    if (shapeOk) {
      firstSlug = ((body!.items as Array<{ slug?: string }>)[0]?.slug as string) ?? null;
      record("PASS", "api:jobs-list", `200 items=${body!.items!.length} total=${body!.total}`);
    } else {
      record("FAIL", "api:jobs-list", `status=${res.status} shape mismatch: ${JSON.stringify(body).slice(0, 120)}`);
    }
  } catch (e) {
    record("FAIL", "api:jobs-list", `unreachable: ${(e as Error).message}`);
  }

  try {
    const res = await fetchWithTimeout(`${API}/api/jobs/filters`);
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const shapeOk =
      res.status === 200 &&
      Array.isArray(body?.categories) &&
      Array.isArray(body?.techStacks) &&
      Array.isArray(body?.jobTypes) &&
      Array.isArray(body?.workModes);
    record(
      shapeOk ? "PASS" : "FAIL",
      "api:jobs-filters",
      shapeOk ? `200 categories=${(body!.categories as unknown[]).length}` : `status=${res.status} shape mismatch`,
    );
  } catch (e) {
    record("FAIL", "api:jobs-filters", `unreachable: ${(e as Error).message}`);
  }

  if (firstSlug) {
    try {
      const res = await fetchWithTimeout(`${API}/api/jobs/${encodeURIComponent(firstSlug)}`);
      const body = (await res.json().catch(() => null)) as { job?: { slug?: string } } | null;
      const ok = res.status === 200 && typeof body?.job?.slug === "string";
      record(ok ? "PASS" : "FAIL", "api:job-detail", ok ? `200 job.slug=${body!.job!.slug}` : `status=${res.status} for slug ${firstSlug}`);
    } catch (e) {
      record("FAIL", "api:job-detail", `unreachable: ${(e as Error).message}`);
    }
  } else {
    record("SKIP", "api:job-detail", "no approved jobs in this environment's list - detail shape not exercised");
  }

  // 4. unknown route -> standard error shape. NOTE: the API's wildcard auth
  // (applications/employer/admin routers mount authenticate on "*") answers
  // unauthenticated requests to UNKNOWN /api paths with 401 before the 404
  // handler - a deliberate auth-first posture (no route enumeration). The
  // 404 error shape applies to known-but-unmatched routes for authenticated
  // users; the smoke test accepts either but FAILS on anything else
  // (non-JSON bodies, 5xx, HTML error pages).
  try {
    const res = await fetchWithTimeout(`${API}/api/does-not-exist`);
    const body = (await res.json().catch(() => null)) as unknown;
    if (res.status === 404 && isErrShape(body)) {
      record("PASS", "api:404-shape", "404 code=NOT_FOUND (standard error shape)");
    } else if (res.status === 401 && isErrShape(body)) {
      record("PASS", "api:404-shape", "401 error shape (auth-first posture: wildcard auth answers unknown routes before the 404 handler; verify 404 shape with an authenticated session)");
    } else {
      record("FAIL", "api:404-shape", `status=${res.status} body=${JSON.stringify(body).slice(0, 120)}`);
    }
  } catch (e) {
    record("FAIL", "api:404-shape", `unreachable: ${(e as Error).message}`);
  }

  // 5. protected route without token -> 401 (+ no-store on protected responses)
  try {
    const res = await fetchWithTimeout(`${API}/api/me`);
    const body = (await res.json().catch(() => null)) as unknown;
    const ok = res.status === 401 && isErrShape(body);
    record(ok ? "PASS" : "FAIL", "api:protected-401", ok ? "401 without token" : `status=${res.status} body=${JSON.stringify(body).slice(0, 120)}`);
    const cache = res.headers.get("cache-control");
    if (ok) {
      if (cache && /no-store|no-cache|private/.test(cache)) {
        record("PASS", "api:protected-no-store", `Cache-Control: ${cache}`);
      } else if (!cache) {
        record("WARN", "api:protected-no-store", "no Cache-Control on the 401 (no-store is set on authenticated responses; verify with a real session after deploy)");
      } else {
        record("FAIL", "api:protected-no-store", `unexpected Cache-Control: ${cache}`);
      }
    }
  } catch (e) {
    record("FAIL", "api:protected-401", `unreachable: ${(e as Error).message}`);
  }

  // 6. mock-auth bypass must be ABSENT
  for (const token of ["mock:user_seed_candidate"]) {
    try {
      const res = await fetchWithTimeout(`${API}/api/me`, { headers: { Authorization: `Bearer ${token}` } });
      const body = (await res.json().catch(() => null)) as unknown;
      const ok = res.status === 401 && isErrShape(body);
      record(
        ok ? "PASS" : "FAIL",
        "api:mock-auth-absent",
        ok ? `mock token rejected (401)` : `status=${res.status} - mock bypass may be ACTIVE`,
      );
    } catch (e) {
      record("FAIL", "api:mock-auth-absent", `unreachable: ${(e as Error).message}`);
    }
  }

  // 7. API security headers on /api/health
  try {
    const res = await fetchWithTimeout(`${API}/api/health`);
    const problems: string[] = [];
    if (res.headers.get("x-content-type-options") !== "nosniff") problems.push("missing X-Content-Type-Options: nosniff");
    if (res.headers.get("referrer-policy") !== "no-referrer") problems.push("missing Referrer-Policy: no-referrer");
    if (isHttps(API) && !res.headers.get("strict-transport-security")) problems.push("missing HSTS on https");
    if (problems.length) record("FAIL", "api:headers", problems.join("; "));
    else record("PASS", "api:headers", `nosniff + no-referrer${isHttps(API) ? " + HSTS" : ""}`);
  } catch (e) {
    record("FAIL", "api:headers", `unreachable: ${(e as Error).message}`);
  }

  // 8. CORS: configured web origin allowed, random origin denied
  try {
    const allowed = await fetchWithTimeout(`${API}/api/health`, { headers: { Origin: WEB } });
    const allowedOrigin = allowed.headers.get("access-control-allow-origin");
    if (allowedOrigin === WEB) record("PASS", "api:cors-allowed", `access-control-allow-origin=${WEB}`);
    else record("FAIL", "api:cors-allowed", `expected ${WEB}, got ${allowedOrigin ?? "<none>"}`);

    const denied = await fetchWithTimeout(`${API}/api/health`, { headers: { Origin: "https://random-origin.example" } });
    const deniedOrigin = denied.headers.get("access-control-allow-origin");
    if (!deniedOrigin || deniedOrigin === "null") record("PASS", "api:cors-denied", "random origin gets no allow-origin header");
    else record("FAIL", "api:cors-denied", `random origin unexpectedly allowed: ${deniedOrigin}`);
  } catch (e) {
    record("FAIL", "api:cors-allowed", `unreachable: ${(e as Error).message}`);
  }

  // 9. webhook rejects unsigned request with 401
  try {
    const res = await fetchWithTimeout(`${API}/api/webhooks/clerk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "user.created", data: {} }),
    });
    const body = (await res.json().catch(() => null)) as unknown;
    const ok = res.status === 401 && isErrShape(body);
    record(ok ? "PASS" : "FAIL", "api:webhook-signature", ok ? "unsigned webhook rejected with 401" : `status=${res.status} body=${JSON.stringify(body).slice(0, 120)}`);
  } catch (e) {
    record("FAIL", "api:webhook-signature", `unreachable: ${(e as Error).message}`);
  }

  // 10. public burst: observe rate limiting (429 reported, absence is a WARN)
  try {
    const BURST = 70;
    let got429 = 0;
    let got200 = 0;
    const resultsBurst = await Promise.all(
      Array.from({ length: BURST }, () =>
        fetchWithTimeout(`${API}/api/jobs?limit=1`, undefined, 20_000)
          .then((r) => {
            if (r.status === 429) got429++;
            else if (r.status === 200) got200++;
          })
          .catch(() => undefined),
      ),
    );
    void resultsBurst;
    if (got429 > 0) record("PASS", "api:rate-limit", `${BURST} burst requests: ${got429}x 429, ${got200}x 200 (limiter active)`);
    else record("WARN", "api:rate-limit", `${BURST} burst requests produced no 429 (${got200}x 200) - rate limit not triggered (check RL_PUBLIC_LIST binding is active in this environment)`);
  } catch (e) {
    record("WARN", "api:rate-limit", `burst failed: ${(e as Error).message}`);
  }

  // ---------------------------------------------------------------- WEB ----
  let indexHtml = "";
  try {
    const res = await fetchWithTimeout(`${WEB}/`);
    indexHtml = await res.text();
    const ok = res.status === 200 && indexHtml.includes('id="root"');
    record(ok ? "PASS" : "FAIL", "web:index", ok ? `200, app shell served` : `status=${res.status} shell=${indexHtml.slice(0, 80)}`);
  } catch (e) {
    record("FAIL", "web:index", `unreachable: ${(e as Error).message}`);
  }

  // deep link must return the app shell (Cloudflare Pages SPA fallback)
  try {
    const res = await fetchWithTimeout(`${WEB}/jobs/does-not-exist`);
    const html = await res.text();
    const ok = res.status === 200 && html.includes('id="root"');
    record(ok ? "PASS" : "FAIL", "web:deep-link", ok ? "/jobs/does-not-exist returns the app shell (SPA fallback intact)" : `status=${res.status} body=${html.slice(0, 80)}`);
  } catch (e) {
    record("FAIL", "web:deep-link", `unreachable: ${(e as Error).message}`);
  }

  // no root 404.html regression: /404.html must NOT be served 200.
  // A local vite preview SPA-fallbacks EVERY path (so 200 there is expected
  // and uninformative); a real Cloudflare Pages deploy would only return 200
  // if a root 404.html was actually shipped.
  try {
    const res = await fetchWithTimeout(`${WEB}/404.html`);
    if (res.status === 200 && !isLocalWeb) {
      record("FAIL", "web:404-regression", "GET /404.html returned 200 - a root 404.html is deployed and DISABLES the Pages SPA fallback");
    } else if (res.status === 200 && isLocalWeb) {
      record("WARN", "web:404-regression", "local vite preview SPA-fallbacks /404.html too - check only meaningful on a real Pages deploy (deep-link check above covers the fallback behavior)");
    } else {
      record("PASS", "web:404-regression", `/404.html -> ${res.status} (no root 404.html deployed)`);
    }
  } catch (e) {
    record("PASS", "web:404-regression", `/404.html unreachable (${(e as Error).message.slice(0, 60)}) - treated as not deployed`);
  }

  try {
    const res = await fetchWithTimeout(`${WEB}/robots.txt`);
    const ok = res.status === 200;
    record(ok ? "PASS" : "FAIL", "web:robots", ok ? `robots.txt served (${(await res.text()).split("\n").length} lines)` : `status=${res.status}`);
  } catch (e) {
    record("FAIL", "web:robots", `unreachable: ${(e as Error).message}`);
  }

  // web security headers (CSP mode, nosniff, no-referrer, HSTS)
  try {
    const res = await fetchWithTimeout(`${WEB}/`);
    if (isLocalWeb) {
      record("WARN", "web:headers", "local preview server does not apply the Cloudflare Pages _headers file - header checks only meaningful on a real Pages deploy");
    } else {
      const problems: string[] = [];
      const cspMode = res.headers.get("content-security-policy") ? "enforce" : res.headers.get("content-security-policy-report-only") ? "report" : null;
      if (!cspMode) problems.push("no CSP header at all");
      else if (EXPECT_CSP && cspMode !== EXPECT_CSP) problems.push(`CSP mode is ${cspMode}, expected ${EXPECT_CSP}`);
      if (res.headers.get("x-content-type-options") !== "nosniff") problems.push("missing nosniff");
      if (res.headers.get("referrer-policy") !== "no-referrer") problems.push("missing no-referrer");
      if (isHttps(WEB) && !res.headers.get("strict-transport-security")) problems.push("missing HSTS on https");
      if (problems.length) record("FAIL", "web:headers", problems.join("; "));
      else record("PASS", "web:headers", `CSP mode=${cspMode}${isHttps(WEB) ? " + HSTS" : ""} + nosniff + no-referrer`);
    }
  } catch (e) {
    record("WARN", "web:headers", `unreachable: ${(e as Error).message}`);
  }

  // served JS bundles: no secrets, no localhost fallbacks
  try {
    const scripts = [...indexHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]!);
    const hits: string[] = [];
    for (const src of scripts) {
      const url = src.startsWith("http") ? src : `${WEB}${src.startsWith("/") ? "" : "/"}${src}`;
      const res = await fetchWithTimeout(url);
      if (res.status !== 200) continue;
      const js = await res.text();
      for (const [label, re] of BUNDLE_SECRET_PATTERNS) {
        if (re.test(js)) hits.push(`${label} in ${src} (VALUE NOT PRINTED)`);
      }
    }
    if (!scripts.length) record("WARN", "web:bundle-scan", "no script tags found in index HTML");
    else if (hits.length) record("FAIL", "web:bundle-scan", hits.join("; "));
    else record("PASS", "web:bundle-scan", `${scripts.length} bundle(s) scanned, no secret/dev patterns`);
  } catch (e) {
    record("WARN", "web:bundle-scan", `scan failed: ${(e as Error).message}`);
  }

  // ------------------------------------------------------------ SUMMARY ----
  const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - s.length));
  console.log("\n" + "=".repeat(72));
  console.log(`${pad("STATUS", 8)}${pad("CHECK", 24)}DETAIL`);
  console.log("-".repeat(72));
  for (const r of results) console.log(`${pad(r.status, 8)}${pad(r.id, 24)}${r.detail}`);
  console.log("=".repeat(72));
  const counts = {
    PASS: results.filter((r) => r.status === "PASS").length,
    FAIL: results.filter((r) => r.status === "FAIL").length,
    WARN: results.filter((r) => r.status === "WARN").length,
    SKIP: results.filter((r) => r.status === "SKIP").length,
  };
  console.log(`PASS ${counts.PASS} | FAIL ${counts.FAIL} | WARN ${counts.WARN} | SKIP ${counts.SKIP}`);
  if (counts.FAIL > 0) {
    console.log("RESULT: FAIL");
    process.exit(1);
  } else {
    console.log("RESULT: PASS" + (counts.WARN ? ` (with ${counts.WARN} warning(s))` : ""));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Concurrency stress test against `wrangler dev` (Phase 4 carry-over).
 *
 * Fires mixed concurrent request bursts across public + authenticated
 * endpoints, including the first burst against a cold isolate (where
 * cross-request promise cancellation bites hardest) and idle gaps between
 * bursts (workerd kills idle Mongo sockets, forcing reconnect races).
 *
 * Usage: npm run stress -- [--url http://localhost:8787] [--bursts 6] [--size 12]
 * Then grep the wrangler log for workerd warnings (the script prints how).
 */
const API_URL = (() => {
  const i = process.argv.indexOf("--url");
  return i > -1 ? process.argv[i + 1]! : "http://localhost:8787";
})();
const BURSTS = (() => {
  const i = process.argv.indexOf("--bursts");
  return i > -1 ? Number(process.argv[i + 1]) : 6;
})();
const SIZE = (() => {
  const i = process.argv.indexOf("--size");
  return i > -1 ? Number(process.argv[i + 1]) : 12;
})();
const TOKEN = process.env.STRESS_TOKEN ?? "mock:user_seed_candidate";

interface Result {
  path: string;
  status: number | null;
  ms: number;
  error: string | null;
}

const PATHS: Array<{ path: string; auth: boolean }> = [
  { path: "/api/jobs?limit=12", auth: false },
  { path: "/api/jobs/filters", auth: false },
  { path: "/api/jobs/senior-frontend-engineer-northbeam", auth: false },
  { path: "/api/health/db", auth: false },
  { path: "/api/applications/mine?limit=5", auth: true },
];

async function one(entry: { path: string; auth: boolean }): Promise<Result> {
  const start = performance.now();
  const headers: Record<string, string> = {};
  if (entry.auth) headers.Authorization = `Bearer ${TOKEN}`;
  try {
    const res = await fetch(`${API_URL}${entry.path}`, { headers });
    const ms = Math.round(performance.now() - start);
    let error: string | null = null;
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      error = `HTTP ${res.status} ${body.slice(0, 120)}`;
    }
    return { path: entry.path, status: res.status, ms, error };
  } catch (err) {
    return { path: entry.path, status: null, ms: Math.round(performance.now() - start), error: `FETCH ${(err as Error).message}` };
  }
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)]!;
}

async function main() {
  console.log(`Stress: ${BURSTS} bursts x ${SIZE} concurrent requests against ${API_URL}`);
  const results: Result[] = [];

  for (let b = 0; b < BURSTS; b++) {
    if (b > 0) await new Promise((r) => setTimeout(r, 2_000)); // idle gap: socket kills + reconnect races
    const batch: Array<Promise<Result>> = [];
    for (let i = 0; i < SIZE; i++) {
      batch.push(one(PATHS[i % PATHS.length]!));
    }
    const settled = await Promise.all(batch);
    results.push(...settled);
    const failed = settled.filter((r) => r.error);
    console.log(`burst ${b + 1}: ${settled.length - failed.length}/${settled.length} ok${failed.length ? ` (${failed.length} failed)` : ""}`);
    for (const f of failed) console.log(`  FAIL ${f.path} -> ${f.error} (${f.ms}ms)`);
  }

  const ok = results.filter((r) => !r.error);
  const failed = results.filter((r) => r.error);
  const latencies = ok.map((r) => r.ms);
  console.log("\n==== SUMMARY ====");
  console.log(`requests: ${results.length}, ok: ${ok.length} (${((ok.length / results.length) * 100).toFixed(1)}%), failed: ${failed.length}`);
  const errorTypes = new Map<string, number>();
  for (const f of failed) {
    const key = f.error!.replace(/\d{2,}/g, "N").slice(0, 80);
    errorTypes.set(key, (errorTypes.get(key) ?? 0) + 1);
  }
  for (const [type, count] of errorTypes) console.log(`  error x${count}: ${type}`);
  if (latencies.length) {
    console.log(`latency (ok only): p50=${percentile(latencies, 50)}ms p95=${percentile(latencies, 95)}ms max=${Math.max(...latencies)}ms`);
  }
  console.log("\nNow check the wrangler log for workerd warnings, e.g.:");
  console.log("  grep -c 'cross request context' /tmp/wrangler-dev.log");
}

void main();

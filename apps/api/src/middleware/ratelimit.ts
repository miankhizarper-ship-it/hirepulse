/**
 * Rate limiting abstraction (Phase 6A STEP 4).
 *
 * ONE mechanism used everywhere: `rateLimit(bucket, opts)` middleware and the
 * underlying `checkRateLimit(env, bucket, key)`.
 *
 * Production path: Cloudflare Workers Rate Limiting binding (per docs at
 * developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/ -
 * checked 2026-12: `ratelimits` in wrangler config with `simple.limit` and
 * `simple.period` restricted to 10 or 60 seconds; `limit({key})` returns
 * `{ success }`; eventually-consistent, local per datacenter; requires
 * Wrangler >= 4.36.0). Bindings are optional on Env: when absent the
 * in-memory fixed-window fallback is used (dev, tests, undeployed builds).
 *
 * The limiter is ABUSE PROTECTION only. The real safety net remains DB-level
 * enforcement (unique indexes, ownership filters, moderation state).
 *
 * Every failure returns 429 with Retry-After and the standard error shape.
 */
import type { Context, MiddlewareHandler } from "hono";
import type { Env } from "../env";
import { ERROR_CODES, jsonError } from "../lib/errors";

export type RateLimitBucket =
  | "apply"
  | "uploads_sign"
  | "job_create"
  | "public_list"
  | "admin_writes"
  | "admin_reads"
  | "employer_writes"
  | "employer_reads"
  | "company_writes"
  | "me_writes"
  | "webhooks"
  | "auth_fails";

/** Cloudflare Rate Limiting binding shape (workers-types `RateLimit`). */
export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The Env keys of the per-bucket bindings (all optional). */
export const BUCKET_BINDING: Record<RateLimitBucket, string> = {
  apply: "RL_APPLY",
  uploads_sign: "RL_UPLOADS_SIGN",
  job_create: "RL_JOB_CREATE",
  public_list: "RL_PUBLIC_LIST",
  admin_writes: "RL_ADMIN_WRITES",
  admin_reads: "RL_ADMIN_READS",
  employer_writes: "RL_EMPLOYER_WRITES",
  employer_reads: "RL_EMPLOYER_READS",
  company_writes: "RL_COMPANY_WRITES",
  me_writes: "RL_ME_WRITES",
  webhooks: "RL_WEBHOOKS",
  auth_fails: "RL_AUTH_FAILS",
};

/** Fallback window/limit per bucket (also documents the intended ceiling). */
export const BUCKET_FALLBACK: Record<RateLimitBucket, { limit: number; windowSeconds: number }> = {
  apply: { limit: 10, windowSeconds: 3600 },
  uploads_sign: { limit: 30, windowSeconds: 60 },
  job_create: { limit: 20, windowSeconds: 86_400 },
  public_list: { limit: 60, windowSeconds: 60 },
  admin_writes: { limit: 60, windowSeconds: 60 },
  admin_reads: { limit: 300, windowSeconds: 60 },
  employer_writes: { limit: 60, windowSeconds: 60 },
  employer_reads: { limit: 100, windowSeconds: 60 },
  company_writes: { limit: 5, windowSeconds: 3600 },
  me_writes: { limit: 20, windowSeconds: 60 },
  webhooks: { limit: 120, windowSeconds: 60 },
  auth_fails: { limit: 20, windowSeconds: 300 },
};

interface BucketState {
  count: number;
  windowStart: number;
}

const buckets = new Map<string, BucketState>();
const MAX_KEYS = 10_000;

function prune(now: number, windowMs: number): void {
  if (buckets.size < MAX_KEYS) return;
  for (const [key, bucket] of buckets) {
    if (now - bucket.windowStart >= windowMs) buckets.delete(key);
  }
}

export interface RateLimitResult {
  ok: boolean;
  /** Seconds the client should wait (Retry-After). */
  retryAfterSeconds: number;
  /** Which implementation decided (binding | memory) - for logs/tests. */
  backend: "binding" | "memory";
}

/**
 * Core decision function. Production uses the Workers Rate Limiting binding
 * when the bucket's binding is configured; everything else falls back to the
 * in-memory fixed window (per isolate - best effort, NOT a hard global quota).
 */
export async function checkRateLimit(
  env: Env,
  bucket: RateLimitBucket,
  key: string,
  overrides?: { limit: number; windowSeconds: number },
): Promise<RateLimitResult> {
  const bindingName = BUCKET_BINDING[bucket];
  const binding = (env as unknown as Record<string, RateLimitBinding | undefined>)[bindingName];
  if (binding && typeof binding.limit === "function") {
    try {
      const outcome = await binding.limit({ key: `${bucket}:${key}` });
      // The binding only has {10,60}s periods; Retry-After uses the fallback
      // window as the client-facing hint (capped at the binding period).
      const windowSeconds = overrides?.windowSeconds ?? BUCKET_FALLBACK[bucket].windowSeconds;
      return {
        ok: outcome.success,
        retryAfterSeconds: outcome.success ? 0 : Math.min(windowSeconds, 60),
        backend: "binding",
      };
    } catch {
      // Binding misconfigured/unavailable: fall through to memory limiter
      // rather than failing the request (limiter is abuse protection only).
    }
  }
  const { limit, windowSeconds } = overrides ?? BUCKET_FALLBACK[bucket];
  const windowMs = windowSeconds * 1_000;
  const now = Date.now();
  prune(now, windowMs);
  const stateKey = `${bucket}:${key}`;
  const state = buckets.get(stateKey);
  if (!state || now - state.windowStart >= windowMs) {
    buckets.set(stateKey, { count: 1, windowStart: now });
    return { ok: true, retryAfterSeconds: 0, backend: "memory" };
  }
  if (state.count >= limit) {
    return { ok: false, retryAfterSeconds: Math.ceil((state.windowStart + windowMs - now) / 1_000), backend: "memory" };
  }
  state.count += 1;
  return { ok: true, retryAfterSeconds: 0, backend: "memory" };
}

function clientKey(c: Context): string {
  const clerkId = (c.get as (k: string) => unknown)?.("clerkId");
  if (typeof clerkId === "string" && clerkId) return `u:${clerkId}`;
  return `ip:${c.req.header("CF-Connecting-IP") ?? c.req.header("X-Forwarded-For") ?? "unknown"}`;
}

/**
 * Middleware form used on routes: 429 with Retry-After + standard error shape.
 * `overrides` lets a route tighten the fallback limits; in production the
 * configured binding decides (the fallback applies only where it is absent).
 */
export function rateLimit(bucket: RateLimitBucket, overrides?: { limit: number; windowSeconds: number }): MiddlewareHandler {
  return async (c, next) => {
    const result = await checkRateLimit(c.env, bucket, clientKey(c), overrides);
    if (!result.ok) {
      c.header("Retry-After", String(result.retryAfterSeconds));
      return jsonError(c, 429, ERROR_CODES.RATE_LIMITED, `Too many requests. Retry in ${result.retryAfterSeconds}s.`, {
        bucket,
        retryAfterSeconds: result.retryAfterSeconds,
      });
    }
    await next();
    return;
  };
}

/** Test helper: clear in-memory buckets. */
export function resetRateLimiter(): void {
  buckets.clear();
}

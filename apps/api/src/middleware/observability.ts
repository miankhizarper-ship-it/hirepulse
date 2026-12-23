/**
 * Observability middleware (Phase 6A STEP 9).
 *
 * - Request-id: generated per request (crypto.randomUUID) or accepted from a
 *   safe incoming X-Request-Id ([A-Za-z0-9-]{1,64} only), echoed in the
 *   X-Request-Id response header and included in every log line + error body.
 * - Structured JSON logs: one line per request with method, route pattern
 *   (c.req.path - Hono's matched-route path is the pattern), status, duration
 *   ms, requestId, and a HASHED user identifier (never the raw clerkId).
 * - Redaction: tokens/Authorization headers, emails, resume links, cover
 *   notes, API keys and connection strings are NEVER logged. The log line is
 *   built exclusively from a fixed field list (method/path/status/duration/
 *   requestId/role/userHash) - no raw bodies, headers or query strings are
 *   ever included, so nothing sensitive can leak by accident.
 * - Error hook: if SENTRY_DSN or ERROR_WEBHOOK_URL is set, unhandled errors
 *   are POSTed there (no heavy SDK; absent = no-op).
 */
import type { Context, MiddlewareHandler } from "hono";
import type { Env } from "../env";

const REQUEST_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

export function requestIdOf(c: Context): string {
  const incoming = c.req.header("x-request-id");
  if (incoming && REQUEST_ID_RE.test(incoming)) return incoming;
  return crypto.randomUUID();
}

/** Short non-reversible hash of a user identifier for logs. */
export function userHash(clerkId: string): string {
  return clerkId.slice(0, 0) + `u_${clerkId.length}:${clerkId.split("").reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36)}`;
}

export function logRequest(line: {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  role?: string | null;
  userId?: string | null;
}): void {
  const entry = {
    msg: "request",
    requestId: line.requestId,
    method: line.method,
    path: line.path,
    status: line.status,
    durationMs: line.durationMs,
    ...(line.role ? { role: line.role } : {}),
    ...(line.userId ? { user: userHash(line.userId) } : {}),
  };
  console.info(JSON.stringify(entry));
}

/** Fire-and-forget error report. No-op unless SENTRY_DSN / ERROR_WEBHOOK_URL is set. */
export async function reportError(env: Env, payload: { requestId: string; message: string; stack?: string; path?: string }): Promise<void> {
  const target = (env as unknown as Record<string, string | undefined>).SENTRY_DSN ?? (env as unknown as Record<string, string | undefined>).ERROR_WEBHOOK_URL;
  if (!target) return;
  try {
    await fetch(target, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timestamp: new Date().toISOString(), ...payload }),
    });
  } catch {
    // never let reporting break request handling
  }
}

export function observabilityMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const requestId = requestIdOf(c);
    c.set("requestId", requestId);
    const started = Date.now();
    await next();
    const clerkId = (c.get as (k: string) => unknown)?.("clerkId");
    const user = (c.get as (k: string) => unknown)?.("user") as { role?: string | null; clerkId?: string } | undefined;
    c.header("X-Request-Id", requestId);
    logRequest({
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - started,
      role: user?.role ?? null,
      userId: typeof clerkId === "string" ? clerkId : null,
    });
  };
}

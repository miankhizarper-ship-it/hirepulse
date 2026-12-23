/**
 * Global middleware: secure headers, CORS, JSON error handler and 404 handler.
 */
import { cors } from "hono/cors";
import type { Context, ErrorHandler, NotFoundHandler } from "hono";
import type { Env } from "../env";
import { ERROR_CODES, errorBody } from "../lib/errors";

/** Conservative security headers on every response. */
export async function secureHeadersMiddleware(c: Context<{ Bindings: Env }>, next: () => Promise<void>): Promise<void> {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  // Phase 6A: API responses tell browsers not to leak referrers at all.
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cross-Origin-Opener-Policy", "same-origin");
  // API responses are JSON fetched with CORS, never embeddable cross-origin.
  c.header("Cross-Origin-Resource-Policy", "same-origin");
  c.header(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  );
  // HSTS matters only once the API is served over HTTPS in production.
  const proto = c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "");
  if (proto === "https") {
    c.header("Strict-Transport-Security", "max-age=15552000");
  }
  // Authenticated responses are private: never cacheable by any cache.
  // Public endpoints keep their own explicit public caching headers.
  const clerkId = (c.get as (k: string) => unknown)?.("clerkId");
  if (typeof clerkId === "string" && clerkId) {
    c.header("Cache-Control", "no-store");
  }
}

export function corsMiddleware(env: Env) {
  // Strict: only the configured web origin may call the API from a browser.
  // In local dev the Vite origin (http://localhost:5173) is allowed in
  // addition when the WEB_ORIGIN is not already it.
  const origins = [env.WEB_ORIGIN];
  if (env.WEB_ORIGIN !== "http://localhost:5173") origins.push("http://localhost:5173");
  return cors({
    origin: origins,
    allowMethods: ["GET", "POST", "PATCH", "OPTIONS"],
    allowHeaders: ["Authorization", "Content-Type"],
    maxAge: 86400,
    credentials: false,
  });
}

export const errorHandler: ErrorHandler<{ Bindings: Env }> = (err, c) => {
  // Full error is logged server-side only; the response NEVER contains stack
  // traces or internals, in every mode.
  console.error(`[error] ${c.req.method} ${c.req.path}`, err);
  const requestId = (c.get as (k: string) => unknown)?.("requestId");
  const body = errorBody(ERROR_CODES.INTERNAL, "Something went wrong. Please try again.");
  if (typeof requestId === "string" && requestId) {
    (body.error as Record<string, unknown>).requestId = requestId;
  }
  // Optional external reporting (SENTRY_DSN / ERROR_WEBHOOK_URL); no-op if
  // unset. executionCtx is unavailable in some contexts (e.g. app.request()
  // in tests without a waitUntil pair) - fall back to a plain awaited call.
  const report = async () => {
    const { reportError } = await import("../middleware/observability");
    await reportError(c.env, {
      requestId: typeof requestId === "string" ? requestId : "-",
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
      path: c.req.path,
    });
  };
  try {
    c.executionCtx.waitUntil(report().catch(() => undefined));
  } catch {
    // No ExecutionContext available: fire and forget.
    void report().catch(() => undefined);
  }
  return c.json(body, { status: 500 });
};

export const notFoundHandler: NotFoundHandler<{ Bindings: Env }> = (c) => {
  return c.json(errorBody(ERROR_CODES.NOT_FOUND, `No route matches ${c.req.method} ${c.req.path}.`), {
    status: 404,
  });
};

/**
 * Health routes (public, no auth).
 *  GET /api/health    - liveness of the Worker itself.
 *  GET /api/health/db - MongoDB ping through the native driver (the spike).
 *                       Safe: reports latency and ok flag only, never secrets.
 */
import { Hono } from "hono";
import type { Env } from "../env";
import { withDb } from "../mongo";
import { execCtx } from "../mongo-ctx";
import { errorBody, ERROR_CODES } from "../lib/errors";

const PING_TIMEOUT_MS = 6_000;

export const healthRoutes = new Hono<{ Bindings: Env }>();

healthRoutes.get("/health", (c) => {
  return c.json({
    ok: true,
    service: "hirepulse-api",
    time: new Date().toISOString(),
  });
});

healthRoutes.get("/health/db", async (c) => {
  const startedAt = Date.now();
  try {
    const result = await withDb(c.env, execCtx(c), (db) =>
      Promise.race([
        db.command({ ping: 1 }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Ping timed out")), PING_TIMEOUT_MS),
        ),
      ]),
    );
    const latencyMs = Date.now() - startedAt;
    if (!result || (result as { ok?: number }).ok !== 1) {
      return c.json(errorBody(ERROR_CODES.INTERNAL, "MongoDB ping returned an unexpected result."), {
        status: 502,
      });
    }
    return c.json({ ok: true, latencyMs });
  } catch (err) {
    // No secrets, no connection string, no stack in the response body.
    const name = err instanceof Error ? err.name : "UnknownError";
    console.error("[health/db] ping failed:", err);
    return c.json(
      errorBody(ERROR_CODES.INTERNAL, "MongoDB is unreachable.", { errorType: name, latencyMs: Date.now() - startedAt }),
      { status: 502 },
    );
  }
});

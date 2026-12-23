/**
 * Request hardening guard (Phase 6A STEP 2). Mounted before all /api routes:
 *  - 413 when the JSON body exceeds MAX_BODY_BYTES (Content-Length header
 *    when present; otherwise the body is peeked via a cloned stream).
 *  - 415 when a POST/PATCH/PUT declares a non-JSON content type.
 * Malformed JSON stays a clean 400 (parseJsonBody).
 */
import type { Context, MiddlewareHandler } from "hono";
import { jsonError } from "../lib/errors";

export const MAX_BODY_BYTES = 100 * 1024;

const BODY_METHODS = new Set(["POST", "PATCH", "PUT"]);

/** Read up to MAX_BODY_BYTES + 1 bytes of a cloned stream to detect oversize. */
async function peekOversize(request: Request): Promise<boolean> {
  const reader = request.clone().body?.getReader();
  if (!reader) return false;
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return false;
      total += value!.byteLength;
      if (total > MAX_BODY_BYTES) {
        // Do NOT await cancel(): awaiting a mid-read cancel on a tee'd stream
        // deadlocks in undici / hangs the request. Fire and forget.
        void reader.cancel().catch(() => undefined);
        return true;
      }
    }
  } catch {
    return false;
  } finally {
    reader.releaseLock();
  }
}

export function hardeningGuard(): MiddlewareHandler {
  return async (c: Context, next) => {
    if (!BODY_METHODS.has(c.req.method)) {
      await next();
      return;
    }
    const contentType = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (contentType && contentType !== "application/json") {
      return jsonError(c, 415, "UNSUPPORTED_MEDIA_TYPE", "This endpoint accepts application/json only.");
    }
    const contentLength = c.req.header("content-length");
    if (contentLength !== undefined && Number(contentLength) > MAX_BODY_BYTES) {
      return jsonError(c, 413, "PAYLOAD_TOO_LARGE", `Request body exceeds the ${Math.round(MAX_BODY_BYTES / 1024)} KB limit.`);
    }
    if (contentLength === undefined) {
      // No length header: peek the (cloned) stream so the original body
      // remains consumable by the route handler.
      if (await peekOversize(c.req.raw)) {
        return jsonError(c, 413, "PAYLOAD_TOO_LARGE", `Request body exceeds the ${Math.round(MAX_BODY_BYTES / 1024)} KB limit.`);
      }
    }
    await next();
    return;
  };
}

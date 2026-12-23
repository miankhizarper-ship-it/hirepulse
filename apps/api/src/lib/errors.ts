/**
 * Consistent JSON error shape for every non-2xx response:
 *   { error: { code, message, details? } }
 */
import type { Context } from "hono";
import type { ApiErrorBody } from "@hirepulse/shared";

export const ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  INVALID_TOKEN: "INVALID_TOKEN",
  FORBIDDEN_ROLE: "FORBIDDEN_ROLE",
  USER_DEACTIVATED: "USER_DEACTIVATED",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  GONE: "GONE",
  NO_RESUME_ASSET: "NO_RESUME_ASSET",
  CONFLICT: "CONFLICT",
  RATE_LIMITED: "RATE_LIMITED",
  INTERNAL: "INTERNAL",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** Status codes this API actually returns for errors. */
export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 410 | 413 | 415 | 429 | 500 | 502;

export function errorBody(
  code: string,
  message: string,
  details?: unknown,
): ApiErrorBody {
  const body: ApiErrorBody = { error: { code, message } };
  if (details !== undefined) body.error.details = details;
  return body;
}

export function jsonError(
  c: Context,
  status: ErrorStatus,
  code: string,
  message: string,
  details?: unknown,
): Response {
  return c.json(errorBody(code, message, details), { status });
}

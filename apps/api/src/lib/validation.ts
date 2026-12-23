/**
 * Small zod request-validation helper producing the consistent error shape.
 * (Spec allows "a small helper or @hono/zod-validator"; we use this helper so
 * validated bodies are fully typed without fighting middleware generics.)
 */
import type { Context } from "hono";
import type { ZodType } from "zod";
import { z } from "zod";
import { ERROR_CODES } from "./errors";

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string; details: unknown };

/** Parse and validate a JSON request body against a zod schema. */
export async function parseJsonBody<T>(c: Context, schema: ZodType<T>): Promise<ParseResult<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, message: "Request body must be valid JSON.", details: undefined };
  }
  const result = schema.safeParse(raw);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  return {
    ok: false,
    message: "Invalid request data.",
    details: z.flattenError(result.error),
  };
}

/** 400 response with the consistent error shape. */
export function validationError(c: Context, failed: { message: string; details: unknown }): Response {
  return c.json(
    { error: { code: ERROR_CODES.VALIDATION_ERROR, message: failed.message, details: failed.details } },
    { status: 400 },
  );
}

/**
 * Safe ObjectId parsing (Phase 6A STEP 2).
 * The single helper every route must use to turn a user-supplied string into
 * an ObjectId. Raw user strings must never reach a Mongo query; invalid input
 * returns null and the caller answers 404.
 */
import { ObjectId } from "mongodb";

const OID_PATTERN = /^[0-9a-fA-F]{24}$/;

/** Parse a strict 24-hex-char ObjectId; null for anything else (operators, unicode, wrong length). */
export function parseObjectId(input: string | undefined | null): ObjectId | null {
  if (typeof input !== "string" || !OID_PATTERN.test(input)) return null;
  try {
    return new ObjectId(input);
  } catch {
    return null;
  }
}

/**
 * Slug helpers: kebab-case slugs with collision-safe suffixes.
 */
import type { Db } from "mongodb";

/** Escape user input for literal use inside a $regex filter. */
export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Lowercase kebab-case slug; ASCII-folded, collapses separators. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "item";
}

/**
 * Find a unique slug for `base` in `collection` (field "slug" by default):
 * try the bare slug, then -2, -3, ... (collision-safe suffix).
 */
export async function uniqueSlug(
  db: Db,
  collection: string,
  base: string,
  extraFilter: Record<string, unknown> = {},
): Promise<string> {
  const col = db.collection(collection);
  let candidate = base;
  for (let n = 2; ; n++) {
    const exists = await col.findOne({ slug: candidate, ...extraFilter }, { projection: { _id: 1 } });
    if (!exists) return candidate;
    candidate = `${base}-${n}`;
  }
}

/** Short random suffix for job slugs (title slugs are not unique by name). */
export function randomSuffix(): string {
  return crypto.randomUUID().slice(0, 8);
}

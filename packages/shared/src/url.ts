/**
 * Safe URL schemas and Cloudinary trust helpers (Phase 3).
 * Used by both the API (server-side trust rules) and the web app.
 */
import { z } from "zod";

/**
 * https-only URL, max 2048 chars. Rejects javascript:, data:, file: and any
 * URL with embedded credentials (user:pass@host).
 */
export const safeHttpsUrlSchema = z
  .string()
  .trim()
  .max(2048, "URL must be at most 2048 characters")
  .refine((value) => !/\s/.test(value), "URL must not contain whitespace")
  .superRefine((value, ctx) => {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      ctx.addIssue({ code: "custom", message: "Not a valid URL" });
      return;
    }
    if (parsed.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "Only https URLs are allowed" });
      return;
    }
    if (!parsed.hostname) {
      ctx.addIssue({ code: "custom", message: "URL must include a host" });
    }
    if (parsed.username || parsed.password) {
      ctx.addIssue({ code: "custom", message: "URLs with embedded credentials are not allowed" });
    }
  });
export type SafeHttpsUrl = z.infer<typeof safeHttpsUrlSchema>;

/** Empty string or a safe https URL (profile fields allow clearing). */
export const safeHttpsUrlOrEmptySchema = z.union([safeHttpsUrlSchema, z.literal("")]);

// ---------------------------------------------------------------------------
// Cloudinary trust rules
// ---------------------------------------------------------------------------

/** Delivery host used by res.cloudinary.com URLs: /<cloud>/<resource_type>/upload/<folder>/<publicId> */
export function parseCloudinaryUrl(
  value: string,
): { cloudName: string; resourceType: string; folder: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "res.cloudinary.com") return null;
  const segments = parsed.pathname.split("/").filter(Boolean);
  // [cloudName, resourceType, "upload", folder..., publicId]
  if (segments.length < 5 || segments[2] !== "upload") return null;
  return {
    cloudName: segments[0]!,
    resourceType: segments[1]!,
    folder: segments.slice(3, -1).join("/"),
  };
}

export function isCloudinaryUrl(value: string, cloudName: string): boolean {
  const parsed = parseCloudinaryUrl(value);
  return parsed !== null && parsed.cloudName === cloudName;
}

/** True when the URL points at our cloud AND the user's own avatar folder. */
export function isOwnCloudinaryAvatarUrl(value: string, cloudName: string, userId: string): boolean {
  const parsed = parseCloudinaryUrl(value);
  return parsed !== null && parsed.cloudName === cloudName && parsed.folder === `hirepulse/avatars/${userId}`;
}

/** True when the URL points at our cloud AND the user's own resume folder. */
export function isOwnCloudinaryResumeUrl(value: string, cloudName: string, userId: string): boolean {
  const parsed = parseCloudinaryUrl(value);
  return parsed !== null && parsed.cloudName === cloudName && parsed.folder === `hirepulse/resumes/${userId}`;
}

/** True when the URL points at our cloud AND the given own folder. */
export function isOwnCloudinaryUrl(value: string, cloudName: string, folder: string): boolean {
  const parsed = parseCloudinaryUrl(value);
  return parsed !== null && parsed.cloudName === cloudName && parsed.folder === folder;
}

/** True for any https URL that is NOT a res.cloudinary.com URL. */
export function isExternalHttpsUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" && parsed.hostname !== "res.cloudinary.com";
}

export const CLOUDINARY_FOLDER_PREFIX = "hirepulse";

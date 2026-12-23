/**
 * Private resume asset validation (Phase 6A STEP 6).
 *
 * The client may only DESCRIBE an asset it uploaded through POST
 * /api/uploads/sign. Everything that grants access or identity is derived
 * server-side and never trusted from the client:
 *  - publicId must be inside the uploader's own resume folder
 *    hirepulse/resumes/<userId>/ and must look like the server-generated UUID
 *    public_id issued by the sign endpoint;
 *  - deliveryType is always "authenticated" (set at upload time by the sign
 *    endpoint), resourceType always "raw";
 *  - format must be in RESUME_ALLOWED_FORMATS and bytes within
 *    MAX_RESUME_BYTES.
 */
import type { Env } from "../env";
import { buildPrivateDownloadUrl } from "./cloudinary";
import {
  MAX_RESUME_BYTES,
  RESUME_ALLOWED_FORMATS,
  type ResumeAsset,
  type ResumeAssetInput,
  type UserDoc,
} from "@hirepulse/shared";

export class InvalidResumeAssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidResumeAssetError";
  }
}

/** The uploader's own resume folder (mirrors uploads.ts). */
export function ownResumeFolder(userId: string): string {
  return `hirepulse/resumes/${userId}`;
}

/**
 * Build a server-verified ResumeAsset snapshot from client input.
 * Throws InvalidResumeAssetError when the reference is foreign or malformed.
 */
export function buildResumeAsset(input: ResumeAssetInput, user: UserDoc): ResumeAsset {
  const userId = String(user._id);
  const folder = ownResumeFolder(userId);
  const publicId = input.publicId;
  if (!publicId.startsWith(`${folder}/`)) {
    throw new InvalidResumeAssetError("resumeAsset.publicId does not point to your own resume folder.");
  }
  // public_id is a server-generated UUID (uploads.ts); anything else is foreign.
  const leaf = publicId.slice(folder.length + 1);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(leaf)) {
    throw new InvalidResumeAssetError("resumeAsset.publicId is not a server-issued resume asset.");
  }
  if (!(RESUME_ALLOWED_FORMATS as readonly string[]).includes(input.format)) {
    throw new InvalidResumeAssetError(`resumeAsset.format must be one of: ${RESUME_ALLOWED_FORMATS.join(", ")}.`);
  }
  if (input.bytes < 1 || input.bytes > MAX_RESUME_BYTES) {
    throw new InvalidResumeAssetError(`resumeAsset.bytes must be between 1 and ${MAX_RESUME_BYTES}.`);
  }
  if (!input.originalFilename.trim()) {
    throw new InvalidResumeAssetError("resumeAsset.originalFilename must not be empty.");
  }
  return {
    publicId,
    resourceType: "raw",
    deliveryType: "authenticated",
    format: input.format,
    bytes: input.bytes,
    originalFilename: input.originalFilename,
    folder,
  };
}

/**
 * Build the short-lived (~5 min) private download link for a resume asset.
 * Caller has already performed the authorization check. Uses the Cloudinary
 * API secret server-side; the URL is never stored.
 */
export async function resumeDownloadUrl(
  env: Env,
  asset: ResumeAsset,
): Promise<string> {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error("Cloudinary is not configured");
  }
  // ~5 minutes; Cloudinary download URLs take expires_at in UNIX seconds.
  const expiresAt = Math.floor(Date.now() / 1000) + 300;
  return buildPrivateDownloadUrl(cloudName, apiKey, apiSecret, {
    publicId: asset.publicId,
    resourceType: asset.resourceType,
    expiresAt,
  });
}

/** True when a URL is a Cloudinary URL (must never be exposed or stored as a plain link). */
export function isCloudinaryResumeUrl(url: string): boolean {
  return url.startsWith("https://res.cloudinary.com/");
}

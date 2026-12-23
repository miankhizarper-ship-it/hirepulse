/**
 * Upload signing API (Phase 3).
 *  POST /api/uploads/sign - authenticated (any user with a role set), rate
 *  limited. The Worker generates a Cloudinary signature; the browser then
 *  uploads DIRECTLY to Cloudinary. Folder, preset and options are decided by
 *  the server; the client cannot influence them.
 *
 * resource_type choice (per current Cloudinary docs):
 *  - resumes (PDF): "raw" - raw assets are delivered as-is and do NOT hit the
 *    image-PDF delivery restriction that free accounts have by default
 *    (Settings > Security > "Allow delivery of PDF files").
 *  - avatars: "image" (jpg/png/webp).
 */
import { Hono } from "hono";
import {
  AVATAR_ALLOWED_FORMATS,
  MAX_AVATAR_BYTES,
  MAX_RESUME_BYTES,
  RESUME_ALLOWED_FORMATS,
  type UploadSignResponse,
} from "@hirepulse/shared";
import { authenticate, requireRole, type AuthContext } from "../middleware/auth";
import { rateLimit } from "../middleware/ratelimit";
import { ERROR_CODES, jsonError } from "../lib/errors";
import { parseJsonBody, validationError } from "../lib/validation";
import { signCloudinaryParams } from "../lib/cloudinary";
import { z } from "zod";

const SIGN_LIMIT = { limit: 30, windowSeconds: 60 } as const;

export const uploadRoutes = new Hono<AuthContext>();

uploadRoutes.use("/uploads/sign", authenticate);
uploadRoutes.post("/uploads/sign", rateLimit("uploads_sign", SIGN_LIMIT), requireRole("candidate", "employer", "admin"), async (c) => {
  const SignBodySchema = z.strictObject({ purpose: z.enum(["resume", "avatar", "company_logo"]) });
  const parsed = await parseJsonBody(c, SignBodySchema);
  if (!parsed.ok) return validationError(c, parsed);
  const purpose = parsed.data.purpose;

  const cloudName = c.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = c.env.CLOUDINARY_API_KEY;
  const uploadPreset = c.env.CLOUDINARY_UPLOAD_PRESET;
  const apiSecret = c.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !uploadPreset || !apiSecret) {
    return jsonError(c, 500, ERROR_CODES.INTERNAL, "Uploads are not configured. Set the CLOUDINARY_* env vars.");
  }

  const user = c.get("user");
  const timestamp = Math.floor(Date.now() / 1000);
  // Server-scoped folder: the user's own subfolder only.
  const folderByPurpose = {
    resume: `hirepulse/resumes/${String(user._id)}`,
    avatar: `hirepulse/avatars/${String(user._id)}`,
    company_logo: `hirepulse/logos/${String(user._id)}`,
  } as const;
  const folder = folderByPurpose[purpose];
  const isResume = purpose === "resume";

  // Signed params; the client must send them unchanged. public_id is a
  // server-generated UUID so asset names never derive from user filenames
  // (privacy: no PII in asset names or URLs).
  const publicId = crypto.randomUUID();
  // STEP 6: resumes are uploaded with delivery type "authenticated" (private).
  // Avatars and company logos stay public ("upload"). The client must send
  // these params unchanged - the signature covers them.
  const deliveryType = isResume ? "authenticated" : "upload";
  const signature = await signCloudinaryParams(
    isResume
      ? { folder, upload_preset: uploadPreset, public_id: publicId, type: deliveryType }
      : { folder, upload_preset: uploadPreset, public_id: publicId },
    apiSecret,
  );

  const response: UploadSignResponse = {
    cloudName,
    apiKey,
    timestamp,
    signature,
    folder,
    publicId,
    uploadPreset,
    resourceType: isResume ? "raw" : "image",
    allowedFormats: isResume ? [...RESUME_ALLOWED_FORMATS] : [...AVATAR_ALLOWED_FORMATS],
    maxBytes: isResume ? MAX_RESUME_BYTES : MAX_AVATAR_BYTES,
    deliveryType,
  };
  return c.json(response);
});

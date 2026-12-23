/**
 * GET   /api/me         - authenticated profile (role may be null pre-onboarding)
 * PATCH /api/me         - validated self-update (role/clerkId/email/isActive excluded)
 * POST  /api/me/onboard - one-time role selection, mirrored to Clerk publicMetadata
 */
import { Hono } from "hono";
import { isCloudinaryUrl, isOwnCloudinaryAvatarUrl, OnboardInputSchema, UpdateProfileInputSchema, toPublicUser } from "@hirepulse/shared";
import { getCollections } from "../mongo";
import { execCtx } from "../mongo-ctx";
import { authenticate, type AuthContext } from "../middleware/auth";
import { rateLimit } from "../middleware/ratelimit";
import { ERROR_CODES, jsonError } from "../lib/errors";
import { buildResumeAsset, InvalidResumeAssetError, isCloudinaryResumeUrl, resumeDownloadUrl } from "../lib/resume-asset";
import { parseJsonBody, validationError } from "../lib/validation";
import { getClerkClient } from "../lib/clerk";

const WRITE_LIMIT = { limit: 20, windowSeconds: 60 } as const;

export const meRoutes = new Hono<AuthContext>();

// Auth scoped to the exact paths of this sub-app; the webhook route must stay public.
meRoutes.use("/me", authenticate);
meRoutes.use("/me/onboard", authenticate);
meRoutes.use("/me/resume-link", authenticate);

// --------------------------------------------------------------------------
// GET /api/me
// --------------------------------------------------------------------------
meRoutes.get("/me", (c) => {
  return c.json({ user: toPublicUser(c.get("user")) });
});

// --------------------------------------------------------------------------
// PATCH /api/me - only the whitelisted profile fields can ever be changed.
// The UpdateProfileInput schema has no role/clerkId/email/isActive keys and
// strictObject rejects unknown keys, so a client cannot change them at all.
// URL trust rules (Phase 3): resumeUrl/portfolioUrl accept any safe https
// URL; a non-empty avatarUrl MUST be a Cloudinary URL in the user's own
// avatar folder (client-supplied Cloudinary URLs pointing elsewhere or at
// another user's folder are rejected).
// --------------------------------------------------------------------------
meRoutes.patch("/me", rateLimit("me_writes", WRITE_LIMIT), async (c) => {
  const parsed = await parseJsonBody(c, UpdateProfileInputSchema);
  if (!parsed.ok) return validationError(c, parsed);

  const user = c.get("user");
  return getCollections(c.env, execCtx(c), async ({ users }) => {

  // STEP 6: resumeUrl is for EXTERNAL links only - Cloudinary URLs are not
  // accepted here (private assets go through resumeAsset).
  if (parsed.data.resumeUrl && isCloudinaryResumeUrl(parsed.data.resumeUrl)) {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Resume files must be uploaded through HirePulse. Use an external https link or upload a new resume.", {
      field: "resumeUrl",
    });
  }

  try {
    // validated below when building the update set
    if (parsed.data.resumeAsset) {
      buildResumeAsset(parsed.data.resumeAsset, user);
    }
  } catch (err) {
    if (err instanceof InvalidResumeAssetError) {
      return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, err.message, { field: "resumeAsset" });
    }
    throw err;
  }

  if (parsed.data.avatarUrl && parsed.data.avatarUrl !== "") {
    const cloudName = c.env.CLOUDINARY_CLOUD_NAME;
    const ownFolder = `hirepulse/avatars/${String(user._id)}`;
    if (!cloudName || !isOwnCloudinaryAvatarUrl(parsed.data.avatarUrl, cloudName, String(user._id))) {
      const why =
        !cloudName || !isCloudinaryUrl(parsed.data.avatarUrl, cloudName)
          ? "Avatar images must be uploaded through HirePulse (a Cloudinary URL in your own avatar folder)."
          : "The avatar URL does not point to your own upload folder.";
      return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, why, {
        field: "avatarUrl",
        expectedFolder: ownFolder,
      });
    }
  }

  const updated = await users.findOneAndUpdate(
    { clerkId: user.clerkId },
    {
      $set: {
        ...(parsed.data.fullName !== undefined ? { fullName: parsed.data.fullName } : {}),
        ...(parsed.data.headline !== undefined ? { headline: parsed.data.headline } : {}),
        ...(parsed.data.skills !== undefined ? { skills: parsed.data.skills } : {}),
        ...(parsed.data.experienceSummary !== undefined
          ? { experienceSummary: parsed.data.experienceSummary }
          : {}),
        ...(parsed.data.portfolioUrl !== undefined ? { portfolioUrl: parsed.data.portfolioUrl } : {}),
        ...(parsed.data.resumeUrl !== undefined ? { resumeUrl: parsed.data.resumeUrl } : {}),
        ...(parsed.data.resumeAsset !== undefined
          ? {
              resumeAsset: parsed.data.resumeAsset === null ? null : buildResumeAsset(parsed.data.resumeAsset, user),
            }
          : {}),
        ...(parsed.data.avatarUrl !== undefined ? { avatarUrl: parsed.data.avatarUrl } : {}),
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "User not found.");
  }
  return c.json({ user: toPublicUser(updated) });
  });
});

// --------------------------------------------------------------------------
// POST /api/me/onboard - pick candidate or employer exactly once.
// --------------------------------------------------------------------------
meRoutes.post("/me/onboard", rateLimit("me_writes", WRITE_LIMIT), async (c) => {
  const parsed = await parseJsonBody(c, OnboardInputSchema);
  if (!parsed.ok) return validationError(c, parsed);

  const user = c.get("user");
  if (user.role !== null) {
    return jsonError(
      c,
      409,
      ERROR_CODES.CONFLICT,
      "Your role has already been set and can only be changed by an admin.",
      { currentRole: user.role },
    );
  }

  return getCollections(c.env, execCtx(c), async ({ users }) => {
  const now = new Date();

  // findOneAndUpdate with the role:null filter keeps concurrent double-clicks
  // from setting two different roles - only the first request wins.
  const updated = await users.findOneAndUpdate(
    { clerkId: user.clerkId, role: null },
    { $set: { role: parsed.data.role, updatedAt: now } },
    { returnDocument: "after" },
  );

  if (!updated) {
    return jsonError(c, 409, ERROR_CODES.CONFLICT, "Your role has already been set and can only be changed by an admin.");
  }

  // Mirror the role to Clerk publicMetadata so it is visible client-side.
  // MongoDB stays the source of truth for API authorization.
  try {
    const clerk = getClerkClient(c.env);
    const clerkUser = await clerk.users.getUser(user.clerkId);
    await clerk.users.updateUser(user.clerkId, {
      publicMetadata: { ...(clerkUser.publicMetadata ?? {}), role: parsed.data.role },
    });
  } catch (err) {
    // Role is already persisted in Mongo; log and continue rather than
    // failing the whole onboarding because of a Clerk-side hiccup.
    console.error("[onboard] failed to mirror role to Clerk publicMetadata:", err);
  }

  return c.json({ user: toPublicUser(updated) }, { status: 200 });
  });
});

// ---------------------------------------------------------------------------
// GET /api/me/resume-link (Phase 6A STEP 6)
// Short-lived (~5 min) private download link for the caller's own profile
// resume asset. Authorization: the candidate themselves (any onboarded user
// may call it - it only ever returns THEIR OWN asset). Cache-Control: no-store.
// ---------------------------------------------------------------------------
meRoutes.get("/me/resume-link", async (c) => {
  const user = c.get("user");
  if (!user.resumeAsset) {
    return jsonError(c, 404, ERROR_CODES.NO_RESUME_ASSET, "No uploaded resume on the profile. Use an external link or upload one.");
  }
  const url = await resumeDownloadUrl(c.env, user.resumeAsset);
  c.header("Cache-Control", "no-store");
  return c.json({ url, expiresAt: Math.floor(Date.now() / 1000) + 300, asset: { originalFilename: user.resumeAsset.originalFilename, format: user.resumeAsset.format, bytes: user.resumeAsset.bytes } });
});

/**
 * Cloudinary signed-upload params (Phase 3).
 *
 * Per current Cloudinary docs (https://cloudinary.com/documentation/signatures):
 * the signature is the SHA-1 hex digest of the alphabetically sorted
 * `name=value` pairs of EVERY sent parameter except file, cloud_name,
 * resource_type and api_key, with the API secret appended with no delimiter.
 * The client sends file + api_key + timestamp + signature + the signed params
 * to https://api.cloudinary.com/v1_1/<cloud>/<resource_type>/upload.
 *
 * The API secret lives only in the Worker (env.CLOUDINARY_API_SECRET) and
 * never reaches the browser.
 */

/** SHA-1 hex digest via Web Crypto (Workers-compatible, no Node crypto). */
export async function sha1Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-1", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Compute a Cloudinary signature for the given parameter set.
 * Only pass params that will actually be sent (excluding file, cloud_name,
 * resource_type, api_key). Array values are comma-joined per the docs.
 */
export async function signCloudinaryParams(
  params: Record<string, string | string[]>,
  apiSecret: string,
): Promise<string> {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => {
      const value = params[key];
      return `${key}=${Array.isArray(value) ? value.join(",") : value}`;
    })
    .join("&");
  return sha1Hex(`${toSign}${apiSecret}`);
}

/**
 * Phase 6A STEP 6 - private resume delivery.
 *
 * Mechanism chosen (per docs cloudinary.com/documentation/control_access_to_media,
 * checked 2026-12): resumes are uploaded with delivery type "authenticated"
 * (available on standard accounts; set via the signed upload params) and
 * delivered through Cloudinary's expiring download endpoint:
 *   https://api.cloudinary.com/v1_1/<cloud>/<resource_type>/download
 *       ?public_id=...&type=authenticated&expires_at=<unix>&signature=<hex>
 * The signature follows the standard Cloudinary parameter-signature formula
 * (SHA-1 of alphabetically sorted k=v pairs joined by & plus the API secret,
 * excluding file/cloud_name/resource_type/api_key) - the same helper used for
 * uploads. Chosen over the s--SIG-- signed URL because a signed URL for an
 * authenticated asset NEVER expires (link-sharing risk); the download URL has
 * a real expires_at (~5 min). Token-based URLs (__cld_token__ with exp) were
 * rejected: Advanced-plan only. Limitation: the download URL is served by the
 * API (not cached on the CDN) and is download-style, which is fine for CVs.
 */
export interface PrivateDownloadParams {
  publicId: string;
  resourceType: "image" | "raw" | "video";
  /** Expiration as UNIX seconds. */
  expiresAt: number;
}

export async function buildPrivateDownloadUrl(
  cloudName: string,
  apiKey: string,
  apiSecret: string,
  params: PrivateDownloadParams,
): Promise<string> {
  const signed: Record<string, string | string[]> = {
    public_id: params.publicId,
    type: "authenticated",
    expires_at: String(params.expiresAt),
  };
  const signature = await signCloudinaryParams(signed, apiSecret);
  const query = new URLSearchParams({
    ...Object.fromEntries(Object.entries(signed).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : v])),
    api_key: apiKey,
    signature,
  });
  return `https://api.cloudinary.com/v1_1/${cloudName}/${params.resourceType}/download?${query.toString()}`;
}

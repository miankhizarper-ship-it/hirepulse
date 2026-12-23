/**
 * Direct browser -> Cloudinary upload using server-signed params.
 * The Worker signs { folder, upload_preset }; the browser sends
 * file + api_key + timestamp + signature + folder + upload_preset to
 * https://api.cloudinary.com/v1_1/<cloud>/<resource_type>/upload.
 * Progress via XMLHttpRequest; cancel supported through an AbortHandle.
 */
import type { UploadSignResponse } from "@hirepulse/shared";

export interface UploadHandle {
  cancel: () => void;
}

export interface UploadOptions {
  file: File;
  sign: UploadSignResponse;
  onProgress?: (percent: number) => void;
  /** Called once started; the caller can call handle.cancel(). */
  onStart?: (handle: UploadHandle) => void;
}

export interface UploadResult {
  secureUrl: string;
  bytes: number;
  /** Server-generated public_id (resume assets reference this, never the URL). */
  publicId: string;
}

/** Client-side pre-upload validation matching the sign response. */
export function validateUploadFile(file: File, sign: UploadSignResponse): string | null {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!sign.allowedFormats.includes(ext)) {
    return `Only ${sign.allowedFormats.join(", ")} files are allowed.`;
  }
  if (file.size > sign.maxBytes) {
    return `File is too large (max ${Math.round(sign.maxBytes / 1024 / 1024)} MB).`;
  }
  if (file.size === 0) {
    return "File is empty.";
  }
  return null;
}

export function uploadToCloudinary({ file, sign, onProgress, onStart }: UploadOptions): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onStart?.({ cancel: () => xhr.abort() });

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) {
        onProgress?.(Math.round((e.loaded / e.total) * 100));
      }
    });
    xhr.addEventListener("load", () => {
      try {
        const payload = JSON.parse(xhr.responseText) as {
          secure_url?: string;
          public_id?: string;
          bytes?: number;
          error?: { message?: string };
        };
        if (xhr.status >= 200 && xhr.status < 300 && payload.secure_url) {
          resolve({ secureUrl: payload.secure_url, bytes: payload.bytes ?? file.size, publicId: payload.public_id ?? "" });
        } else {
          reject(new Error(payload.error?.message ?? `Upload failed (status ${xhr.status}).`));
        }
      } catch {
        reject(new Error("Upload failed: unexpected response from Cloudinary."));
      }
    });
    xhr.addEventListener("error", () => reject(new Error("Upload failed: network error.")));
    xhr.addEventListener("abort", () => reject(new DOMException("Upload cancelled.", "AbortError")));

    const form = new FormData();
    form.set("file", file);
    form.set("api_key", sign.apiKey);
    form.set("timestamp", String(sign.timestamp));
    form.set("signature", sign.signature);
    form.set("folder", sign.folder);
    form.set("public_id", sign.publicId);
    form.set("upload_preset", sign.uploadPreset);
    // Signed params must be sent unchanged: authenticated delivery for resumes.
    if (sign.deliveryType === "authenticated") {
      form.set("type", "authenticated");
    }
    xhr.open("POST", `https://api.cloudinary.com/v1_1/${sign.cloudName}/${sign.resourceType}/upload`);
    xhr.send(form);
  });
}

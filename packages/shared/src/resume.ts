/**
 * Private resume asset input schema (Phase 6A STEP 6) - leaf module so both
 * ./index.ts and ./applications.ts can import it without a cycle.
 */
import { z } from "zod";

/**
 * Client-reported private resume asset reference.
 * ONLY descriptive fields are accepted from the client. publicId is
 * server-validated to live inside the uploader's own resume folder; folder /
 * deliveryType / resourceType are derived server-side and never trusted.
 */
export const ResumeAssetInputSchema = z.strictObject({
  publicId: z.string().min(1).max(200),
  format: z.string().trim().lowercase().max(10),
  bytes: z.number().int().min(1).max(10 * 1024 * 1024),
  originalFilename: z.string().trim().min(1).max(200),
});
export type ResumeAssetInput = z.infer<typeof ResumeAssetInputSchema>;

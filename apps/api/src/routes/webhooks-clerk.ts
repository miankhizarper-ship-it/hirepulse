/**
 * POST /api/webhooks/clerk - Clerk user sync (svix-signed, public route).
 *
 * Phase 6A hardening (STEP 5 + STEP 7):
 *  - Signature verification on the RAW body with svix, which also enforces a
 *    5-minute timestamp tolerance (replay of stale deliveries rejected 401).
 *  - Idempotency via the `webhook_events` collection: svix-id unique index +
 *    7-day TTL index (ensureIndexes). Processing order is PROCESS-THEN-RECORD:
 *    the event is recorded only after successful handling, so a failed
 *    processing returns 5xx and Clerk/svix retries it. Duplicate deliveries
 *    are detected by svix-id and acknowledged 200 without reprocessing; the
 *    unique index is the race backstop for concurrent deliveries. This is
 *    safe because every handler below is idempotent (at-least-once).
 *  - Out-of-order safe: user.updated before user.created upserts; a deleted
 *    user (deletedAt set) is never reactivated or overwritten by a later
 *    user.updated (the clerkId record is never reused for a new person).
 *  - Unknown event types: 200 + handled:false.
 *
 * Role rules: only publicMetadata role=admin promotes; unsafeMetadata is
 * never trusted; roles are never demoted by webhooks.
 */
import { Hono } from "hono";
import { RoleSchema, type UserDoc } from "@hirepulse/shared";
import { Webhook as SvixWebhook, type WebhookVerificationError } from "svix";
import type { Env } from "../env";
import { getCollections } from "../mongo";
import { execCtx } from "../mongo-ctx";
import { ERROR_CODES, jsonError } from "../lib/errors";
import { rateLimit } from "../middleware/ratelimit";
import { clerkFullNameRaw, primaryEmailRaw } from "../lib/clerk";
import { softDeleteUser, suspendCompanyForDeletedEmployer, warnIfLastAdmin } from "../lib/user-deletion";

interface ClerkUserEvent {
  id: string;
  email_addresses?: Array<{ id: string; email_address: string }>;
  primary_email_address_id?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  image_url?: string;
  public_metadata?: Record<string, unknown>;
  unsafe_metadata?: Record<string, unknown>;
}

interface ClerkWebhookEvent {
  type: string;
  data: ClerkUserEvent;
}

/** Role from publicMetadata, or null if absent/invalid. unsafeMetadata ignored. */
function roleFromMetadata(data: ClerkUserEvent): UserDoc["role"] {
  const parsed = RoleSchema.safeParse(data.public_metadata?.["role"]);
  return parsed.success ? parsed.data : null;
}

/** TTL for the webhook_events ledger (7 days). */
const WEBHOOK_EVENTS_TTL_SECONDS = 7 * 24 * 60 * 60;

export const clerkWebhookRoutes = new Hono<{ Bindings: Env }>();

clerkWebhookRoutes.post("/webhooks/clerk", rateLimit("webhooks"), async (c) => {
  const rawBody = await c.req.text();

  // 1. Verify the svix signature (raw body) - also rejects replays older
  //    than svix's 5-minute timestamp tolerance.
  try {
    const wh = new SvixWebhook(c.env.CLERK_WEBHOOK_SECRET);
    wh.verify(rawBody, {
      "svix-id": c.req.header("svix-id") ?? "",
      "svix-timestamp": c.req.header("svix-timestamp") ?? "",
      "svix-signature": c.req.header("svix-signature") ?? "",
    });
  } catch (err) {
    return jsonError(c, 401, ERROR_CODES.UNAUTHORIZED, "Webhook signature verification failed.", {
      errorType: (err as WebhookVerificationError).name ?? "unknown",
    });
  }

  // 2. Signature is valid - now parse the payload.
  let event: ClerkWebhookEvent;
  try {
    event = JSON.parse(rawBody) as ClerkWebhookEvent;
  } catch {
    return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, "Webhook body is not valid JSON.");
  }

  const svixId = c.req.header("svix-id") ?? "";
  const { data, type } = event;
  if (!data?.id?.startsWith("user_")) {
    return c.json({ ok: true, handled: false });
  }

  return getCollections(c.env, execCtx(c), async ({ db, users }) => {
    // 3. Idempotency ledger: already-processed svix-id => 200, no work.
    const eventsCol = db.collection("webhook_events");
    const seen = await eventsCol.findOne({ svixId });
    if (seen) {
      return c.json({ ok: true, handled: false, duplicate: true, type });
    }

    // 4. Process (idempotent handlers), THEN record (STEP 5 order choice).
    let handled = true;
    try {
      switch (type) {
        case "user.created":
        case "user.updated": {
          const email = primaryEmailRaw(data.email_addresses, data.primary_email_address_id);
          const fullName = clerkFullNameRaw(data.first_name, data.last_name);
          const metaRole = roleFromMetadata(data);
          const now = new Date();
          const existing = await users.findOne({ clerkId: data.id });

          if (!existing) {
            // Idempotent insert. Only admins are seeded from Clerk metadata;
            // candidate/employer roles are chosen during onboarding.
            try {
              await users.insertOne({
                clerkId: data.id,
                email,
                fullName,
                role: metaRole === "admin" ? "admin" : null,
                headline: "",
                skills: [],
                experienceSummary: "",
                portfolioUrl: "",
                resumeUrl: "",
                resumeAsset: null,
                avatarUrl: data.image_url ?? "",
                isActive: true,
                createdAt: now,
                updatedAt: now,
              });
            } catch (err) {
              // 11000 duplicate key = concurrent delivery/replay; already exists.
              if ((err as { code?: number }).code !== 11000) throw err;
            }
          } else if (existing.deletedAt) {
            // Deleted accounts are never reused or reactivated: ignore later
            // user.updated events for this clerkId (STEP 7 policy).
          } else {
            // Idempotent upsert of profile fields. The only metadata-driven
            // role change is promotion to admin; never a demotion.
            const role = metaRole === "admin" ? ("admin" as const) : existing.role;
            await users.updateOne(
              { clerkId: data.id, deletedAt: { $in: [null, undefined] } },
              { $set: { email, fullName, avatarUrl: data.image_url ?? existing.avatarUrl, role, updatedAt: now } },
            );
          }
          break;
        }

        case "user.deleted": {
          // STEP 7 policy: soft delete + PII scrub; employer => suspend the
          // company; admin => last-admin warning. Idempotent.
          const user = await users.findOne({ clerkId: data.id });
          if (!user) {
            // Never synced (webhook race): nothing to clean; 200 so Clerk
            // does not retry a delivery that can never succeed.
            handled = true;
            break;
          }
          const { alreadyDeleted } = await softDeleteUser(db, user, data.id);
          if (!alreadyDeleted) {
            if (user.role === "employer") {
              await suspendCompanyForDeletedEmployer(db, data.id, String(user._id));
            }
            if (user.role === "admin") {
              await warnIfLastAdmin(db, data.id);
            }
          }
          break;
        }

        default:
          handled = false;
      }
    } catch (err) {
      // Processing failed: do NOT record => svix/Clerk retries (5xx).
      console.error(`[webhook] processing failed for ${type} ${svixId}:`, err instanceof Error ? err.message : err);
      return jsonError(c, 500, ERROR_CODES.INTERNAL, "Webhook processing failed. The delivery will be retried.");
    }

    // 5. Record after success. E11000 here = a concurrent delivery of the
    //    same svix-id finished first; either way it is recorded exactly once.
    try {
      const processedAt = new Date();
      await eventsCol.insertOne({
        svixId,
        eventType: type,
        clerkUserId: data.id,
        processedAt,
        expiresAt: new Date(processedAt.getTime() + WEBHOOK_EVENTS_TTL_SECONDS * 1000),
      });
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
    }

    return c.json({ ok: true, handled, type });
  });
});

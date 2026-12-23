/**
 * Typed Worker environment bindings.
 * Secrets are set with `wrangler secret put`; plain vars live in wrangler.jsonc.
 */
export interface Env {
  /** MongoDB Atlas connection string (Worker secret). */
  MONGODB_URI: string;
  /** Optional database name, defaults to "hirepulse". */
  MONGO_DB_NAME?: string;
  /** Clerk Backend API key sk_test_... / sk_live_... (Worker secret). */
  CLERK_SECRET_KEY: string;
  /** Comma-separated azp allowlist (plain var). */
  CLERK_AUTHORIZED_PARTIES?: string;
  /** Exact web origin allowed by CORS (plain var). */
  WEB_ORIGIN: string;
  /** Svix-signed Clerk webhook secret whsec_... (Worker secret). */
  CLERK_WEBHOOK_SECRET: string;
  /** Cloudinary cloud name (plain var). */
  CLOUDINARY_CLOUD_NAME?: string;
  /** Cloudinary API key (plain var). */
  CLOUDINARY_API_KEY?: string;
  /** SIGNED upload preset name (plain var; preset must be "signed" mode). */
  CLOUDINARY_UPLOAD_PRESET?: string;
  /** Cloudinary API secret (Worker secret - never sent to the client). */
  CLOUDINARY_API_SECRET?: string;
  /**
   * Cloudflare Workers Rate Limiting bindings (Phase 6A STEP 4). Optional:
   * when absent the in-memory fallback limiter is used. Configured in
   * wrangler.jsonc `ratelimits` (period restricted to 10/60s per docs).
   */
  RL_APPLY?: RateLimit;
  RL_UPLOADS_SIGN?: RateLimit;
  RL_JOB_CREATE?: RateLimit;
  RL_PUBLIC_LIST?: RateLimit;
  RL_ADMIN_WRITES?: RateLimit;
  RL_ADMIN_READS?: RateLimit;
  RL_EMPLOYER_WRITES?: RateLimit;
  RL_EMPLOYER_READS?: RateLimit;
  RL_COMPANY_WRITES?: RateLimit;
  RL_ME_WRITES?: RateLimit;
  RL_WEBHOOKS?: RateLimit;
  RL_AUTH_FAILS?: RateLimit;
  /** DEV ONLY: accept "mock:<clerkId>" tokens (see middleware/auth.ts). */
  MOCK_CLERK_AUTH?: string;
  /** "true" (default) auto-approves jobs from verified companies. */
  AUTO_APPROVE_VERIFIED?: string;
  /** "true" wraps stage changes + events in MongoDB transactions (Atlas). */
  USE_TRANSACTIONS?: string;
  /** Per-request Mongo pool size for measurement (default 2, max 10). */
  MONGO_POOL_SIZE?: string;
  /** Featured-jobs cap enforced by the admin feature endpoint (default 12). */
  MAX_FEATURED_JOBS?: string;
}

export function authorizedParties(env: Env): string[] {
  const raw = env.CLERK_AUTHORIZED_PARTIES?.trim();
  const parties = raw
    ? raw
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean)
    : [];
  // Never send an empty allowlist: that would disable the azp check.
  return parties.length > 0 ? parties : [env.WEB_ORIGIN];
}

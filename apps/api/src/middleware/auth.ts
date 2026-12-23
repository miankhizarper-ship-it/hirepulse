/**
 * Auth middleware:
 *  - authenticate: verifies the Clerk session token (Authorization: Bearer),
 *    loads the user from MongoDB by clerkId, lazily creates the user on the
 *    webhook race (fetching the profile from the Clerk Backend API), and
 *    rejects deactivated users.
 *  - requireRole: role guard. MongoDB's users.role is the source of truth -
 *    role claims sent by the client are never trusted.
 */
import type { Context, MiddlewareHandler } from "hono";
import { RoleSchema, type Role, type UserDoc } from "@hirepulse/shared";
import type { Env } from "../env";
import { withDb, getCollections } from "../mongo";
import { execCtx } from "../mongo-ctx";
import { ERROR_CODES, jsonError } from "../lib/errors";
import { checkRateLimit } from "../middleware/ratelimit";
import { clerkFullName, getClerkClient, primaryEmail, verifyClerkToken } from "../lib/clerk";

export interface AuthContext {
  Bindings: Env;
  Variables: {
    user: UserDoc;
    clerkId: string;
  };
}

function bearerToken(c: Context<AuthContext>): string | null {
  const header = c.req.header("Authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token.trim() || null;
}

/** Role stored in Clerk publicMetadata, if it is a valid non-null role. */
function roleFromPublicMetadata(user: { publicMetadata?: Record<string, unknown> }): Role | null {
  const value = user.publicMetadata?.["role"];
  const parsed = RoleSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Build a new users document from the Clerk Backend API profile.
 * Only "admin" is ever seeded from Clerk metadata (set by the platform owner
 * in the Clerk dashboard); candidate/employer are chosen during onboarding.
 */
async function createUserFromClerk(env: Env, clerkId: string): Promise<UserDoc> {
  const clerk = getClerkClient(env);
  const clerkUser = await clerk.users.getUser(clerkId);
  const now = new Date();
  const doc: UserDoc = {
    clerkId,
    email: primaryEmail(clerkUser),
    fullName: clerkFullName(clerkUser),
    role: roleFromPublicMetadata(clerkUser) === "admin" ? "admin" : null,
    headline: "",
    skills: [],
    experienceSummary: "",
    portfolioUrl: "",
    resumeUrl: "",
    avatarUrl: clerkUser.imageUrl ?? "",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  return withDb(env, undefined, async (db) => {
    const users = db.collection<UserDoc>("users");
    try {
      await users.insertOne(doc);
    } catch (err) {
      // Unique-key race with the webhook: the doc now exists, use it.
      if ((err as { code?: number }).code === 11000) {
        const existing = await users.findOne({ clerkId });
        if (existing) return existing;
      }
      throw err;
    }
    return doc;
  });
}

export const authenticate: MiddlewareHandler<AuthContext> = async (c, next) => {
  const token = bearerToken(c);
  if (!token) {
    return jsonError(c, 401, ERROR_CODES.UNAUTHORIZED, "Missing Authorization: Bearer <Clerk session token> header.");
  }

  let clerkId: string;
  if (token.startsWith("mock:")) {
    // DEV-ONLY mock auth (MOCK_CLERK_AUTH=1 in .dev.vars + the placeholder
    // dev Clerk key + a localhost request host). Triple-guarded so it can
    // never activate in production: ANY condition failing disables it.
    const hostname = new URL(c.req.url).hostname;
    const devBypass =
      c.env.MOCK_CLERK_AUTH === "1" &&
      c.env.CLERK_SECRET_KEY === "sk_test_local_placeholder" &&
      (hostname === "localhost" || hostname === "127.0.0.1");
    if (!devBypass) {
      return jsonError(c, 401, ERROR_CODES.INVALID_TOKEN, "Invalid or expired session token.", { reason: "mock auth disabled" });
    }
    clerkId = token.slice("mock:".length);
  } else {
    try {
      const payload = await verifyClerkToken(c.env, token);
      clerkId = payload.sub;
    } catch (err) {
      // Abuse protection: repeated failed auth attempts from one IP get 429
      // (Phase 6A STEP 4). The 401 path itself stays unchanged.
      const ip = c.req.header("CF-Connecting-IP") ?? c.req.header("X-Forwarded-For") ?? "unknown";
      const throttle = await checkRateLimit(c.env, "auth_fails", `ip:${ip}`);
      if (!throttle.ok) {
        return jsonError(c, 429, ERROR_CODES.RATE_LIMITED, "Too many failed authentication attempts. Retry later.", {
          retryAfterSeconds: throttle.retryAfterSeconds,
        });
      }
      return jsonError(c, 401, ERROR_CODES.INVALID_TOKEN, "Invalid or expired session token.", {
        reason: err instanceof Error ? err.name : "unknown",
      });
    }
  }

  return getCollections(c.env, execCtx(c), async ({ users }) => {
  let user: UserDoc | null = await users.findOne({ clerkId });
  if (!user) {
    // Webhook race: the Clerk user exists but the sync webhook has not
    // arrived yet. Lazily create the document from the Backend API.
    user = await createUserFromClerk(c.env, clerkId);
  }
  if (!user.isActive) {
    return jsonError(c, 403, ERROR_CODES.USER_DEACTIVATED, "This account has been deactivated.");
  }

  c.set("clerkId", clerkId);
  c.set("user", user);
  await next();
  });
};

export function requireRole(...roles: Role[]): MiddlewareHandler<AuthContext> {
  return async (c, next) => {
    const user = c.get("user");
    if (!user?.role || !roles.includes(user.role)) {
      return jsonError(
        c,
        403,
        ERROR_CODES.FORBIDDEN_ROLE,
        user?.role
          ? `This endpoint requires role: ${roles.join(" or ")}. You are: ${user.role}.`
          : "Complete onboarding before accessing this resource.",
      );
    }
    await next();
  };
}

/**
 * Clerk helpers for the Worker: token verification and Backend API access.
 */
import { createClerkClient, verifyToken, type User } from "@clerk/backend";
import type { Env } from "../env";
import { authorizedParties } from "../env";

export type ClerkVerifiedToken = Awaited<ReturnType<typeof verifyToken>>;

export async function verifyClerkToken(
  env: Env,
  token: string,
): Promise<ClerkVerifiedToken> {
  return verifyToken(token, {
    secretKey: env.CLERK_SECRET_KEY,
    authorizedParties: authorizedParties(env),
  });
}

/** Lazily-created singleton Clerk Backend API client for this isolate. */
let clerkClientSingleton: ReturnType<typeof createClerkClient> | null = null;
let cachedSecret: string | null = null;

export function getClerkClient(env: Env) {
  if (clerkClientSingleton && cachedSecret === env.CLERK_SECRET_KEY) {
    return clerkClientSingleton;
  }
  cachedSecret = env.CLERK_SECRET_KEY;
  clerkClientSingleton = createClerkClient({ secretKey: env.CLERK_SECRET_KEY });
  return clerkClientSingleton;
}

/** Primary email address for a Clerk Backend API user, or "" when none exists yet. */
export function primaryEmail(user: User): string {
  const list = user.emailAddresses ?? [];
  const primary = list.find((e) => e.id === user.primaryEmailAddressId);
  return primary?.emailAddress ?? list[0]?.emailAddress ?? "";
}

/** Full name composed from Clerk's first/last name fields (Backend API user). */
export function clerkFullName(user: User): string {
  return [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
}

// Raw (snake_case) variants for webhook JSON payloads.
export function primaryEmailRaw(
  email_addresses: Array<{ id: string; email_address: string }> | undefined,
  primary_email_address_id: string | null | undefined,
): string {
  const list = email_addresses ?? [];
  const primary = list.find((e) => e.id === primary_email_address_id);
  return primary?.email_address ?? list[0]?.email_address ?? "";
}

export function clerkFullNameRaw(
  first_name: string | null | undefined,
  last_name: string | null | undefined,
): string {
  return [first_name, last_name].filter(Boolean).join(" ").trim();
}

export type { User };

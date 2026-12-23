/**
 * Mock of @clerk/backend used via vi.mock in tests.
 * verifyToken succeeds only for "good-token"; the Backend API client is a
 * stub whose mutations are recorded for assertions.
 */
import { Webhook as SvixWebhook } from "svix";

const VALID_TOKEN = "good-token";
const CLERK_USER_SEED = {
  email_addresses: [{ id: "email_1", email_address: "tester@example.com" }],
  primary_email_address_id: "email_1",
  first_name: "Test",
  last_name: "User",
  image_url: "https://img.clerk.com/test.png",
  public_metadata: {} as Record<string, unknown>,
};

let tokenIsValid = true;
let mirroredRole: string | null = null;
const mirroredMetadata: Record<string, string> = {};

export async function verifyToken(token: string, _options?: unknown) {
  if (!tokenIsValid || token !== VALID_TOKEN) {
    const err = new Error("Token is invalid") as Error & { name: string };
    err.name = "TokenVerificationError";
    throw err;
  }
  return {
    sub: "user_test123",
    sid: "sess_test",
    iss: "https://clerk.example.com",
    azp: "http://localhost:5173",
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
    nbf: Math.floor(Date.now() / 1000),
  };
}

export function createClerkClient(_options?: unknown) {
  return {
    users: {
      async getUser(clerkId: string) {
        return { id: clerkId, ...CLERK_USER_SEED };
      },
      async updateUser(clerkId: string, patch: { publicMetadata?: Record<string, unknown> }) {
        Object.assign(mirroredMetadata, patch.publicMetadata ?? {});
        mirroredRole = (patch.publicMetadata?.["role"] as string) ?? mirroredRole;
        return { id: clerkId, ...CLERK_USER_SEED, public_metadata: { ...CLERK_USER_SEED.public_metadata, ...patch.publicMetadata } };
      },
    },
  };
}

/** Sign a webhook payload exactly like Clerk's svix signer does. */
export async function svixSign(secret: string, payload: string, msgId: string, timestamp: string): Promise<string> {
  const wh = new SvixWebhook(secret);
  return wh.sign(msgId, new Date(Number(timestamp) * 1000), payload);
}

export const __setValidToken = (valid: boolean): void => {
  tokenIsValid = valid;
};
export const __getMirroredRole = (): string | null => mirroredRole;
export const __getMirroredMetadata = (): Record<string, string> => mirroredMetadata;

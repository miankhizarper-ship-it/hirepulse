/**
 * API client: attaches the Clerk session token, normalizes errors into
 * @hirepulse/shared ApiError, and surfaces 401/403 semantics.
 *
 * Token handling (Phase 3):
 *  - "public" requests (job/company discovery) use a short 1.5s token
 *    timeout - if Clerk is slow or unavailable they go out WITHOUT a token.
 *  - "protected" requests wait up to 10s for the Clerk token; if none is
 *    available they throw a typed TOKEN_TIMEOUT error instead of sending an
 *    unauthenticated request (the UI shows "Please sign in again").
 */
import { ApiError } from "@hirepulse/shared";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8787";

export type TokenGetter = () => Promise<string | null>;

export type AuthMode = "public" | "protected";

export interface RequestOptions {
  auth?: AuthMode;
}

/** 1.5s: generous for an interactive session; keeps public pages resilient. */
export const PUBLIC_TOKEN_TIMEOUT_MS = 1_500;
/** 10s: a real Clerk session fetch should always finish well within this. */
export const PROTECTED_TOKEN_TIMEOUT_MS = 10_000;

export interface ApiClient {
  get<T>(path: string, opts?: RequestOptions): Promise<T>;
  post<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  patch<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T | null): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<T | null>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

export function createApiClient(getToken: TokenGetter): ApiClient {
  async function resolveToken(mode: AuthMode): Promise<string | null> {
    let raw: Promise<string | null>;
    try {
      raw = Promise.resolve(getToken());
    } catch {
      raw = Promise.resolve(null);
    }
    const token = await withTimeout(raw, mode === "public" ? PUBLIC_TOKEN_TIMEOUT_MS : PROTECTED_TOKEN_TIMEOUT_MS, null);
    if (mode === "protected" && !token) {
      // Never send an unauthenticated request to a protected endpoint.
      throw new ApiError(401, "TOKEN_TIMEOUT", "Please sign in again.");
    }
    return token;
  }

  async function request<T>(
    path: string,
    init: { method?: string; body?: unknown } = {},
    opts: RequestOptions = {},
  ): Promise<T> {
    const mode = opts.auth ?? "protected";
    const token = await resolveToken(mode);

    const res = await fetch(`${API_URL}${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });

    if (!res.ok) {
      interface ErrorPayload {
        error?: { code?: string; message?: string; details?: unknown };
      }
      let errorPayload: ErrorPayload | null = null;
      try {
        errorPayload = (await res.json()) as ErrorPayload;
      } catch {
        // Non-JSON error body - fall through to generic message.
      }
      const status = res.status;
      const code = errorPayload?.error?.code ?? (status === 401 ? "UNAUTHORIZED" : status === 403 ? "FORBIDDEN" : "HTTP_ERROR");
      const message =
        errorPayload?.error?.message ??
        (status === 401
          ? "Your session has expired. Please sign in again."
          : status === 403
            ? "You do not have access to this resource."
            : `Request failed with status ${status}.`);
      throw new ApiError(status, code, message, errorPayload?.error?.details);
    }

    return (await res.json()) as T;
  }

  return {
    get: <T>(path: string, opts?: RequestOptions) => request<T>(path, {}, opts),
    post: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>(path, { method: "POST", body }, opts),
    patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>(path, { method: "PATCH", body }, opts),
  };
}

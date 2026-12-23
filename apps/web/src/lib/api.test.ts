/**
 * Unit tests for the API client token handling (Phase 3 carry-over fix):
 * - public requests: short 1.5s timeout, proceed WITHOUT a token if Clerk is
 *   unavailable;
 * - protected requests: wait up to 10s, then throw the typed TOKEN_TIMEOUT
 *   error ("Please sign in again") instead of sending unauthenticated calls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createApiClient,
  PROTECTED_TOKEN_TIMEOUT_MS,
  PUBLIC_TOKEN_TIMEOUT_MS,
} from "./api";

type FetchMock = ReturnType<typeof vi.fn>;

function mockFetchWithOkJson(): FetchMock {
  const fn = vi.fn(async () =>
    new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("api client token handling", () => {
  it("public mode: proceeds without a token when getToken never resolves (1.5s timeout)", async () => {
    mockFetchWithOkJson();
    const never = () => new Promise<string | null>(() => undefined);
    const client = createApiClient(never);

    const promise = client.get("/api/jobs", { auth: "public" });
    // Before the timeout nothing has been sent.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PUBLIC_TOKEN_TIMEOUT_MS + 1);
    await expect(promise).resolves.toEqual({ ok: true });

    const headers = vi.mocked(fetch).mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it("public mode: uses the token when Clerk resolves quickly", async () => {
    mockFetchWithOkJson();
    const client = createApiClient(() => Promise.resolve("tok_123"));
    await expect(client.get("/api/jobs", { auth: "public" })).resolves.toEqual({ ok: true });
    const headers = vi.mocked(fetch).mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok_123");
  });

  it("protected mode: throws typed TOKEN_TIMEOUT (never sends unauthenticated) when no token", async () => {
    mockFetchWithOkJson();
    const never = () => new Promise<string | null>(() => undefined);
    const client = createApiClient(never);

    const promise = client.get("/api/me");
    const expectation = expect(promise).rejects.toMatchObject({
      status: 401,
      code: "TOKEN_TIMEOUT",
      message: "Please sign in again.",
    });
    await vi.advanceTimersByTimeAsync(PROTECTED_TOKEN_TIMEOUT_MS + 1);
    await expectation;
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("protected mode: waits for a slow token (up to 10s) and sends it", async () => {
    mockFetchWithOkJson();
    const slow = () => new Promise<string | null>((resolve) => setTimeout(() => resolve("slow_tok"), 5_000));
    const client = createApiClient(slow);

    const promise = client.get("/api/me");
    await vi.advanceTimersByTimeAsync(5_100);
    await expect(promise).resolves.toEqual({ ok: true });
    const headers = vi.mocked(fetch).mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer slow_tok");
  });

  it("protected mode: a getToken that throws is treated as no token", async () => {
    mockFetchWithOkJson();
    const throws = () => {
      throw new Error("Clerk not ready");
    };
    const client = createApiClient(throws as unknown as () => Promise<string | null>);

    const promise = client.get("/api/me");
    const expectation = expect(promise).rejects.toMatchObject({ code: "TOKEN_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(PROTECTED_TOKEN_TIMEOUT_MS + 1);
    await expectation;
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("defaults to protected mode when no option is given", async () => {
    mockFetchWithOkJson();
    const never = () => new Promise<string | null>(() => undefined);
    const client = createApiClient(never);

    const promise = client.post("/api/applications/x/apply", {});
    const expectation = expect(promise).rejects.toMatchObject({ code: "TOKEN_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(PROTECTED_TOKEN_TIMEOUT_MS + 1);
    await expectation;
  });
});

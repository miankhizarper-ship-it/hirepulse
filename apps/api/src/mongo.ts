/**
 * Mongo helper (Phase 4 rewrite after measured evidence).
 *
 * The native `mongodb` driver works on Workers when nodejs_compat is enabled
 * (see wrangler.jsonc), but a MongoClient created inside one request context
 * must not be shared with later requests: workerd schedules promise
 * continuations in the context that created them and DROPS them once that
 * context has ended (compatibility flag `handle_cross_request_promise_resolution`,
 * default since 2024-10-14). The driver's connection pool and topology
 * monitoring are promise chains created by the first request, so every later
 * request awaiting them hangs ("Worker's code had hung") or hits
 * MongoPoolClearedError. A ctx.waitUntil() on the connect promise only kept
 * the handshake alive - the driver's background I/O still died with the
 * first request (measured: stress success rate unchanged at 9.7%).
 *
 * Chosen pattern (measured, see scripts/stress.ts): ONE MongoClient per
 * request. The request handler registers its full lifetime (connect -> work
 * -> close) with ctx.waitUntil(), so all of the driver's promises live in
 * exactly one still-alive context. Nothing is shared across requests, which
 * eliminates the failure class by construction. Trade-off: a fresh TLS +
 * auth handshake per request (cheap against local mongod; one extra round
 * trip against Atlas - documented in the README). Pool size is small (4)
 * because a request performs a handful of queries at most.
 */
import { MongoClient, type Db } from "mongodb";
import type { ExecCtx } from "./mongo-ctx";
import type { CompanyDoc, JobDoc, UserDoc } from "@hirepulse/shared";
import type { Env } from "./env";

const SERVER_SELECTION_TIMEOUT_MS = 5_000;
const CONNECT_TIMEOUT_MS = 5_000;
const SOCKET_TIMEOUT_MS = 10_000;

/**
 * Per-request connection pool size. A request runs a handful of queries at
 * most (some in parallel via Promise.all). Measured with scripts/stress.ts
 * in Phase 5: see the README for the 1-vs-2-vs-4 comparison that picked the
 * default. Override with MONGO_POOL_SIZE for measurement runs.
 */
export function poolSize(env: { MONGO_POOL_SIZE?: string }): number {
  const n = Number(env.MONGO_POOL_SIZE);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : 2;
}

const DRIVER_OPTIONS = {
  serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
  connectTimeoutMS: CONNECT_TIMEOUT_MS,
  socketTimeoutMS: SOCKET_TIMEOUT_MS,
  maxIdleTimeMS: 10_000,
  maxPoolSize: 2, // default; overridden per-request via MONGO_POOL_SIZE
  retryWrites: true,
  retryReads: true,
  appName: "hirepulse-api",
} as const;



/**
 * Open a per-request client, run fn(db), then close the client. The whole
 * lifetime is registered with ctx.waitUntil so workerd keeps the request
 * context (and thus all driver promises) alive until the client is drained.
 * One automatic retry on MongoNetworkError (workerd may kill a connecting
 * socket under load; the retry is a fresh client).
 */
export async function withDb<T>(
  env: Env,
  ctx: ExecCtx | undefined,
  fn: (db: Db) => Promise<T>,
): Promise<T> {
  async function attempt(): Promise<T> {
    const client = new MongoClient(env.MONGODB_URI, { ...DRIVER_OPTIONS, maxPoolSize: poolSize(env) });
    const lifetime = (async () => {
      try {
        await client.connect();
        return await fn(client.db(env.MONGO_DB_NAME || "hirepulse"));
      } finally {
        await client.close().catch(() => undefined);
      }
    })();
    ctx?.waitUntil(lifetime);
    return lifetime;
  }
  try {
    return await attempt();
  } catch (err) {
    if ((err as { name?: string }).name === "MongoNetworkError" || (err as { code?: string }).code === "ETIMEDOUT") {
      return attempt();
    }
    throw err;
  }
}

/**
 * Per-request client WITH an explicit session for MongoDB transactions
 * (employer stage changes). When USE_TRANSACTIONS is enabled the caller uses
 * session.withTransaction; on a standalone dev mongod startSession may still
 * work but withTransaction will fail, so callers must catch and fall back to
 * the non-transactional path (see routes/employer.ts applyStageChange).
 */
export async function withDbSession<T>(
  env: Env,
  ctx: ExecCtx | undefined,
  fn: (db: Db, session: import("mongodb").ClientSession | null) => Promise<T>,
): Promise<T> {
  const client = new MongoClient(env.MONGODB_URI, { ...DRIVER_OPTIONS, maxPoolSize: poolSize(env) });
  const lifetime = (async () => {
    try {
      await client.connect();
      const db = client.db(env.MONGO_DB_NAME || "hirepulse");
      let session: import("mongodb").ClientSession | null = null;
      try {
        session = client.startSession();
      } catch {
        session = null;
      }
      try {
        return await fn(db, session);
      } finally {
        await session?.endSession().catch(() => undefined);
      }
    } finally {
      await client.close().catch(() => undefined);
    }
  })();
  ctx?.waitUntil(lifetime);
  return lifetime;
}

/**
 * Typed collection getters inside a per-request client lifetime. Generic arg
 * is the document shape. Prefer withDb when the collections are only needed
 * for a bounded block of work.
 */
export async function getCollections<T>(
  env: Env,
  ctx: ExecCtx | undefined,
  use: (collections: {
    users: import("mongodb").Collection<UserDoc>;
    companies: import("mongodb").Collection<CompanyDoc>;
    jobs: import("mongodb").Collection<JobDoc>;
    /** Full handle for collections outside the standard three (e.g. webhook_events). */
    db: import("mongodb").Db;
  }) => Promise<T>,
): Promise<T> {
  return withDb(env, ctx, (db) =>
    use({
      users: db.collection<UserDoc>("users"),
      companies: db.collection<CompanyDoc>("companies"),
      jobs: db.collection<JobDoc>("jobs"),
      db,
    }),
  );
}

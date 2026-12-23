/**
 * In-memory mock of the app's Mongo helper (imported via vi.mock in tests).
 * Implements exactly the operations the API uses, so handler logic (not the
 * mock) determines test outcomes.
 */
import type { UserDoc } from "@hirepulse/shared";

let users: UserDoc[] = [];

export const __setUsers = (docs: UserDoc[]): void => {
  users = docs;
};
export const __getUsers = (): UserDoc[] => users;
export const resetCollections = (): void => {
  users = [];
};

type ExecCtxLike = unknown;

/**
 * Phase 4 signature: per-request client lifetime with an optional
 * ExecutionContext. The mock runs the callback immediately - there is no
 * real client to keep alive in tests.
 */
export async function withDb<T>(_env: unknown, _ctx: ExecCtxLike, fn: (db: unknown) => Promise<T>): Promise<T> {
  return fn({
    command: async () => ({ ok: 1 }),
    collection: () => {
      throw new Error("withDb(collection) is not mocked - use getCollections");
    },
  });
}

export async function getCollections<T>(_env: unknown, _ctx: ExecCtxLike, use: (collections: { users: unknown; db: unknown }) => Promise<T>): Promise<T> {
  const seenSvixIds = new Set<string>();
  const db = {
    // webhook_events ledger (Phase 6A STEP 5) - in-memory equivalent.
    collection(name: string) {
      if (name !== "webhook_events") {
        throw new Error(`mock db.collection(${name}) is not mocked`);
      }
      return {
        async findOne(query: { svixId?: string }) {
          return query.svixId && seenSvixIds.has(query.svixId) ? { svixId: query.svixId } : null;
        },
        async insertOne(doc: { svixId: string }) {
          if (seenSvixIds.has(doc.svixId)) {
            const err = new Error("E11000 duplicate key") as Error & { code?: number };
            err.code = 11000;
            throw err;
          }
          seenSvixIds.add(doc.svixId);
          return { acknowledged: true };
        },
      };
    },
  };
  return use({
    db,
    users: {
      async findOne(query: { clerkId?: string }) {
        return users.find((u) => u.clerkId === query.clerkId) ?? null;
      },
      async insertOne(doc: UserDoc) {
        if (users.some((u) => u.clerkId === doc.clerkId)) {
          const err = new Error("E11000 duplicate key") as Error & { code?: number };
          err.code = 11000;
          throw err;
        }
        users.push(doc);
        return { acknowledged: true, insertedId: doc.clerkId };
      },
      async findOneAndUpdate(query: { clerkId?: string }, update: { $set: Partial<UserDoc> }) {
        const doc = users.find((u) => u.clerkId === query.clerkId);
        if (!doc) return null;
        Object.assign(doc, update.$set);
        return doc;
      },
      async updateOne(query: { clerkId?: string }, update: { $set: Partial<UserDoc> }) {
        const doc = users.find((u) => u.clerkId === query.clerkId);
        if (!doc) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
        Object.assign(doc, update.$set);
        return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
      },
      async deleteOne(query: { clerkId?: string }) {
        const before = users.length;
        users = users.filter((u) => u.clerkId !== query.clerkId);
        return { acknowledged: true, deletedCount: before - users.length };
      },
    },
  } as const);
}

export async function closeMongo(): Promise<void> {}

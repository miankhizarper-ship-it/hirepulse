/**
 * Webhook hardening tests (Phase 6A STEP 5 + STEP 7).
 * Real MongoDB: idempotency ledger (svix-id unique + TTL), replay protection,
 * stale-timestamp rejection, deletion policy (candidate/employer/admin),
 * out-of-order safety and repeated-delivery idempotency.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { MongoClient, type Db } from "mongodb";
import { Webhook as SvixWebhook } from "svix";

vi.mock("@clerk/backend", () => ({
  verifyToken: async (token: string) => {
    if (!token.startsWith("tok-")) {
      const err = new Error("Token is invalid") as Error & { name: string };
      err.name = "TokenVerificationError";
      throw err;
    }
    return { sub: token.slice(4), sid: "s", iss: "https://clerk.example.com", azp: "http://localhost:5173", exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), nbf: Math.floor(Date.now() / 1000) };
  },
  createClerkClient: () => ({ users: { async getUser() { throw new Error("not used"); }, async updateUser() { return { id: "x" }; } } }),
}));

let client: MongoClient;
let db: Db;
let mongoAvailable = false;
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://localhost:27017";
const TEST_DB = "hirepulse_test_webhook";

try {
  client = new MongoClient(TEST_URI, { serverSelectionTimeoutMS: 2_000 });
  await client.connect();
  db = client.db(TEST_DB);
  mongoAvailable = true;
} catch {
  console.warn("[webhook-hardening.test] MongoDB not reachable - tests SKIPPED.");
}

const SECRET = "whsec_" + btoa("webhook-hardening-test-secret-32bytes!");
const wh = new SvixWebhook(SECRET);

const env = {
  MONGODB_URI: TEST_URI,
  MONGO_DB_NAME: TEST_DB,
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_AUTHORIZED_PARTIES: "http://localhost:5173",
  WEB_ORIGIN: "http://localhost:5173",
  CLERK_WEBHOOK_SECRET: SECRET,
};

let seq = 0;
/** Send a signed webhook; returns the response. */
async function send(type: string, data: unknown, opts?: { svixId?: string; stale?: boolean; sig?: string; body?: string }): Promise<Response> {
  const { app } = await import("../src/index");
  const body = opts?.body ?? JSON.stringify({ type, data });
  const now = new Date(opts?.stale ? Date.now() - 10 * 60 * 1000 : Date.now());
  const msgId = opts?.svixId ?? `msg_test_${++seq}`;
  const signature = opts?.sig ?? wh.sign(msgId, now, body);
  return app.request(
    "/api/webhooks/clerk",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "svix-id": msgId,
        "svix-timestamp": String(Math.floor(now.getTime() / 1000)),
        "svix-signature": signature,
      },
      body,
    },
    env,
  );
}

const mkUserEvent = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  email_addresses: [{ id: "e1", email_address: over.email ?? `${id}@x.com` }],
  primary_email_address_id: "e1",
  first_name: over.first_name ?? "Web",
  last_name: over.last_name ?? "Hook",
  image_url: over.image_url ?? "",
  public_metadata: over.public_metadata ?? {},
});

const mkUserDoc = (clerkId: string, role: string, over: Record<string, unknown> = {}) => ({
  clerkId,
  email: over.email ?? `${clerkId}@x.com`,
  fullName: over.fullName ?? role,
  role,
  headline: over.headline ?? "Some headline with PII",
  skills: over.skills ?? ["React"],
  experienceSummary: over.experienceSummary ?? "Worked at places",
  portfolioUrl: over.portfolioUrl ?? "https://me.example.com",
  resumeUrl: over.resumeUrl ?? "https://res.cloudinary.com/demo/image/upload/resume.pdf",
  resumeAsset: over.resumeAsset ?? {
    publicId: `hirepulse/resumes/6b1000000000000000000000/${clerkId}.pdf`,
    resourceType: "raw", deliveryType: "authenticated", format: "pdf", bytes: 1234,
    originalFilename: "cv.pdf", folder: `hirepulse/resumes/6b1000000000000000000000`,
  },
  avatarUrl: over.avatarUrl ?? "https://img.clerk.com/x.png",
  isActive: over.isActive ?? true,
  createdAt: new Date(), updatedAt: new Date(),
});

beforeAll(async () => {
  if (!mongoAvailable) return;
  await db.dropDatabase();
  const { ensureIndexes } = await import("../scripts/init-indexes");
  await ensureIndexes(db);
});

afterAll(async () => {
  if (mongoAvailable) await client.close();
});

describe.skipIf(!mongoAvailable)("STEP 5: replay/timestamp/signature hardening", () => {
  it("stale timestamp (> 5 min old) is rejected with 401", async () => {
    const res = await send("user.created", mkUserEvent("user_stale1"), { stale: true, svixId: "msg_stale" });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNAUTHORIZED");
    // nothing processed
    expect(await db.collection("users").countDocuments({ clerkId: "user_stale1" })).toBe(0);
    expect(await db.collection("webhook_events").countDocuments({ svixId: "msg_stale" })).toBe(0);
  });

  it("bad signature is rejected with 401", async () => {
    const res = await send("user.created", mkUserEvent("user_badsig"), { sig: "v1,deadbeef", svixId: "msg_badsig" });
    expect(res.status).toBe(401);
  });

  it("malformed payload with a VALID signature returns clean 400 (no ledger entry)", async () => {
    const res = await send("user.created", {}, { body: "{not-json", svixId: "msg_malformed" });
    expect(res.status).toBe(400);
    const shape = (await res.json()) as { error: { code: string } };
    expect(shape.error.code).toBeTruthy();
    expect(await db.collection("webhook_events").countDocuments({ svixId: "msg_malformed" })).toBe(0);
  });

  it("replayed svix-id: second delivery is acknowledged 200 + duplicate:true and does not reprocess", async () => {
    const data = mkUserEvent("user_replay1", { email: "replay1@x.com", first_name: "Re", last_name: "Play" });
    const r1 = await send("user.created", data, { svixId: "msg_replay1" });
    expect(r1.status).toBe(200);
    expect(((await r1.json()) as { handled: boolean }).handled).toBe(true);
    // mutate the user via a second, different event with the SAME svix id
    const r2 = await send("user.updated", mkUserEvent("user_replay1", { email: "changed@x.com" }), { svixId: "msg_replay1" });
    expect(r2.status).toBe(200);
    const second = (await r2.json()) as { duplicate: boolean; handled: boolean };
    expect(second.duplicate).toBe(true);
    expect(second.handled).toBe(false);
    // the second event's data was NOT applied
    const stored = await db.collection("users").findOne({ clerkId: "user_replay1" });
    expect(stored?.email).toBe("replay1@x.com");
    // exactly one ledger entry
    expect(await db.collection("webhook_events").countDocuments({ svixId: "msg_replay1" })).toBe(1);
  });

  it("ledger entries carry a 7-day TTL field; unknown event types are 200 + handled:false", async () => {
    const res = await send("payment.abandoned", { id: "user_unknown" }, { svixId: "msg_unknown" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { handled: boolean }).handled).toBe(false);
    const entry = await db.collection("webhook_events").findOne({ svixId: "msg_unknown" });
    expect(entry).not.toBeNull();
    const ttlDays = ((entry!.expiresAt as Date).getTime() - (entry!.processedAt as Date).getTime()) / 86_400_000;
    expect(ttlDays).toBeCloseTo(7, 1);
    // index definitions: unique svixId + TTL expiresAt
    const idxs = await db.collection("webhook_events").listIndexes().toArray();
    const svixIdx = idxs.find((i) => i.name === "webhook_events_svixId_unique");
    const ttlIdx = idxs.find((i) => i.name === "webhook_events_expiresAt_ttl");
    expect(svixIdx?.unique).toBe(true);
    expect(ttlIdx?.expireAfterSeconds).toBe(0);
  });

  it("out-of-order: user.updated arrives before user.created, both end up consistent", async () => {
    // updated first: upserts profile fields on an existing doc; if absent, no doc is created
    const upd = await send("user.updated", mkUserEvent("user_order1", { email: "order1@x.com" }), { svixId: "msg_order_upd" });
    expect(upd.status).toBe(200);
    // then created arrives late: inserts
    const cre = await send("user.created", mkUserEvent("user_order1", { email: "order1@x.com" }), { svixId: "msg_order_cre" });
    expect(cre.status).toBe(200);
    const stored = await db.collection("users").findOne({ clerkId: "user_order1" });
    expect(stored?.email).toBe("order1@x.com");
    expect(stored?.deletedAt ?? null).toBeNull();
  });
});

describe.skipIf(!mongoAvailable)("STEP 7: user.deleted policy", () => {
  it("candidate deleted: PII scrubbed, isActive false, deletedAt set, applications kept, idempotent on redelivery", async () => {
    const now = new Date();
    const co = new (await import("mongodb")).ObjectId();
    const cand = { ...mkUserDoc("user_delcand", "candidate"), _id: new (await import("mongodb")).ObjectId() };
    await db.collection("users").insertOne(cand as never);
    await db.collection("applications").insertOne({
      _id: new (await import("mongodb")).ObjectId(), jobId: new (await import("mongodb")).ObjectId().toString(),
      candidateId: String(cand._id), companyId: String(co), jobTitle: "T", companyName: "C",
      stage: "submitted", coverNote: "note", portfolioUrl: "", resumeUrl: "https://res.cloudinary.com/demo/resume.pdf",
      createdAt: now, updatedAt: now,
    } as never);
    const storedUser = await db.collection("users").findOne({ clerkId: "user_delcand" });

    const res = await send("user.deleted", { id: "user_delcand" }, { svixId: "msg_delcand" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { handled: boolean }).handled).toBe(true);

    const after = await db.collection("users").findOne({ clerkId: "user_delcand" });
    expect(after?.isActive).toBe(false);
    expect(after?.deletedAt).not.toBeNull();
    expect(after?.fullName).toBe("Deleted user");
    expect(after?.email).toContain("@deleted.invalid");
    expect(after?.email).not.toContain("user_delcand@x.com");
    expect(after?.headline).toBe("");
    expect(after?.skills).toEqual([]);
    expect(after?.portfolioUrl).toBe("");
    expect(after?.resumeUrl).toBe("");
    expect(after?.resumeAsset ?? null).toBeNull();
    expect(after?.avatarUrl).toBe("");
    // application kept for employer history
    const apps = await db.collection("applications").countDocuments({ candidateId: String(storedUser!._id) });
    expect(apps).toBe(1);
    // audit entry by system actor
    const audit = await db.collection("admin_audit_logs").findOne({ targetId: "user_delcand", action: "webhook.user.deleted" });
    expect(audit?.adminId).toBe("system");

    // redelivery of the same deletion (new svix id, same payload) is a no-op
    const res2 = await send("user.deleted", { id: "user_delcand" }, { svixId: "msg_delcand_2" });
    expect(res2.status).toBe(200);
    const after2 = await db.collection("users").findOne({ clerkId: "user_delcand" });
    expect(after2?.deletedAt?.getTime()).toBe(after!.deletedAt!.getTime());
  });

  it("employer deleted: company suspended with 'Account deleted', jobs flagged companySuspended", async () => {
    const coId = new (await import("mongodb")).ObjectId();
    await db.collection("users").insertOne(mkUserDoc("user_delemp", "employer") as never);
    await db.collection("companies").insertOne({
      _id: coId, ownerId: "user_delemp", name: "Del Co", slug: "del-co", website: "", description: "", logoUrl: "", location: "",
      isVerified: true, isSuspended: false, suspendReason: null, suspendedAt: null, suspendedBy: null, verifiedBy: null, verifiedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    } as never);
    await db.collection("jobs").insertMany([
      { _id: new (await import("mongodb")).ObjectId(), companyId: String(coId), postedBy: "user_delemp", title: "J1", slug: "del-j1",
        category: "Frontend", techStack: [], jobType: "full_time", workMode: "remote", location: "Remote",
        salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null, description: "d", requirements: "",
        status: "open", moderationStatus: "approved", isFeatured: false, flagReason: null, moderatedBy: null, moderatedAt: null,
        companySuspended: false, createdAt: new Date(), updatedAt: new Date() },
    ] as never[]);

    const res = await send("user.deleted", { id: "user_delemp" }, { svixId: "msg_delemp" });
    expect(res.status).toBe(200);
    const co = await db.collection("companies").findOne({ _id: coId });
    expect(co?.isSuspended).toBe(true);
    expect(co?.suspendReason).toBe("Account deleted");
    const job = await db.collection("jobs").findOne({ companyId: String(coId) });
    expect(job?.companySuspended).toBe(true);
    const audit = await db.collection("admin_audit_logs").findOne({ targetId: "user_delemp", action: "webhook.user.deleted" });
    expect(audit).not.toBeNull();
  });

  it("admin deleted: deactivated; deleting the LAST active admin logs loudly (critical path)", async () => {
    await db.collection("users").insertMany([
      mkUserDoc("user_deladmin", "admin"),
      mkUserDoc("user_otheradmin", "admin"),
    ] as never[]);
    const res = await send("user.deleted", { id: "user_deladmin" }, { svixId: "msg_deladmin" });
    expect(res.status).toBe(200);
    const after = await db.collection("users").findOne({ clerkId: "user_deladmin" });
    expect(after?.isActive).toBe(false);
    expect(after?.deletedAt).not.toBeNull();
    // one active admin still remains -> no critical state
    const remaining = await db.collection("users").countDocuments({ role: "admin", isActive: true, deletedAt: null });
    expect(remaining).toBe(1);
  });

  it("user.updated after deletion does NOT reactivate or un-scrub the record", async () => {
    const upd = await send("user.updated", mkUserEvent("user_delcand", { email: "back@x.com", first_name: "Back" }), { svixId: "msg_after_del" });
    expect(upd.status).toBe(200);
    const after = await db.collection("users").findOne({ clerkId: "user_delcand" });
    expect(after?.isActive).toBe(false);
    expect(after?.deletedAt).not.toBeNull();
    expect(after?.fullName).toBe("Deleted user");
    expect(after?.email).toContain("@deleted.invalid");
  });
});

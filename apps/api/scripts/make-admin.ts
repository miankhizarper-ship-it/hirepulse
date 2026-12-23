/**
 * One-off admin bootstrap: make-admin -- <email>
 * Requires a real CLERK_SECRET_KEY (refuses the local placeholder) and an
 * existing Clerk user with that primary email. Sets MongoDB role="admin" AND
 * Clerk publicMetadata.role="admin" so the two stores agree from day one
 * (the user.updated webhook also syncs from metadata, but this writes the
 * source directly).
 *
 * Usage: npm run make-admin -- admin@example.com [--dev]
 *   --dev allows the placeholder local key (updates Mongo only, for the
 *   mock-auth dev path; Clerk is NOT called).
 */
import { MongoClient } from "mongodb";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error("Usage: npm run make-admin -- <email>");
  process.exit(1);
}
const dev = process.argv.includes("--dev");
const secretKey = process.env.CLERK_SECRET_KEY ?? "";

if (!secretKey || secretKey === "sk_test_local_placeholder") {
  if (!dev) {
    console.error(
      "Refusing to run against the placeholder/dev Clerk key. Configure CLERK_SECRET_KEY with a real Backend API key,\n" +
        "or pass --dev to update MongoDB only (local mock-auth development).",
    );
    process.exit(1);
  }
}

const client = new MongoClient(process.env.MONGODB_URI ?? "mongodb://localhost:27017");
await client.connect();
const db = client.db(process.env.MONGO_DB_NAME ?? "hirepulse");
const user = await db.collection("users").findOne({ email });
if (!user) {
  console.error(`No MongoDB user with email ${email}. The user must sign up first (so the webhook or lazy-sync created the document).`);
  await client.close();
  process.exit(1);
}

await db.collection("users").updateOne({ _id: user._id! }, { $set: { role: "admin", updatedAt: new Date() } });
console.log(`MongoDB: role of ${email} (${user.clerkId}) set to "admin".`);

if (!dev) {
  const { createClerkClient } = await import("@clerk/backend");
  const clerk = createClerkClient({ secretKey });
  await clerk.users.updateUser(user.clerkId, { publicMetadata: { role: "admin" } });
  console.log("Clerk: publicMetadata.role set to \"admin\".");
} else {
  console.log("--dev: Clerk not updated (no real key). Use MOCK auth with user id " + user.clerkId + ".");
}
await client.close();

/**
 * Clerk account deletion policy (Phase 6A STEP 7), called from the
 * user.deleted webhook handler.
 *
 * - Candidate deleted: soft delete + PII scrub. Applications are kept for
 *   employer history (shown as "Deleted user"); resume links return 410.
 *   The clerkId record is never reused for a new person (never reactivated).
 * - Employer deleted: soft delete + PII scrub AND their company is suspended
 *   with reason "Account deleted" (Phase 5 helper); jobs disappear from
 *   public pages; applications remain stored.
 * - Admin deleted: soft delete; if it was the LAST active admin, log loudly.
 * - Every deletion writes a system-actor audit entry.
 */
import type { Db } from "mongodb";
import type { UserDoc } from "@hirepulse/shared";
import { setCompanySuspension } from "./suspension";

export type DeletionRole = "candidate" | "employer" | "admin";

const SYSTEM_ACTOR = { id: "system", name: "System (Clerk account deletion)" };

/** Non-identifying placeholder email (the mailbox domain does not exist). */
function scrubbedEmail(clerkId: string): string {
  return `deleted-${clerkId}@deleted.invalid`;
}

async function auditDeletion(
  db: Db,
  role: DeletionRole,
  clerkId: string,
  summary: string,
  after: Record<string, unknown>,
): Promise<void> {
  try {
    await db.collection("admin_audit_logs").insertOne({
      adminId: SYSTEM_ACTOR.id,
      adminName: SYSTEM_ACTOR.name,
      action: "webhook.user.deleted",
      targetType: role === "admin" ? "admin_user" : role === "employer" ? "employer_user" : "candidate_user",
      targetId: clerkId,
      summary,
      before: null,
      after,
      reason: "Account deleted via Clerk",
      createdAt: new Date(),
    } as never);
  } catch (err) {
    // Audit must never break deletion handling; loud server-side log instead.
    console.error("[user-deletion] audit write failed:", err instanceof Error ? err.message : err);
  }
}

/**
 * Soft-delete + PII scrub shared by all roles. Idempotent: a second delivery
 * finds deletedAt already set and returns without changes.
 */
export async function softDeleteUser(db: Db, user: UserDoc, clerkId: string): Promise<{ alreadyDeleted: boolean }> {
  const now = new Date();
  if (user.deletedAt) return { alreadyDeleted: true };
  const role = user.role;
  await db.collection<UserDoc>("users").updateOne(
    { _id: user._id, deletedAt: { $in: [null, undefined] } },
    {
      $set: {
        isActive: false,
        deletedAt: now,
        updatedAt: now,
        // PII scrub: nothing identifying survives on the user document.
        fullName: "Deleted user",
        email: scrubbedEmail(clerkId),
        headline: "",
        skills: [],
        experienceSummary: "",
        portfolioUrl: "",
        avatarUrl: "",
        resumeUrl: "",
        resumeAsset: null,
      },
    },
  );
  await auditDeletion(db, role ?? "candidate", clerkId, `User account deleted (role: ${role ?? "none"})`, {
    isActive: false,
    role,
    deletedAt: now.toISOString(),
  });
  return { alreadyDeleted: false };
}

/** Employer branch: suspend the user's company with the deletion reason. */
export async function suspendCompanyForDeletedEmployer(db: Db, clerkId: string, userId: string): Promise<{ companyId: string | null; affectedJobs: number }> {
  const company = await db.collection("companies").findOne({ ownerId: clerkId });
  if (!company) return { companyId: null, affectedJobs: 0 };
  const outcome = await setCompanySuspension(
    db,
    String(company._id),
    true,
    "Account deleted",
    SYSTEM_ACTOR.id,
    SYSTEM_ACTOR.name,
  );
  await auditDeletion(db, "employer", clerkId, "Employer account deleted - company suspended", {
    companyId: String(company._id),
    affectedJobs: outcome.affectedJobs,
  });
  void userId;
  return { companyId: String(company._id), affectedJobs: outcome.affectedJobs };
}

/** Admin branch: log loudly when the last active admin is deleted. */
export async function warnIfLastAdmin(db: Db, clerkId: string): Promise<boolean> {
  const remaining = await db.collection<UserDoc>("users").countDocuments({ role: "admin", isActive: true, deletedAt: null });
  if (remaining === 0) {
    console.error(`[user-deletion] CRITICAL: Clerk account ${clerkId} was the LAST active admin. HirePulse has no active admin; recreate an admin via Clerk publicMetadata role=admin for a new user.`);
    return true;
  }
  return false;
}

/** Convenience: load the user by clerkId. */
export async function findUserByClerkId(db: Db, clerkId: string): Promise<UserDoc | null> {
  return db.collection<UserDoc>("users").findOne({ clerkId });
}

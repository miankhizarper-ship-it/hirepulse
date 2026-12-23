/**
 * Company suspension helper (Phase 5). One source of truth for suspending /
 * unsuspending a company and flipping the denormalized companySuspended flag
 * on ALL its jobs (updateMany). Used by the admin company suspend endpoint
 * AND by the admin user deactivation rule (deactivated employer => company
 * suspended with reason "Account deactivated").
 */
import type { Db } from "mongodb";
import type { CompanyDoc, JobDoc } from "@hirepulse/shared";

export interface SuspensionOutcome {
  company: CompanyDoc | null;
  affectedJobs: number;
}

export async function setCompanySuspension(
  db: Db,
  companyId: string,
  suspended: boolean,
  reason: string | null,
  adminId: string,
  adminName: string,
): Promise<SuspensionOutcome> {
  const now = new Date();
  const company = await db.collection<CompanyDoc>("companies").findOneAndUpdate(
    { _id: new (await import("mongodb")).ObjectId(companyId) },
    {
      $set: {
        isSuspended: suspended,
        suspendReason: suspended ? (reason ?? "") : null,
        suspendedAt: suspended ? now : null,
        suspendedBy: suspended ? adminId : null,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );
  if (!company) return { company: null, affectedJobs: 0 };

  const jobs = await db
    .collection<JobDoc>("jobs")
    .updateMany({ companyId: String(company._id) }, { $set: { companySuspended: suspended, updatedAt: now } });
  void adminName;
  return { company, affectedJobs: jobs.modifiedCount };
}

/**
 * True when the given company is suspended. Employer write routes call this
 * to produce 403 COMPANY_SUSPENDED with the stored reason.
 */
export function companyWriteBlock(company: CompanyDoc | undefined | null): string | null {
  if (company?.isSuspended) {
    return company.suspendReason || "This company account has been suspended by moderation.";
  }
  return null;
}

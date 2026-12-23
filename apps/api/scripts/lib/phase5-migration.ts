/**
 * Phase-5 migration, split into plan (read-only) and apply, for db:init
 * (Phase 7A-2 STEP 2). The standalone migrate-phase5.ts script reuses apply.
 *
 *  - jobs: backfill moderatedBy=null, moderatedAt=null, companySuspended=false
 *    where missing (jobs of suspended companies get true).
 *  - companies: backfill isSuspended=false, suspendReason/suspendedAt/
 *    suspendedBy/verifiedBy/verifiedAt = null where missing.
 * Safe to re-run: every filter matches only documents missing the field.
 */
import type { Db } from "mongodb";

export interface MigrationPlan {
  companiesMissingFields: number;
  jobsMissingFields: number;
  suspendedCompanies: number;
}

export interface MigrationApplyResult {
  companiesUpdated: number;
  jobsUpdated: number;
}

/** Read-only counts: how many documents WOULD change. Mutates nothing. */
export async function planMigration(db: Db): Promise<MigrationPlan> {
  const [companiesMissingFields, jobsMissingFields, suspendedCompanies] = await Promise.all([
    db.collection("companies").countDocuments({ isSuspended: { $exists: false } }),
    db.collection("jobs").countDocuments({ moderatedBy: { $exists: false } }),
    db.collection("companies").countDocuments({ isSuspended: true }),
  ]);
  return { companiesMissingFields, jobsMissingFields, suspendedCompanies };
}

/** Idempotent apply. Returns the number of documents touched. */
export async function applyMigration(db: Db): Promise<MigrationApplyResult> {
  const companies = await db.collection("companies").updateMany({ isSuspended: { $exists: false } }, [
    {
      $set: {
        isSuspended: false,
        suspendReason: null,
        suspendedAt: null,
        suspendedBy: null,
        verifiedBy: null,
        verifiedAt: null,
      },
    },
  ]);

  const suspended = await db
    .collection("companies")
    .find({ isSuspended: true }, { projection: { _id: 1 } })
    .toArray();
  const suspendedIds = suspended.map((c) => String(c._id));

  const jobs = await db.collection("jobs").updateMany(
    { moderatedBy: { $exists: false } },
    [
      {
        $set: {
          moderatedBy: null,
          moderatedAt: null,
          companySuspended: {
            $cond: [{ $in: [{ $toString: "$companyId" }, suspendedIds] }, true, false],
          },
        },
      },
    ],
  );
  return { companiesUpdated: companies.modifiedCount, jobsUpdated: jobs.modifiedCount };
}

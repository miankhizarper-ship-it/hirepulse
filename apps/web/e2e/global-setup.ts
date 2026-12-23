/**
 * Playwright global setup (Phase 6B STEP 3).
 *
 * Resets and seeds the DEDICATED e2e database (hirepulse_e2e). The dev
 * database (hirepulse) is never touched. Deterministic fixtures for all four
 * roles. Cloudinary is NOT contacted anywhere in the suite: uploads and
 * signed resume links are simulated (see helpers.ts route mocks).
 *
 * Fixture inventory:
 *   users    e2e_candidate (profile + private resume asset),
 *            e2e_candidate2 (no resume asset, external link),
 *            e2e_roleless (role null), e2e_employer (verified co),
 *            e2e_employer_unverified, e2e_employer_suspended,
 *            e2e_admin, e2e_admin2, e2e_bulk_0..259
 *   jobs     j-open (approved/open), j-paused, j-closed, j-pending
 *            (unverified co -> not public), j-hot (260 submitted
 *            applicants), j-apply-target (nobody applied),
 *            12 featured jobs (cap = 12)
 *   apps     e2e_candidate -> j-open (with seeded employer note + events),
 *            260 bulk apps on j-hot
 *   audit    two seeded entries
 */
import { MongoClient } from "mongodb";
import type { FullConfig } from "@playwright/test";
import { ensureIndexes } from "../../api/scripts/init-indexes";

function bulkCandidate(n: number): Record<string, unknown> {
  return {
    clerkId: `e2e_bulk_${n}`,
    email: `bulk${n}@e2e.hirepulse.test`,
    fullName: `Bulk Candidate ${String(n).padStart(3, "0")}`,
    role: "candidate",
    headline: "E2E bulk candidate",
    skills: ["react"],
    experienceSummary: "",
    portfolioUrl: "",
    resumeUrl: "",
    avatarUrl: "",
    isActive: true,
    createdAt: daysAgo(30),
    updatedAt: daysAgo(1),
    deletedAt: null,
  };
}

const DB = "hirepulse_e2e";
const NOW = new Date();
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 24 * 3600 * 1000);

/**
 * Reset + reseed the dedicated e2e database. Exported so BOTH Playwright
 * projects (desktop, mobile) can start from identical fixtures: the desktop
 * project mutates the data (approves jobs, applies, moves pipeline stages),
 * and the mobile project must not run against those leftovers.
 */
export async function resetAndSeedE2eDb(): Promise<void> {
  const uri = process.env.E2E_MONGODB_URI ?? "mongodb://localhost:27017";
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const db = client.db(DB);

  // Reset: drop every collection (also drops indexes; e2e queries are tiny
  // and this DB is recreated per run).
  const names = await db.listCollections().toArray();
  for (const n of names) await db.collection(n.name).drop().catch(() => undefined);

  // --- users --------------------------------------------------------------
  const users = db.collection("users");
  await users.insertMany([
    {
      clerkId: "e2e_admin",
      email: "admin@e2e.hirepulse.test",
      fullName: "E2E Admin",
      role: "admin",
      headline: "",
      skills: [],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(10),
      deletedAt: null,
    },
    {
      clerkId: "e2e_admin2",
      email: "admin2@e2e.hirepulse.test",
      fullName: "E2E Admin Two",
      role: "admin",
      headline: "",
      skills: [],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(150),
      updatedAt: daysAgo(10),
      deletedAt: null,
    },
    {
      clerkId: "e2e_candidate",
      email: "candidate@e2e.hirepulse.test",
      fullName: "Eve Candidate",
      role: "candidate",
      headline: "Senior frontend engineer",
      skills: ["react", "typescript", "css"],
      experienceSummary: "8 years building web apps.",
      portfolioUrl: "https://eve.example.dev",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(100),
      updatedAt: daysAgo(2),
      deletedAt: null,
      resumeAsset: {
        publicId: "hirepulse/e2e/resumes/eve-cv",
        resourceType: "raw",
        deliveryType: "authenticated",
        format: "pdf",
        bytes: 51_200,
        originalFilename: "eve-cv.pdf",
        folder: "resumes/e2e_candidate",
      },
    },
    {
      clerkId: "e2e_candidate2",
      email: "candidate2@e2e.hirepulse.test",
      fullName: "Frank Candidate",
      role: "candidate",
      headline: "Backend engineer",
      skills: ["node.js"],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "https://cdn.example.org/frank-cv.pdf",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(90),
      updatedAt: daysAgo(2),
      deletedAt: null,
    },
    {
      clerkId: "e2e_roleless",
      email: "roleless@e2e.hirepulse.test",
      fullName: "New User",
      role: null,
      headline: "",
      skills: [],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(1),
      updatedAt: daysAgo(1),
      deletedAt: null,
    },
    {
      clerkId: "e2e_employer",
      email: "employer@e2e.hirepulse.test",
      fullName: "Omar Employer",
      role: "employer",
      headline: "Hiring at Verified Co",
      skills: [],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(120),
      updatedAt: daysAgo(5),
      deletedAt: null,
    },
    {
      clerkId: "e2e_employer_unverified",
      email: "employer.unv@e2e.hirepulse.test",
      fullName: "Uma Unverified",
      role: "employer",
      headline: "Hiring at Unverified Co",
      skills: [],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(80),
      updatedAt: daysAgo(5),
      deletedAt: null,
    },
    {
      clerkId: "e2e_employer_suspended",
      email: "employer.susp@e2e.hirepulse.test",
      fullName: "Sara Suspended",
      role: "employer",
      headline: "Hiring at Suspended Co",
      skills: [],
      experienceSummary: "",
      portfolioUrl: "",
      resumeUrl: "",
      avatarUrl: "",
      isActive: true,
      createdAt: daysAgo(70),
      updatedAt: daysAgo(1),
      deletedAt: null,
    },
    ...Array.from({ length: 260 }, (_, n) => bulkCandidate(n)),
  ]);

  // --- companies ------------------------------------------------------------
  const companies = db.collection("companies");
  await companies.insertMany([
    {
      ownerId: "e2e_employer",
      name: "E2E Verified Co",
      slug: "e2e-verified-co",
      website: "https://verified.e2e.test",
      description: "Verified company used by the e2e suite.",
      logoUrl: "",
      location: "Lisbon",
      isVerified: true,
      isSuspended: false,
      suspendReason: null,
      suspendedAt: null,
      suspendedBy: null,
      verifiedBy: "e2e_admin",
      verifiedAt: daysAgo(60),
      createdAt: daysAgo(120),
      updatedAt: daysAgo(5),
    },
    {
      ownerId: "e2e_employer_unverified",
      name: "E2E Unverified Co",
      slug: "e2e-unverified-co",
      website: "https://unverified.e2e.test",
      description: "Unverified company used by the e2e suite.",
      logoUrl: "",
      location: "Porto",
      isVerified: false,
      isSuspended: false,
      suspendReason: null,
      suspendedAt: null,
      suspendedBy: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt: daysAgo(80),
      updatedAt: daysAgo(5),
    },
    {
      ownerId: "e2e_employer_suspended",
      name: "E2E Suspended Co",
      slug: "e2e-suspended-co",
      website: "https://suspended.e2e.test",
      description: "Suspended company used by the e2e suite.",
      logoUrl: "",
      location: "Berlin",
      isVerified: true,
      isSuspended: true,
      suspendReason: "E2E suspension",
      suspendedAt: daysAgo(3),
      suspendedBy: "e2e_admin",
      verifiedBy: "e2e_admin",
      verifiedAt: daysAgo(50),
      createdAt: daysAgo(70),
      updatedAt: daysAgo(1),
    },
  ]);
  const verifiedCo = await companies.findOne({ slug: "e2e-verified-co" });
  const unverifiedCo = await companies.findOne({ slug: "e2e-unverified-co" });
  const suspendedCo = await companies.findOne({ slug: "e2e-suspended-co" });
  if (!verifiedCo || !unverifiedCo || !suspendedCo) throw new Error("e2e seed: companies missing");

  // --- jobs -----------------------------------------------------------------
  function jobDoc(over: Record<string, unknown>): Record<string, unknown> {
    return {
      companySuspended: false,
      postedBy: "e2e_employer",
      category: "engineering",
      techStack: ["react", "typescript"],
      jobType: "full_time",
      workMode: "remote",
      location: "Remote",
      salaryMin: 60,
      salaryMax: 90,
      currency: "EUR",
      salaryPeriod: "year",
      description: "E2E seed job description.",
      requirements: "E2E seed requirements.",
      flagReason: null,
      moderatedBy: "e2e_admin",
      moderatedAt: daysAgo(20),
      createdAt: daysAgo(30),
      updatedAt: daysAgo(20),
      ...over,
    };
  }
  const jobs = db.collection("jobs");
  const jobDefs: Record<string, unknown>[] = [
    jobDoc({
      companyId: String(verifiedCo._id),
      title: "E2E Open Job",
      slug: "e2e-open-job",
      status: "open",
      moderationStatus: "approved",
      isFeatured: true,
    }),
    jobDoc({
      companyId: String(verifiedCo._id),
      title: "E2E Paused Job",
      slug: "e2e-paused-job",
      status: "paused",
      moderationStatus: "approved",
      isFeatured: false,
    }),
    jobDoc({
      companyId: String(verifiedCo._id),
      title: "E2E Closed Job",
      slug: "e2e-closed-job",
      status: "closed",
      moderationStatus: "approved",
      isFeatured: false,
    }),
    jobDoc({
      companyId: String(verifiedCo._id),
      title: "E2E Hot Job",
      slug: "e2e-hot-job",
      status: "open",
      moderationStatus: "approved",
      isFeatured: false,
    }),
    jobDoc({
      companyId: String(verifiedCo._id),
      title: "E2E Apply Target",
      slug: "e2e-apply-target",
      status: "open",
      moderationStatus: "approved",
      isFeatured: false,
    }),
    jobDoc({
      companyId: String(unverifiedCo._id),
      postedBy: "e2e_employer_unverified",
      title: "E2E Pending Job",
      slug: "e2e-pending-job",
      status: "open",
      moderationStatus: "pending",
      isFeatured: false,
      moderatedBy: null,
      moderatedAt: null,
    }),
    jobDoc({
      companyId: String(suspendedCo._id),
      postedBy: "e2e_employer_suspended",
      title: "E2E Suspended Co Job",
      slug: "e2e-suspended-co-job",
      status: "open",
      moderationStatus: "approved",
      isFeatured: false,
      companySuspended: true,
    }),
    // 12 featured jobs -> featured cap (MAX_FEATURED_JOBS default 12) is full.
    ...Array.from({ length: 12 }, (_, n) =>
      jobDoc({
        companyId: String(verifiedCo._id),
        title: `E2E Featured Job ${n + 1}`,
        slug: `e2e-featured-job-${n + 1}`,
        status: "open",
        moderationStatus: "approved",
        isFeatured: true,
        createdAt: daysAgo(40 - n),
      }),
    ),
  ];
  const insertedJobs = await jobs.insertMany(jobDefs);
  const ids = insertedJobs.insertedIds;
  const jobId = (slug: string): string => {
    const idx = jobDefs.findIndex((j) => j.slug === slug);
    return String(ids[idx]);
  };

  // --- applications -----------------------------------------------------------
  // candidateId is the users._id STRING (that is what the API stores), not
  // the Clerk id: look the seeded users up by clerkId.
  const eveUser = await users.findOne({ clerkId: "e2e_candidate" });
  const bulkUsers = await users.find({ clerkId: { $regex: "^e2e_bulk_" } }, { projection: { _id: 1, clerkId: 1 } }).toArray();
  const bulkId = new Map(bulkUsers.map((u) => [String(u.clerkId), String(u._id)]));
  const apps = db.collection("applications");
  const events = db.collection("application_events");
  const eveApp = {
    jobId: jobId("e2e-open-job"),
    candidateId: String(eveUser!._id),
    companyId: String(verifiedCo._id),
    jobTitle: "E2E Open Job",
    companyName: "E2E Verified Co",
    coverNote: "Seed application: I have 8 years of frontend experience.",
    portfolioUrl: "https://eve.example.dev",
    resumeUrl: "",
    resumeAsset: null,
    stage: "shortlisted",
    createdAt: daysAgo(10),
    updatedAt: daysAgo(9),
  };
  await apps.insertMany([
    eveApp,
    // 260 submitted applications on j-hot (Kanban load-more volume test).
    ...Array.from({ length: 260 }, (_, n) => ({
      jobId: jobId("e2e-hot-job"),
      candidateId: bulkId.get(`e2e_bulk_${n}`)!,
      companyId: String(verifiedCo._id),
      jobTitle: "E2E Hot Job",
      companyName: "E2E Verified Co",
      coverNote: "Bulk e2e application.",
      portfolioUrl: "",
      resumeUrl: "",
      resumeAsset: null,
      stage: "submitted",
      createdAt: new Date(NOW.getTime() - n * 60_000),
      updatedAt: new Date(NOW.getTime() - n * 60_000),
    })),
  ]);
  const eveAppId = await apps.findOne({ jobId: jobId("e2e-open-job"), candidateId: String(eveUser!._id) });

  await events.insertMany([
    {
      applicationId: String(eveAppId!._id),
      fromStage: null,
      toStage: "submitted",
      note: "Application submitted",
      changedBy: "e2e_candidate",
      createdAt: daysAgo(10),
    },
    {
      applicationId: String(eveAppId!._id),
      fromStage: "submitted",
      toStage: "shortlisted",
      note: "Shortlisted by employer (seed)",
      changedBy: "e2e_employer",
      createdAt: daysAgo(9),
    },
  ]);
  // Employer note that must NEVER appear in the candidate timeline.
  await db.collection("employer_notes").insertOne({
    applicationId: String(eveAppId!._id),
    jobId: jobId("e2e-open-job"),
    companyId: String(verifiedCo._id),
    authorId: "e2e_employer",
    text: "SEED INTERNAL NOTE: do not show to the candidate.",
    createdAt: daysAgo(9),
  });

  // --- audit log ---------------------------------------------------------------
  await db.collection("admin_audit_logs").insertMany([
    {
      adminId: "e2e_admin",
      adminName: "E2E Admin",
      action: "company.verify",
      targetType: "company",
      targetId: String(verifiedCo._id),
      summary: 'Verified "E2E Verified Co"',
      before: { isVerified: false },
      after: { isVerified: true },
      reason: null,
      createdAt: daysAgo(60),
    },
    {
      adminId: "e2e_admin",
      adminName: "E2E Admin",
      action: "job.approve",
      targetType: "job",
      targetId: jobId("e2e-open-job"),
      summary: 'Approved "E2E Open Job"',
      before: null,
      after: null,
      reason: null,
      createdAt: daysAgo(20),
    },
  ]);

  // Production index set (incl. the weighted text index for ?q= search).
  await ensureIndexes(db);

  await client.close();
  console.log(`[e2e] seeded ${DB}: 268 users, ${jobDefs.length} jobs, 261 applications (indexes ensured)`);
}

/**
 * Playwright global setup: seed once before the whole run. Per-project resets
 * happen in e2e/0-reset-db.spec.ts (a setup project), because the global
 * setup only runs once per run while BOTH desktop and mobile projects need a
 * pristine database.
 */
export default async function globalSetup(_config: FullConfig): Promise<void> {
  await resetAndSeedE2eDb();
}

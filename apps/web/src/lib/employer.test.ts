/**
 * Web unit tests for Phase 4 employer logic: stage transition rules, salary
 * preview formatting, job form validation (shared JobInputSchema) and the
 * Kanban allowed-move derivation.
 */
import { describe, expect, it } from "vitest";
import {
  APPLICATION_STAGE_ORDER,
  JobInputSchema,
  canTransition,
  type ApplicationStage,
  type JobInput,
} from "@hirepulse/shared";
import { formatSalary } from "./format";
import { jobTypeLabel, workModeLabel } from "./labels";

const VALID_JOB: JobInput = {
  title: "Senior TypeScript Engineer",
  category: "Frontend",
  techStack: ["React"],
  jobType: "full_time",
  workMode: "remote",
  location: "",
  salaryMin: 50000,
  salaryMax: 80000,
  currency: "EUR",
  salaryPeriod: "year",
  description:
    "We are looking for an experienced TypeScript engineer to join our platform team and build delightful products for our customers.",
  requirements: "5 years of TypeScript.",
};

describe("canTransition (allowed stage moves)", () => {
  it("allows exactly the MVP transitions", () => {
    expect(canTransition("submitted", "shortlisted")).toBe(true);
    expect(canTransition("submitted", "rejected")).toBe(true);
    expect(canTransition("shortlisted", "interview")).toBe(true);
    expect(canTransition("shortlisted", "rejected")).toBe(true);
    expect(canTransition("interview", "hired")).toBe(true);
    expect(canTransition("interview", "rejected")).toBe(true);
  });

  it("rejects skips, backwards moves and final stages", () => {
    expect(canTransition("submitted", "interview")).toBe(false);
    expect(canTransition("submitted", "hired")).toBe(false);
    expect(canTransition("shortlisted", "submitted")).toBe(false);
    expect(canTransition("hired", "rejected")).toBe(false);
    expect(canTransition("rejected", "shortlisted")).toBe(false);
    for (const from of ["hired", "rejected"] as ApplicationStage[]) {
      for (const to of APPLICATION_STAGE_ORDER) {
        if (to !== from) expect(canTransition(from, to), `${from}->${to}`).toBe(false);
      }
    }
  });

  it("Kanban 'Move to...' menu: each card offers only allowed next stages", () => {
    // Mirrors the PipelinePage derivation: candidates see only legal targets.
    const menuFor = (stage: ApplicationStage) => APPLICATION_STAGE_ORDER.filter((s) => s !== stage && canTransition(stage, s));
    expect(menuFor("submitted")).toEqual(["shortlisted", "rejected"]);
    expect(menuFor("shortlisted")).toEqual(["interview", "rejected"]);
    expect(menuFor("interview")).toEqual(["hired", "rejected"]);
    expect(menuFor("hired")).toEqual([]);
    expect(menuFor("rejected")).toEqual([]);
  });
});

describe("salary preview", () => {
  it("formats min-max with currency and period", () => {
    expect(formatSalary({ min: 50000, max: 80000, currency: "EUR", period: "year" })).toBeTruthy();
  });
  it("handles open-ended and hourly ranges without throwing", () => {
    expect(() => formatSalary({ min: 40, max: null, currency: "USD", period: "hour" })).not.toThrow();
    expect(() => formatSalary(null)).not.toThrow();
  });
  it("label maps cover every enum value", () => {
    expect(Object.keys(jobTypeLabel)).toHaveLength(3);
    expect(Object.keys(workModeLabel)).toHaveLength(3);
  });
});

describe("JobInputSchema (job form validation)", () => {
  it("accepts a valid remote job without location", () => {
    const parsed = JobInputSchema.safeParse(VALID_JOB);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      // remote defaults the location server-side; schema keeps it optional
      expect(parsed.data.location).toBe("");
    }
  });

  it("requires location for non-remote jobs", () => {
    const parsed = JobInputSchema.safeParse({ ...VALID_JOB, workMode: "onsite", location: "" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(JSON.stringify(parsed.error.issues)).toContain("Location is required");
    }
  });

  it("rejects salaryMin > salaryMax", () => {
    const parsed = JobInputSchema.safeParse({ ...VALID_JOB, salaryMin: 90000, salaryMax: 50000 });
    expect(parsed.success).toBe(false);
  });

  it("rejects short descriptions and over-long tech stacks", () => {
    expect(JobInputSchema.safeParse({ ...VALID_JOB, description: "Too short." }).success).toBe(false);
    expect(JobInputSchema.safeParse({ ...VALID_JOB, techStack: Array.from({ length: 13 }, (_, i) => `t${i}`) }).success).toBe(false);
  });

  it("rejects HTML in description (plain text only)", () => {
    expect(JobInputSchema.safeParse({ ...VALID_JOB, description: `${VALID_JOB.description} <script>alert(1)</script>` }).success).toBe(false);
  });

  it("rejects a salary range missing currency/period", () => {
    expect(JobInputSchema.safeParse({ ...VALID_JOB, currency: null, salaryPeriod: null }).success).toBe(false);
  });
});

/**
 * Unit tests for Phase 3 web helpers: the shared safeHttpsUrl schema /
 * Cloudinary trust helpers (as used by forms) and the cover-note counter.
 */
import { describe, expect, it } from "vitest";
import {
  isOwnCloudinaryAvatarUrl,
  isOwnCloudinaryResumeUrl,
  parseCloudinaryUrl,
  safeHttpsUrlSchema,
} from "@hirepulse/shared";
import { coverNoteStatus } from "./applyForm";

describe("safeHttpsUrlSchema", () => {
  it("accepts normal https URLs", () => {
    expect(safeHttpsUrlSchema.safeParse("https://example.com/resume.pdf").success).toBe(true);
    expect(safeHttpsUrlSchema.safeParse("https://res.cloudinary.com/dev-cloud/raw/upload/hirepulse/resumes/x/f.pdf").success).toBe(true);
  });

  it("rejects javascript:, data:, file: and http:", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "http://example.com/a.pdf", "not a url"]) {
      expect(safeHttpsUrlSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("rejects URLs with embedded credentials and over 2048 chars", () => {
    expect(safeHttpsUrlSchema.safeParse("https://user:pass@example.com/x").success).toBe(false);
    expect(safeHttpsUrlSchema.safeParse(`https://example.com/${"a".repeat(2100)}`).success).toBe(false);
  });
});

describe("Cloudinary trust helpers", () => {
  const cloud = "dev-cloud";
  const userId = "u1";

  it("parses cloud, resource type and folder", () => {
    const parsed = parseCloudinaryUrl(`https://res.cloudinary.com/${cloud}/raw/upload/hirepulse/resumes/${userId}/f.pdf`);
    expect(parsed).toEqual({ cloudName: cloud, resourceType: "raw", folder: `hirepulse/resumes/${userId}` });
  });

  it("own-folder checks pass only for the right cloud + folder", () => {
    const ownResume = `https://res.cloudinary.com/${cloud}/raw/upload/hirepulse/resumes/${userId}/f.pdf`;
    const ownAvatar = `https://res.cloudinary.com/${cloud}/image/upload/hirepulse/avatars/${userId}/a.jpg`;
    expect(isOwnCloudinaryResumeUrl(ownResume, cloud, userId)).toBe(true);
    expect(isOwnCloudinaryResumeUrl(ownResume, "other-cloud", userId)).toBe(false);
    expect(isOwnCloudinaryResumeUrl(ownResume, cloud, "someone-else")).toBe(false);
    expect(isOwnCloudinaryAvatarUrl(ownAvatar, cloud, userId)).toBe(true);
    expect(isOwnCloudinaryAvatarUrl(ownResume, cloud, userId)).toBe(false);
  });

  it("non-Cloudinary URLs are not own-folder", () => {
    expect(isOwnCloudinaryResumeUrl("https://example.com/resume.pdf", cloud, userId)).toBe(false);
  });
});

describe("coverNoteStatus", () => {
  it("computes trimmed length and boundaries", () => {
    expect(coverNoteStatus("").ok).toBe(false);
    expect(coverNoteStatus("   short  ").length).toBe(5);
    expect(coverNoteStatus("x".repeat(19)).ok).toBe(false);
    expect(coverNoteStatus("x".repeat(20)).ok).toBe(true);
    expect(coverNoteStatus("x".repeat(2000)).ok).toBe(true);
    expect(coverNoteStatus("x".repeat(2001)).ok).toBe(false);
  });

  it("formats the aria-live label", () => {
    expect(coverNoteStatus("hello").label).toBe("5/2000 (min 20)");
  });
});

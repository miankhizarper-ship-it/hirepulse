import { describe, expect, it } from "vitest";
import { formatSalary, timeAgo } from "./format";

describe("formatSalary", () => {
  it("formats an annual USD range", () => {
    expect(formatSalary({ min: 60000, max: 90000, currency: "USD", period: "year" })).toBe("$60k - $90k / year");
  });

  it("formats a euro range without a max", () => {
    expect(formatSalary({ min: 70000, max: null, currency: "EUR", period: "year" })).toBe("€70k+ / year");
  });

  it("formats sub-10k values with a decimal", () => {
    expect(formatSalary({ min: 6800, max: 7400, currency: "USD", period: "month" })).toBe("$6.8k - $7.4k / month");
  });

  it("does not compact hourly rates", () => {
    expect(formatSalary({ min: 45, max: 55, currency: "EUR", period: "hour" })).toBe("€45 - €55 / hour");
  });

  it("keeps the ISO code for unknown currencies", () => {
    expect(formatSalary({ min: 100000, max: 120000, currency: "CHF", period: "year" })).toBe("CHF 100k - CHF 120k / year");
  });

  it("handles missing compensation", () => {
    expect(formatSalary(null)).toBe("Compensation not listed");
  });
});

describe("timeAgo", () => {
  const now = new Date("2026-12-11T12:00:00Z");

  it("buckets seconds as just now", () => {
    expect(timeAgo("2026-12-11T11:59:40Z", now)).toBe("just now");
  });

  it("shows minutes and hours", () => {
    expect(timeAgo("2026-12-11T11:40:00Z", now)).toBe("20m ago");
    expect(timeAgo("2026-12-11T09:00:00Z", now)).toBe("3h ago");
  });

  it("shows days", () => {
    expect(timeAgo("2026-12-09T12:00:00Z", now)).toBe("2d ago");
  });

  it("shows months and years", () => {
    expect(timeAgo("2026-09-11T12:00:00Z", now)).toBe("3mo ago");
    expect(timeAgo("2024-12-11T12:00:00Z", now)).toBe("2y ago");
  });

  it("returns empty for invalid input", () => {
    expect(timeAgo("not-a-date", now)).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS,
  activeFilterCount,
  filtersFromSearchParams,
  filtersToSearchParams,
  hasActiveFilters,
  toggleInArray,
} from "./jobFilters";

describe("filtersFromSearchParams", () => {
  it("returns defaults for an empty query", () => {
    expect(filtersFromSearchParams(new URLSearchParams())).toEqual(DEFAULT_FILTERS);
  });

  it("parses repeated and comma-separated multi-values", () => {
    const params = new URLSearchParams("jobType=full_time&jobType=internship&workMode=remote,onsite&q=react&page=2&sort=newest");
    const filters = filtersFromSearchParams(params);
    expect(filters.jobType).toEqual(["full_time", "internship"]);
    expect(filters.workMode).toEqual(["remote", "onsite"]);
    expect(filters.q).toBe("react");
    expect(filters.page).toBe(2);
    expect(filters.sort).toBe("newest");
  });

  it("falls back to defaults on invalid input instead of throwing", () => {
    expect(filtersFromSearchParams(new URLSearchParams("page=not-a-number"))).toEqual(DEFAULT_FILTERS);
    expect(filtersFromSearchParams(new URLSearchParams("jobType=astronaut"))).toEqual(DEFAULT_FILTERS);
  });
});

describe("filtersToSearchParams", () => {
  it("omits defaults and empty values", () => {
    expect(filtersToSearchParams(DEFAULT_FILTERS).toString()).toBe("");
  });

  it("round-trips through the parser", () => {
    const params = filtersToSearchParams({
      q: "react",
      jobType: ["full_time", "contract"],
      workMode: ["remote"],
      techStack: ["React", "TypeScript"],
      category: "Frontend",
      sort: "newest",
      page: 3,
      limit: 24,
    });
    const parsed = filtersFromSearchParams(params);
    expect(parsed).toEqual({
      q: "react",
      jobType: ["full_time", "contract"],
      workMode: ["remote"],
      techStack: ["React", "TypeScript"],
      category: "Frontend",
      sort: "newest",
      page: 3,
      limit: 24,
    });
  });

  it("keeps limit when non-default", () => {
    const params = filtersToSearchParams({ ...DEFAULT_FILTERS, limit: 24 });
    expect(params.get("limit")).toBe("24");
  });
});

describe("helpers", () => {
  it("counts active filters", () => {
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0);
    expect(
      activeFilterCount({
        ...DEFAULT_FILTERS,
        q: "react",
        jobType: ["full_time"],
        workMode: ["remote", "onsite"],
        category: "Frontend",
        techStack: ["React"],
      }),
    ).toBe(6);
  });

  it("detects active filters for the empty state", () => {
    expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, q: "x" })).toBe(true);
  });

  it("toggles values in arrays", () => {
    expect(toggleInArray(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleInArray(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleInArray(undefined, "a")).toEqual(["a"]);
  });
});

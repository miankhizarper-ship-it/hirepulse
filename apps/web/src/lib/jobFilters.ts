/**
 * URL query <-> job filters serializer. The /jobs page state lives entirely
 * in the URL so filters are shareable and the back button works.
 */
import { jobListQueryFromSearchParams, type JobListQuery } from "@hirepulse/shared";

export type JobFilters = JobListQuery;

export const DEFAULT_FILTERS: JobFilters = {
  sort: "featured",
  page: 1,
  limit: 12,
};

/**
 * Parse the current URL search params into filters. Invalid or malformed
 * input falls back to defaults instead of throwing (the API re-validates).
 */
export function filtersFromSearchParams(params: URLSearchParams): JobFilters {
  try {
    // shared's parser uses getAll() so repeated params are preserved.
    return jobListQueryFromSearchParams(params);
  } catch {
    return { ...DEFAULT_FILTERS };
  }
}

/** Filters -> URLSearchParams, omitting defaults and empty values. */
export function filtersToSearchParams(filters: JobFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  for (const key of ["jobType", "workMode", "techStack"] as const) {
    const values = filters[key];
    if (values?.length) params.set(key, values.join(","));
  }
  if (filters.category) params.set("category", filters.category);
  if (filters.sort && filters.sort !== "featured") params.set("sort", filters.sort);
  if (filters.page && filters.page !== 1) params.set("page", String(filters.page));
  if (filters.limit && filters.limit !== 12) params.set("limit", String(filters.limit));
  return params;
}

/** True when no user-facing filter is active (used for the empty state). */
export function hasActiveFilters(filters: JobFilters): boolean {
  return Boolean(
    filters.q ||
      (filters.jobType?.length ?? 0) > 0 ||
      (filters.workMode?.length ?? 0) > 0 ||
      filters.category ||
      (filters.techStack?.length ?? 0) > 0,
  );
}

/** Number of active filters (for the mobile drawer badge). */
export function activeFilterCount(filters: JobFilters): number {
  let count = 0;
  if (filters.q) count += 1;
  count += filters.jobType?.length ?? 0;
  count += filters.workMode?.length ?? 0;
  if (filters.category) count += 1;
  count += filters.techStack?.length ?? 0;
  return count;
}

/** Toggle a value inside a multi-select filter array. */
export function toggleInArray<T>(values: T[] | undefined, value: T): T[] {
  const list = values ?? [];
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

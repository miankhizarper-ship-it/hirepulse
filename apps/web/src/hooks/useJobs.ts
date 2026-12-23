/**
 * TanStack Query hooks for public jobs/companies (Phase 2).
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type {
  CompanyJobsResponse,
  JobFilterOptions,
  JobListQuery,
  JobListResponse,
  PublicJob,
} from "@hirepulse/shared";
import { useApi } from "../lib/api-context";
import type { JobFilters } from "../lib/jobFilters";

export function useJobs(filters: JobFilters) {
  const api = useApi();
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  for (const key of ["jobType", "workMode", "techStack"] as const) {
    for (const v of filters[key] ?? []) params.append(key, v);
  }
  if (filters.category) params.set("category", filters.category);
  if (filters.sort) params.set("sort", filters.sort);
  if (filters.page && filters.page !== 1) params.set("page", String(filters.page));
  if (filters.limit && filters.limit !== 12) params.set("limit", String(filters.limit));
  const qs = params.toString();

  return useQuery({
    queryKey: ["jobs", qs],
    queryFn: () => api.get<JobListResponse>(`/api/jobs${qs ? `?${qs}` : ""}`, { auth: "public" }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useJob(idOrSlug: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ["job", idOrSlug],
    queryFn: () => api.get<{ job: PublicJob }>(`/api/jobs/${idOrSlug}`, { auth: "public" }),
    enabled: Boolean(idOrSlug),
    retry: false,
    staleTime: 60_000,
  });
}

export function useCompany(slug: string | undefined, page: number) {
  const api = useApi();
  return useQuery({
    queryKey: ["company", slug, page],
    queryFn: () => api.get<CompanyJobsResponse>(`/api/companies/${slug}?page=${page}`, { auth: "public" }),
    enabled: Boolean(slug),
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 30_000,
  });
}

export function useJobFilterOptions() {
  const api = useApi();
  return useQuery({
    queryKey: ["job-filters"],
    queryFn: () => api.get<JobFilterOptions>("/api/jobs/filters", { auth: "public" }),
    staleTime: 60_000,
    retry: 1,
  });
}

export function useFeaturedJobs(limit = 6) {
  const api = useApi();
  return useQuery({
    queryKey: ["jobs", "featured", limit],
    queryFn: () => api.get<JobListResponse>(`/api/jobs?sort=featured&limit=${limit}`, { auth: "public" }),
    staleTime: 60_000,
    retry: 1,
  });
}

/** Type for the list query shape used by the API (kept for future reuse). */
export type { JobListQuery };

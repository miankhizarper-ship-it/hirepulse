/**
 * TanStack Query hooks for the employer portal (Phase 4).
 * All endpoints are employer-scoped server-side; hooks just type the calls.
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CompanyDTO,
  CompanyInput,
  EmployerApplicantDetail,
  EmployerApplicantListResponse,
  EmployerJobDetail,
  EmployerJobListItem,
  EmployerJobListResponse,
  EmployerMetrics,
  EmployerNote,
  JobInput,
} from "@hirepulse/shared";
import { useApi } from "../lib/api-context";

export interface EmployerCompanyResponse {
  company: CompanyDTO | null;
}

export const EMPLOYER_COMPANY_KEY = ["employer-company"] as const;

export function useEmployerCompany() {
  const api = useApi();
  return useQuery({
    queryKey: EMPLOYER_COMPANY_KEY,
    queryFn: () => api.get<EmployerCompanyResponse>("/api/employer/company"),
    staleTime: 30_000,
  });
}

export function useCreateCompany() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CompanyInput) => api.post<EmployerCompanyResponse>("/api/employer/company", input),
    onSuccess: (data) => queryClient.setQueryData(EMPLOYER_COMPANY_KEY, data),
  });
}

export function useUpdateCompany() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CompanyInput) => api.patch<EmployerCompanyResponse>("/api/employer/company", input),
    onSuccess: (data) => queryClient.setQueryData(EMPLOYER_COMPANY_KEY, data),
  });
}

export interface EmployerJobsQuery {
  status?: string;
  q?: string;
  page?: number;
  limit?: number;
}

export function useEmployerJobs(query: EmployerJobsQuery) {
  const api = useApi();
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status);
  if (query.q) params.set("q", query.q);
  if (query.page && query.page !== 1) params.set("page", String(query.page));
  if (query.limit && query.limit !== 20) params.set("limit", String(query.limit));
  const qs = params.toString();
  return useQuery({
    queryKey: ["employer-jobs", qs],
    queryFn: () => api.get<EmployerJobListResponse>(`/api/employer/jobs${qs ? `?${qs}` : ""}`),
    placeholderData: (prev) => prev,
    staleTime: 10_000,
  });
}

export function useEmployerJob(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ["employer-job", id],
    queryFn: () => api.get<{ job: EmployerJobDetail }>(`/api/employer/jobs/${id}`),
    enabled: Boolean(id),
    retry: false,
    staleTime: 10_000,
  });
}

/** "Manage this job" probe on the public job detail page: 404 = not the owner. */
export function useOwnsJob(jobId: string | undefined, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: ["employer-job-owns", jobId],
    queryFn: () => api.get<{ job: EmployerJobDetail }>(`/api/employer/jobs/${jobId}`),
    enabled: Boolean(jobId) && enabled,
    retry: false,
    staleTime: 60_000,
  });
}

export function useCreateJob() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: JobInput) => api.post<{ job: EmployerJobListItem }>("/api/employer/jobs", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employer-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["employer-metrics"] });
    },
  });
}

export function useUpdateJob(id: string | undefined) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: JobInput) => api.patch<{ job: EmployerJobDetail }>(`/api/employer/jobs/${id}`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employer-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["employer-job", id] });
    },
  });
}

export function useUpdateJobStatus(id: string | undefined) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (status: string) => api.patch<{ status: string }>(`/api/employer/jobs/${id}/status`, { status }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employer-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["employer-job", id] });
    },
  });
}

export function useEmployerApplicants(jobId: string | undefined, stage?: string) {
  const api = useApi();
  const params = new URLSearchParams();
  if (stage) params.set("stage", stage);
  params.set("limit", "100");
  const qs = params.toString();
  return useQuery({
    queryKey: ["employer-applicants", jobId, stage ?? "all"],
    queryFn: () => api.get<EmployerApplicantListResponse>(`/api/employer/jobs/${jobId}/applications?${qs}`),
    enabled: Boolean(jobId),
    staleTime: 10_000,
    retry: false,
  });
}

/**
 * Per-stage paged applicant list (Phase 6B STEP 1e). The Kanban must never
 * silently truncate: each column pages through its stage with "Load more"
 * while the header count comes from the server's exact stageCounts.
 */
export const APPLICANT_PAGE_SIZE = 25;

export function useEmployerApplicantsInfinite(jobId: string | undefined, stage: string | null) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: ["employer-applicants", jobId, stage ?? "all", "paged"],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (stage) params.set("stage", stage);
      params.set("page", String(pageParam));
      params.set("limit", String(APPLICANT_PAGE_SIZE));
      return api.get<EmployerApplicantListResponse>(`/api/employer/jobs/${jobId}/applications?${params.toString()}`);
    },
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    enabled: Boolean(jobId),
    staleTime: 10_000,
    retry: false,
  });
}

export function useEmployerApplication(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ["employer-application", id],
    queryFn: () => api.get<{ application: EmployerApplicantDetail }>(`/api/employer/applications/${id}`),
    enabled: Boolean(id),
    retry: false,
    staleTime: 5_000,
  });
}

export function useStageChange(applicationId: string | undefined) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { toStage: string; fromStage?: string; note?: string }) =>
      api.patch<{ stage: string }>(`/api/employer/applications/${applicationId}/stage`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employer-applicants"] });
      void queryClient.invalidateQueries({ queryKey: ["employer-application", applicationId] });
      void queryClient.invalidateQueries({ queryKey: ["employer-metrics"] });
    },
  });
}

/** Board-level stage change: applicationId chosen at mutate time. */
export function useBoardStageChange() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { applicationId: string; toStage: string; fromStage?: string; note?: string }) =>
      api.patch<{ stage: string }>(`/api/employer/applications/${input.applicationId}/stage`, {
        toStage: input.toStage,
        fromStage: input.fromStage,
        note: input.note,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employer-applicants"] });
      void queryClient.invalidateQueries({ queryKey: ["employer-metrics"] });
    },
  });
}

export function useAddNote(applicationId: string | undefined) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => api.post<{ note: EmployerNote }>(`/api/employer/applications/${applicationId}/notes`, { text }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employer-application", applicationId] });
    },
  });
}

export function useEmployerMetrics() {
  const api = useApi();
  return useQuery({
    queryKey: ["employer-metrics"],
    queryFn: () => api.get<EmployerMetrics>("/api/employer/metrics"),
    staleTime: 10_000,
  });
}

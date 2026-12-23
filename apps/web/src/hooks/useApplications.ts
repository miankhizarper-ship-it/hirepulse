/**
 * TanStack Query hooks for applications (Phase 3, candidate only).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ApplicationDetail,
  ApplicationListResponse,
  ApplyInput,
  MyApplicationStatus,
  PublicApplication,
} from "@hirepulse/shared";
import { useApi } from "../lib/api-context";

export interface ApplicationPageQuery {
  stage?: string;
  page?: number;
  limit?: number;
}

export function useMyApplication(jobId: string | undefined, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: ["my-application", jobId],
    queryFn: () => api.get<MyApplicationStatus>(`/api/jobs/${jobId}/my-application`),
    enabled: Boolean(jobId) && enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useApply(jobId: string | undefined) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ApplyInput) => api.post<{ application: PublicApplication }>(`/api/jobs/${jobId}/apply`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["my-application", jobId] });
      void queryClient.invalidateQueries({ queryKey: ["applications"] });
      void queryClient.invalidateQueries({ queryKey: ["candidate-dashboard"] });
    },
  });
}

export function useMyApplications(query: ApplicationPageQuery) {
  const api = useApi();
  const params = new URLSearchParams();
  if (query.stage) params.set("stage", query.stage);
  if (query.page && query.page !== 1) params.set("page", String(query.page));
  if (query.limit && query.limit !== 10) params.set("limit", String(query.limit));
  const qs = params.toString();
  return useQuery({
    queryKey: ["applications", "mine", qs],
    queryFn: () => api.get<ApplicationListResponse>(`/api/applications/mine${qs ? `?${qs}` : ""}`),
    placeholderData: (prev) => prev,
    staleTime: 15_000,
  });
}

export function useApplication(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ["applications", "detail", id],
    queryFn: () => api.get<{ application: ApplicationDetail }>(`/api/applications/${id}`),
    enabled: Boolean(id),
    retry: false,
    staleTime: 15_000,
  });
}

/** Stage-count summary for the candidate dashboard. */
export interface ApplicationSummary {
  total: number;
  shortlisted: number;
  interviews: number;
  recent: PublicApplication[];
}

export function useApplicationSummary() {
  const api = useApi();
  return useQuery({
    queryKey: ["candidate-dashboard"],
    queryFn: async (): Promise<ApplicationSummary> => {
      // Single request: the API returns per-stage counts alongside the page.
      const all = await api.get<ApplicationListResponse>("/api/applications/mine?limit=5");
      return {
        total: all.total,
        shortlisted: all.stageCounts?.shortlisted ?? 0,
        interviews: all.stageCounts?.interview ?? 0,
        recent: all.items,
      };
    },
    staleTime: 15_000,
  });
}

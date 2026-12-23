/**
 * TanStack Query hooks for the admin panel (Phase 5).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AdminAnalytics,
  AdminCompanyListResponse,
  AdminJobDetail,
  AdminJobListResponse,
  AdminOverview,
  AdminUserListResponse,
  AuditLogListResponse,
  BulkApproveResult,
} from "@hirepulse/shared";
import { useApi } from "../lib/api-context";

export function useAdminOverview() {
  const api = useApi();
  return useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => api.get<AdminOverview>("/api/admin/overview"),
    staleTime: 15_000,
    retry: false,
  });
}

export interface AdminJobsQuery {
  moderationStatus?: string;
  status?: string;
  company?: string;
  jobType?: string;
  category?: string;
  isFeatured?: string;
  page?: number;
  limit?: number;
}

export function adminJobsQs(query: AdminJobsQuery): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== "") params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function useAdminJobs(query: AdminJobsQuery) {
  const api = useApi();
  const qs = adminJobsQs(query);
  return useQuery({
    queryKey: ["admin-jobs", qs],
    queryFn: () => api.get<AdminJobListResponse>(`/api/admin/jobs${qs}`),
    placeholderData: (prev) => prev,
    retry: false,
  });
}

export function useAdminJob(id: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ["admin-job", id],
    queryFn: () => api.get<{ job: AdminJobDetail }>(`/api/admin/jobs/${id}`),
    enabled: Boolean(id),
    retry: false,
  });
}

function invalidateAdminJobs(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ["admin-jobs"] });
  void queryClient.invalidateQueries({ queryKey: ["admin-job"] });
  void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
  void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
}

export function useModerationAction() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; action: string; reason?: string }) =>
      api.patch<{ job: { moderationStatus: string } }>(`/api/admin/jobs/${input.id}/moderation`, { action: input.action, reason: input.reason }),
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-job", input.id] });
      invalidateAdminJobs(queryClient);
    },
  });
}

export function useBulkApprove() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api.post<{ results: BulkApproveResult[] }>("/api/admin/jobs/bulk-approve", { ids }),
    onSuccess: () => invalidateAdminJobs(queryClient),
  });
}

export function useFeatureToggle() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; isFeatured: boolean }) =>
      api.patch<{ isFeatured: boolean }>(`/api/admin/jobs/${input.id}/feature`, { isFeatured: input.isFeatured }),
    onSuccess: (_d, input) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-job", input.id] });
      invalidateAdminJobs(queryClient);
    },
  });
}

export interface AdminCompaniesQuery {
  verified?: string;
  suspended?: string;
  search?: string;
  page?: number;
}

export function useAdminCompanies(query: AdminCompaniesQuery) {
  const api = useApi();
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, String(v));
  const qs = params.toString();
  return useQuery({
    queryKey: ["admin-companies", qs],
    queryFn: () => api.get<AdminCompanyListResponse>(`/api/admin/companies${qs ? `?${qs}` : ""}`),
    placeholderData: (prev) => prev,
    retry: false,
  });
}

export function useCompanyVerify() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; verified: boolean }) =>
      api.patch<{ verified: boolean }>(`/api/admin/companies/${input.id}/verify`, { verified: input.verified }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-companies"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
}

export function useCompanySuspend() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; suspended: boolean; reason?: string }) =>
      // CompanySuspendInputSchema is a strictObject: only { suspended, reason }
      // are accepted (the id goes in the path, never the body).
      api.patch<{ suspended: boolean; affectedJobs: number }>(`/api/admin/companies/${input.id}/suspend`, {
        suspended: input.suspended,
        reason: input.reason,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-companies"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
}

export interface AdminUsersQuery {
  q?: string;
  role?: string;
  isActive?: string;
  page?: number;
}

export function useAdminUsers(query: AdminUsersQuery) {
  const api = useApi();
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, String(v));
  const qs = params.toString();
  return useQuery({
    queryKey: ["admin-users", qs],
    queryFn: () => api.get<AdminUserListResponse>(`/api/admin/users${qs ? `?${qs}` : ""}`),
    placeholderData: (prev) => prev,
    retry: false,
  });
}

export function useAdminUserUpdate() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; role?: string; isActive?: boolean }) =>
      // The user update schema is a strictObject: the id goes in the path,
      // the body carries only the fields being changed.
      api.patch<{ user: { id: string; role: string; isActive: boolean } }>(`/api/admin/users/${input.id}`, {
        role: input.role,
        isActive: input.isActive,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
}

export interface AdminAuditQuery {
  targetType?: string;
  action?: string;
  page?: number;
}

export function useAdminAuditLogs(query: AdminAuditQuery) {
  const api = useApi();
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, String(v));
  const qs = params.toString();
  return useQuery({
    queryKey: ["admin-audit", qs],
    queryFn: () => api.get<AuditLogListResponse>(`/api/admin/audit-logs${qs ? `?${qs}` : ""}`),
    placeholderData: (prev) => prev,
    retry: false,
  });
}

export function useAdminAnalytics(range: string) {
  const api = useApi();
  return useQuery({
    queryKey: ["admin-analytics", range],
    queryFn: () => api.get<AdminAnalytics>(`/api/admin/analytics?range=${range}`),
    retry: false,
  });
}

/**
 * TanStack Query hooks for the authenticated profile (GET /api/me).
 * The API is the source of truth for the user's role.
 */
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import type { OnboardInput, PublicUser, Role, UpdateProfileInput } from "@hirepulse/shared";
import { useApi } from "../lib/api-context";

export interface MeResponse {
  user: PublicUser;
}

export const ME_QUERY_KEY = ["me"] as const;

export function useMe() {
  const api = useApi();
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: async () => api.get<MeResponse>("/api/me"),
    staleTime: 30_000,
    retry: (failureCount, error) => {
      // Never retry auth failures (401/403).
      const status = (error as { status?: number }).status;
      if (status === 401 || status === 403) return false;
      return failureCount < 2;
    },
  });
}

/** Home path for a role; onboarding when no role is set yet. */
export function roleHome(role: Role | null): string {
  switch (role) {
    case "candidate":
      return "/candidate";
    case "employer":
      return "/employer";
    case "admin":
      return "/admin";
    default:
      return "/onboarding";
  }
}

/** POST /api/me/onboard - one-time role selection. */
export function useOnboard() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: OnboardInput) => api.post<MeResponse>("/api/me/onboard", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    },
  });
}

/** PATCH /api/me - whitelisted profile fields only. */
export function useUpdateProfile() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateProfileInput) => api.patch<MeResponse>("/api/me", input),
    onSuccess: (data) => {
      queryClient.setQueryData<MeResponse>(ME_QUERY_KEY, data);
    },
  });
}

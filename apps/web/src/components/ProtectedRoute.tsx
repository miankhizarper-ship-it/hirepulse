/**
 * ProtectedRoute: the API (/api/me) is the source of truth for the role.
 *  - unauthenticated -> /login
 *  - role null       -> /onboarding
 *  - wrong role      -> their own dashboard
 */
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import type { Role } from "@hirepulse/shared";
import { useAuth } from "@clerk/clerk-react";
import { roleHome, useMe } from "../hooks/useMe";
import { Container, ErrorState, Spinner } from "./ui";

export function ProtectedRoute({ role, children }: { role?: Role; children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const me = useMe();
  const location = useLocation();

  if (!isLoaded || (isSignedIn && me.isLoading)) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner className="size-8" />
      </div>
    );
  }

  if (!isSignedIn) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (me.isError) {
    return (
      <Container className="max-w-xl py-16">
        <ErrorState
          message={(me.error as Error).message ?? "Could not load your profile."}
          onRetry={() => void me.refetch()}
        />
      </Container>
    );
  }

  const user = me.data?.user;
  if (!user?.role) {
    return <Navigate to="/onboarding" replace />;
  }

  if (role && user.role !== role) {
    return <Navigate to={roleHome(user.role)} replace />;
  }

  return <>{children}</>;
}

/** Full-page spinner used by the root path resolution while /api/me loads. */
export function FullPageLoader() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <Spinner className="size-8" />
    </div>
  );
}

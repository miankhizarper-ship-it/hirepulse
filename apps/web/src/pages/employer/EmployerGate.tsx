/**
 * Employer onboarding gate (Phase 6B STEP 4): lives in its own module so
 * AppRoutes can import it statically WITHOUT pulling the whole employer area
 * into the main bundle (EmployerDashboard itself is route-lazy-loaded).
 */
import { Navigate, useLocation } from "react-router";
import { Container, Skeleton } from "../../components/ui";
import { EmployerSuspensionBanner } from "../../components/employer/SuspensionBanner";
import { useEmployerCompany } from "../../hooks/useEmployer";
import { useMe } from "../../hooks/useMe";
import type { ReactNode } from "react";

/** Employer onboarding gate: no company -> /employer/company. */
export function EmployerGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const companyQuery = useEmployerCompany();
  const me = useMe();

  if (!me.isLoading && me.data?.user.role !== "employer") {
    // Non-employers go to their own home.
    return <Navigate to="/candidate" replace />;
  }
  if (companyQuery.isLoading || me.isLoading) {
    return (
      <div className="py-10">
        <Container>
          <Skeleton className="h-32 w-full" />
        </Container>
      </div>
    );
  }
  if (companyQuery.data && companyQuery.data.company === null && location.pathname !== "/employer/company") {
    return <Navigate to="/employer/company" replace />;
  }
  return (
    <>
      <div className="pt-4">
        <Container>
          <EmployerSuspensionBanner />
        </Container>
      </div>
      {children}
    </>
  );
}

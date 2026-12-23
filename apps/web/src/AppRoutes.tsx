/**
 * App routes. ProtectedRoute consults /api/me (API = source of truth).
 */
import { Navigate, Route, Routes, useLocation } from "react-router";
import type { Role } from "@hirepulse/shared";
import { ProtectedRoute } from "./components/ProtectedRoute";
import LandingPage from "./pages/LandingPage";
import JobsPage from "./pages/JobsPage";
import JobDetailPage from "./pages/JobDetailPage";
import CompanyPage from "./pages/CompanyPage";
import { lazy, Suspense } from "react";
import { LoginPage, SignupPage } from "./pages/AuthPages";
import OnboardingPage from "./pages/OnboardingPage";
import { PrivacyPolicyPage, TermsOfUsePage, ContactPage } from "./pages/LegalPages";
import { EmployerGate } from "./pages/employer/EmployerGate";
import { Spinner } from "./components/ui";
import { useRouteFocus } from "./hooks/useRouteFocus";

/*
 * Route-level code splitting (Phase 6B STEP 4): the candidate, employer and
 * admin areas (plus the heavy job form and pipeline) are separate chunks so
 * the public landing/jobs bundle stays small. Charts were already lazy-loaded
 * inside AnalyticsSection.
 */
const CandidateDashboard = lazy(() => import("./pages/candidate/CandidateDashboard"));
const CandidateProfilePage = lazy(() => import("./pages/candidate/CandidateProfilePage"));
const MyApplicationsPage = lazy(() => import("./pages/candidate/MyApplicationsPage"));
const ApplicationDetailPage = lazy(() => import("./pages/candidate/ApplicationDetailPage"));
const EmployerDashboard = lazy(() => import("./pages/employer/EmployerDashboard"));
const EmployerCompanyPage = lazy(() => import("./pages/employer/CompanyPage"));
const EmployerJobsPage = lazy(() => import("./pages/employer/EmployerJobsPage"));
const JobFormPage = lazy(() => import("./pages/employer/JobFormPage"));
const PipelinePage = lazy(() => import("./pages/employer/PipelinePage"));
const AdminOverviewPage = lazy(() => import("./pages/admin/AdminOverviewPage"));
const AdminModerationPage = lazy(() => import("./pages/admin/AdminModerationPage"));
const AdminCompaniesPage = lazy(() => import("./pages/admin/AdminCompaniesPage"));
const AdminUsersPage = lazy(() => import("./pages/admin/AdminUsersPage"));
const AdminAnalyticsPage = lazy(() => import("./pages/admin/AdminAnalyticsPage"));
const AdminAuditLogPage = lazy(() => import("./pages/admin/AdminAuditLogPage"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));

/** Suspense fallback for lazy routes: centered spinner with a status role. */
function RouteFallback() {
  return (
    <div className="flex min-h-40 items-center justify-center py-10" role="status" aria-label="Loading page">
      <Spinner label="Loading page" />
    </div>
  );
}

function Lazy({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<RouteFallback />}>{children}</Suspense>;
}

function RequireRole({ role, children }: { role: Role; children: React.ReactNode }) {
  return <ProtectedRoute role={role}>{children}</ProtectedRoute>;
}

export default function AppRoutes() {
  const location = useLocation();
  // Focus the page heading on route change (screen-reader announcement).
  useRouteFocus();

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/onboarding" element={<OnboardingPage />} />
      <Route path="/jobs" element={<JobsPage />} />
      <Route path="/jobs/:idOrSlug" element={<JobDetailPage />} />
      <Route path="/companies/:slug" element={<CompanyPage />} />
      <Route path="/privacy" element={<PrivacyPolicyPage />} />
      <Route path="/terms" element={<TermsOfUsePage />} />
      <Route path="/contact" element={<ContactPage />} />
      <Route
        path="/candidate"
        element={
          <RequireRole role="candidate">
            <Lazy>
              <CandidateDashboard />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/candidate/profile"
        element={
          <RequireRole role="candidate">
            <Lazy>
              <CandidateProfilePage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/candidate/applications"
        element={
          <RequireRole role="candidate">
            <Lazy>
              <MyApplicationsPage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/candidate/applications/:id"
        element={
          <RequireRole role="candidate">
            <Lazy>
              <ApplicationDetailPage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/employer"
        element={
          <RequireRole role="employer">
            <Lazy>
              <EmployerGate>
              <EmployerDashboard />
            </EmployerGate>
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/employer/company"
        element={
          <RequireRole role="employer">
            <Lazy>
              <EmployerGate>
              <EmployerCompanyPage />
            </EmployerGate>
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/employer/jobs"
        element={
          <RequireRole role="employer">
            <Lazy>
              <EmployerGate>
              <EmployerJobsPage />
            </EmployerGate>
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/employer/jobs/new"
        element={
          <RequireRole role="employer">
            <Lazy>
              <EmployerGate>
              <JobFormPage mode="create" />
            </EmployerGate>
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/employer/jobs/:id/edit"
        element={
          <RequireRole role="employer">
            <Lazy>
              <EmployerGate>
              <JobFormPage mode="edit" />
            </EmployerGate>
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/employer/jobs/:id/applicants"
        element={
          <RequireRole role="employer">
            <Lazy>
              <EmployerGate>
              <PipelinePage />
            </EmployerGate>
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/admin"
        element={
          <RequireRole role="admin">
            <Lazy>
              <AdminOverviewPage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/admin/moderation"
        element={
          <RequireRole role="admin">
            <Lazy>
              <AdminModerationPage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/admin/companies"
        element={
          <RequireRole role="admin">
            <Lazy>
              <AdminCompaniesPage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/admin/users"
        element={
          <RequireRole role="admin">
            <Lazy>
              <AdminUsersPage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/admin/analytics"
        element={
          <RequireRole role="admin">
            <Lazy>
              <AdminAnalyticsPage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route
        path="/admin/audit-log"
        element={
          <RequireRole role="admin">
            <Lazy>
              <AdminAuditLogPage />
          </Lazy>
          </RequireRole>
        }
      />
      <Route path="/login/*" element={<Navigate to="/login" state={{ from: location.pathname }} replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

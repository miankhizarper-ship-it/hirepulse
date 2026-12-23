/**
 * DEV-ONLY mock of @clerk/clerk-react, activated via vite.config.ts when
 * VITE_MOCK_CLERK === "1". Lets UI flows be verified end-to-end in the
 * browser without real Clerk credentials. The mock signs in the fixed
 * dev user VITE_MOCK_CLERK_USER (default "user_seed_candidate") and issues
 * tokens of the form "mock:<clerkId>", which the API accepts ONLY when
 * MOCK_CLERK_AUTH === "1" is set in .dev.vars (never in production).
 *
 * NEVER ship this file to a real build: the alias is only enabled by the
 * explicit env flag in the Vite dev server.
 */
import type { ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";

// Phase 6B (e2e): tests switch the signed-in dev user per page by writing
// localStorage "hp_mock_user" via addInitScript BEFORE app code loads.
// Dev-only mock; production never imports this file (vite alias is gated on
// development mode + VITE_MOCK_CLERK, and check:prod-safety scans the bundle).
const RAW_USER =
  (typeof localStorage !== "undefined" && localStorage.getItem("hp_mock_user")) ||
  import.meta.env.VITE_MOCK_CLERK_USER ||
  "user_seed_candidate";
// "anonymous" simulates a signed-out visitor (e2e visitor flows).
const CLERK_USER = RAW_USER === "anonymous" ? "anonymous" : RAW_USER;

interface MockAuth {
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string;
  sessionClaims: Record<string, unknown>;
  getToken: () => Promise<string | null>;
}

const AuthContext = createContext<MockAuth | null>(null);

export function ClerkProvider({ children }: { children: ReactNode }) {
  const value = useMemo<MockAuth>(
    () => ({
      isLoaded: true,
      // "anonymous" simulates a signed-out visitor for e2e visitor flows.
      isSignedIn: CLERK_USER !== "anonymous",
      userId: CLERK_USER === "anonymous" ? "" : CLERK_USER,
      sessionClaims: CLERK_USER === "anonymous" ? {} : { sub: CLERK_USER },
      getToken: async () => (CLERK_USER === "anonymous" ? null : `mock:${CLERK_USER}`),
    }),
    [],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): MockAuth {
  const value = useContext(AuthContext);
  if (!value) throw new Error("mock useAuth outside provider");
  return value;
}

export function useUser() {
  const { userId } = useAuth();
  return {
    isLoaded: true,
    isSignedIn: true,
    user: { id: userId, fullName: "Dev Candidate", imageUrl: "" },
  };
}

/** Static stand-ins for the Clerk <SignIn/>/<SignUp/>/<UserButton/> components. */
export function SignIn() {
  return (
    <div className="p-8 text-sm text-muted" data-testid="mock-sign-in">
      <h1 className="text-lg font-semibold text-foreground">Sign in</h1>
      <p className="mt-2">Mock auth is enabled (VITE_MOCK_CLERK=1) - you are signed in as the dev candidate.</p>
    </div>
  );
}

export function SignUp() {
  return (
    <div className="p-8 text-sm text-muted" data-testid="mock-sign-up">
      <h1 className="text-lg font-semibold text-foreground">Create your account</h1>
      <p className="mt-2">Mock auth is enabled (VITE_MOCK_CLERK=1) - you are signed in as the dev candidate.</p>
    </div>
  );
}

export function UserButton() {
  return (
    <span
      aria-label="Account"
      className="inline-flex size-8 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary"
    >
      DC
    </span>
  );
}

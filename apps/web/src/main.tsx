import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ClerkProvider } from "@clerk/clerk-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router";
import { ThemeProvider } from "./lib/theme";
import { ApiProvider } from "./lib/api-context";
import { ToastProvider } from "./components/ui";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { OfflineBanner } from "./components/OfflineBanner";
import AppRoutes from "./AppRoutes";
import SetupRequired from "./pages/SetupRequired";
import "./styles/globals.css";

const PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false },
  },
});

// Clerk needs to know where the app is hosted for authorized-party checks.
const clerkNavigationUrls = {
  signInUrl: "/login",
  signUpUrl: "/signup",
  afterSignOutUrl: "/",
};

if (!PUBLISHABLE_KEY || !/^pk_(test|live)_/.test(PUBLISHABLE_KEY) || PUBLISHABLE_KEY.includes("replace_me")) {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <SetupRequired />
    </StrictMode>,
  );
} else {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary>
      <OfflineBanner />
      <ClerkProvider publishableKey={PUBLISHABLE_KEY} {...clerkNavigationUrls}>
        <QueryClientProvider client={queryClient}>
          <ApiProvider>
            <BrowserRouter>
              <ThemeProvider>
                <ToastProvider>
                  <AppRoutes />
                </ToastProvider>
              </ThemeProvider>
            </BrowserRouter>
          </ApiProvider>
        </QueryClientProvider>
      </ClerkProvider>
      </ErrorBoundary>
    </StrictMode>,
  );
}

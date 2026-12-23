/**
 * Auth pages: Clerk's <SignIn/> / <SignUp/> on /login and /signup,
 * themed with the HirePulse tokens as far as Clerk allows.
 */
import { Link } from "react-router";
import { SignIn, SignUp } from "@clerk/clerk-react";
import { BrandMark, ThemeToggle } from "../components/layout/AppShell";
import { Container } from "../components/ui";
import { useTheme } from "../lib/theme";

const clerkAppearance = {
  variables: {
    colorPrimary: "#4F46E5",
    colorBackground: "#FFFFFF",
    colorText: "#0F172A",
    colorInputBackground: "#FFFFFF",
    colorInputText: "#0F172A",
    borderRadius: "8px",
    fontFamily: "'Inter', ui-sans-serif, system-ui, sans-serif",
    fontSize: "14px",
  },
  elements: {
    card: "shadow-[var(--shadow-pop)] rounded-[var(--radius-card)] border border-border",
    socialButtonsBlockButton: "border-border",
    formFieldInput: "border-border rounded-[var(--radius-input)]",
    footerActionLink: "text-[#4F46E5] hover:text-[#4338CA]",
  },
};

const clerkAppearanceDark = {
  ...clerkAppearance,
  variables: {
    ...clerkAppearance.variables,
    colorBackground: "#12151C",
    colorText: "#E6E8EE",
    colorInputBackground: "#12151C",
    colorInputText: "#E6E8EE",
  },
};

export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="border-b border-border">
        <Container className="flex h-16 items-center justify-between">
          <Link to="/">
            <BrandMark />
          </Link>
          <ThemeToggle />
        </Container>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <Container className="max-w-md">{children}</Container>
      </main>
    </div>
  );
}

export function LoginPage() {
  const { theme } = useTheme();
  return (
    <AuthLayout>
      <SignIn signUpUrl="/signup" forceRedirectUrl="/" appearance={theme === "dark" ? clerkAppearanceDark : clerkAppearance} />
    </AuthLayout>
  );
}

export function SignupPage() {
  const { theme } = useTheme();
  return (
    <AuthLayout>
      <SignUp signInUrl="/login" forceRedirectUrl="/" appearance={theme === "dark" ? clerkAppearanceDark : clerkAppearance} />
    </AuthLayout>
  );
}

/**
 * Onboarding: choose Candidate or Employer. Calls POST /api/me/onboard.
 * Shown whenever the user's role is null. Admin is never selectable here.
 */
import { useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { useAuth } from "@clerk/clerk-react";
import { Building2, Search } from "lucide-react";
import type { Role } from "@hirepulse/shared";
import { roleHome, useMe, useOnboard } from "../hooks/useMe";
import { Button, Card, Container, ErrorState, Spinner, useToast } from "../components/ui";
import { BrandMark, ThemeToggle } from "../components/layout/AppShell";
import { ApiError } from "@hirepulse/shared";

const choices = [
  {
    role: "candidate" as const,
    icon: <Search className="size-6" />,
    title: "I'm looking for a job",
    text: "Discover roles, apply in a few clicks, and track your status at every stage.",
  },
  {
    role: "employer" as const,
    icon: <Building2 className="size-6" />,
    title: "I'm hiring",
    text: "Post jobs, review applicants, and move candidates through your pipeline.",
  },
];

export default function OnboardingPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const me = useMe();
  const onboard = useOnboard();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [submittingRole, setSubmittingRole] = useState<Role | null>(null);

  // Already onboarded? Go straight to the right workspace.
  const role = me.data?.user.role;
  useEffect(() => {
    if (role) navigate(roleHome(role), { replace: true });
  }, [role, navigate]);

  if (!isLoaded || (isSignedIn && me.isLoading)) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner className="size-8" />
      </div>
    );
  }

  if (!isSignedIn) return <Navigate to="/login" replace />;

  function choose(input: "candidate" | "employer") {
    setSubmittingRole(input);
    onboard.mutate(
      { role: input },
      {
        onSuccess: (data) => {
          toast({ title: "Welcome to HirePulse!", description: "Your workspace is ready.", tone: "success" });
          navigate(roleHome(data.user.role), { replace: true });
        },
        onError: (err) => {
          setSubmittingRole(null);
          toast({
            title: "Onboarding failed",
            description: err instanceof ApiError ? err.message : "Please try again.",
            tone: "error",
          });
        },
      },
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b border-border">
        <Container className="flex h-16 items-center justify-between">
          <BrandMark />
          <ThemeToggle />
        </Container>
      </header>
      <main className="mx-auto flex max-w-2xl flex-col items-center px-4 py-14">
        <h1 className="text-2xl font-bold text-foreground">How will you use HirePulse?</h1>
        <p className="mt-2 text-center text-sm text-muted">
          This choice is permanent - it can only be changed by an admin later.
        </p>

        <div className="mt-8 grid w-full gap-4 sm:grid-cols-2">
          {choices.map((c) => (
            <Card key={c.role} className="flex flex-col p-5">
              <div className="mb-3 inline-flex size-10 items-center justify-center rounded-[var(--radius-input)] bg-primary/10 text-primary">
                {c.icon}
              </div>
              <h2 className="font-semibold text-foreground">{c.title}</h2>
              <p className="mt-1 flex-1 text-sm text-muted">{c.text}</p>
              <Button
                className="mt-4"
                loading={onboard.isPending && submittingRole === c.role}
                disabled={onboard.isPending && submittingRole !== c.role}
                onClick={() => choose(c.role)}
              >
                Continue as {c.role}
              </Button>
            </Card>
          ))}
        </div>

        {onboard.isError && (
          <div className="mt-6 w-full">
            <ErrorState
              message={(onboard.error as Error).message}
              onRetry={() => onboard.reset()}
            />
          </div>
        )}
      </main>
    </div>
  );
}

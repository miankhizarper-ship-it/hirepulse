/**
 * Shown instead of the whole app when VITE_CLERK_PUBLISHABLE_KEY is missing.
 * Prevents a blank crash and tells the developer exactly what to set.
 */
import { KeyRound } from "lucide-react";
import { Container } from "../components/ui";
import { BrandMark } from "../components/layout/AppShell";

export default function SetupRequired() {
  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b border-border">
        <Container className="flex h-16 items-center">
          <BrandMark />
        </Container>
      </header>
      <main className="mx-auto max-w-xl px-4 py-16">
        <div className="rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 p-6">
          <div className="flex items-center gap-2 text-warning">
            <KeyRound className="size-5" aria-hidden />
            <h1 className="font-semibold">Clerk key required</h1>
          </div>
          <p className="mt-3 text-sm text-foreground">
            The app cannot start without a Clerk publishable key (it is public by design).
          </p>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>Create a free application at dashboard.clerk.com</li>
            <li>Copy the <code className="rounded bg-surface px-1">pk_test_…</code> key</li>
            <li>
              Put it in <code className="rounded bg-surface px-1">apps/web/.env.local</code> as{" "}
              <code className="rounded bg-surface px-1">VITE_CLERK_PUBLISHABLE_KEY=pk_test_…</code>
            </li>
            <li>Restart the dev server</li>
          </ol>
        </div>
      </main>
    </div>
  );
}

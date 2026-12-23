/**
 * Global ErrorBoundary (Phase 6B STEP 6): catches render errors anywhere
 * below it and shows a friendly recovery screen instead of a blank page.
 * Used around the whole app (AppRoutes) — React Router v8 declarative
 * <Routes> has no per-route errorElement, so page-level faults bubble here.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Console only: no telemetry pipeline exists; do not log user data.
    console.error("[ErrorBoundary]", error.message, info.componentStack ?? "");
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
        <h1 className="text-xl font-bold text-foreground">Something went wrong</h1>
        <p className="max-w-md text-sm text-muted">
          An unexpected error occurred on this page. Reloading usually fixes it —
          your saved data is not affected.
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded-[var(--radius-input)] bg-primary px-4 py-2 text-sm font-medium text-on-primary hover:bg-primary-hover"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
          <Link
            to="/"
            className="rounded-[var(--radius-input)] border border-input-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-background"
          >
            Go to home
          </Link>
        </div>
      </div>
    );
  }
}

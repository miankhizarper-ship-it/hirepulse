/**
 * Base UI components for HirePulse (Indigo + Mint design system).
 * Each component is small, typed and theme-token based.
 */
import {
  forwardRef,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "accent";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover",
  secondary: "bg-surface text-foreground border border-input-border hover:bg-background",
  ghost: "bg-transparent text-foreground hover:bg-surface",
  danger: "bg-danger text-on-danger hover:opacity-90",
  accent: "bg-accent text-on-accent hover:opacity-90",
};

const buttonSizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-sm gap-1.5",
  md: "h-10 px-4 text-sm gap-2",
  lg: "h-11 px-6 text-base gap-2",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, disabled, className = "", children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center rounded-[var(--radius-input)] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${buttonVariantClasses[variant]} ${buttonSizeClasses[size]} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

// ---------------------------------------------------------------------------
// Input / Textarea / Select
// ---------------------------------------------------------------------------

/*
 * Field boundaries use --input-border (3:1 vs surface, WCAG 1.4.11). Focus
 * adds the primary ring. Decorative card borders stay on --border (see
 * docs/ACCESSIBILITY.md).
 */
const fieldClasses =
  "w-full rounded-[var(--radius-input)] border border-input-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-muted transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className = "", ...props }, ref) {
    return <input ref={ref} className={`${fieldClasses} h-10 ${className}`} {...props} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className = "", rows = 4, ...props }, ref) {
    return <textarea ref={ref} rows={rows} className={`${fieldClasses} ${className}`} {...props} />;
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className = "", children, ...props }, ref) {
    return (
      <select ref={ref} className={`${fieldClasses} h-10 ${className}`} {...props}>
        {children}
      </select>
    );
  },
);

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

export function Card({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`rounded-[var(--radius-card)] border border-border bg-surface shadow-[var(--shadow-card)] ${className}`}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------

export type BadgeTone =
  | "neutral"
  | "primary"
  | "accent"
  | "warning"
  | "danger"
  | "stage-submitted"
  | "stage-shortlisted"
  | "stage-interview"
  | "stage-hired"
  | "stage-rejected"
  | "mode-remote"
  | "mode-hybrid"
  | "mode-onsite";

/*
 * Badges carry meaning through their TEXT (4.5:1, verified by the contrast
 * script) plus a solid border of the same hue (3:1 vs surface in both
 * themes). The fill stays a subtle 10% tint; borders are full opacity so the
 * chip boundary itself meets WCAG 1.4.11.
 */
const badgeToneClasses: Record<BadgeTone, string> = {
  neutral: "bg-muted/10 text-foreground border-muted",
  primary: "bg-primary/10 text-primary border-primary",
  accent: "bg-accent/10 text-accent border-accent",
  warning: "bg-warning/10 text-warning border-warning",
  danger: "bg-danger/10 text-danger border-danger",
  "stage-submitted": "bg-stage-submitted/10 text-stage-submitted border-stage-submitted",
  "stage-shortlisted": "bg-stage-shortlisted/10 text-stage-shortlisted border-stage-shortlisted",
  "stage-interview": "bg-stage-interview/10 text-stage-interview border-stage-interview",
  "stage-hired": "bg-stage-hired/10 text-stage-hired border-stage-hired",
  "stage-rejected": "bg-stage-rejected/10 text-stage-rejected border-stage-rejected",
  "mode-remote": "bg-mode-remote/10 text-mode-remote border-mode-remote",
  "mode-hybrid": "bg-mode-hybrid/10 text-mode-hybrid border-mode-hybrid",
  "mode-onsite": "bg-mode-onsite/10 text-mode-onsite border-mode-onsite",
};

export function Badge({
  tone = "neutral",
  className = "",
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${badgeToneClasses[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Spinner / Skeleton
// ---------------------------------------------------------------------------

export function Spinner({ className = "size-5", label = "Loading" }: { className?: string; label?: string }) {
  return <Loader2 role="status" aria-label={label} className={`animate-spin text-muted ${className}`} />;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-[var(--radius-input)] bg-muted/20 ${className}`} />;
}

// ---------------------------------------------------------------------------
// EmptyState / ErrorState
// ---------------------------------------------------------------------------

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-dashed border-border bg-surface px-6 py-12 text-center">
      {icon && <div className="mb-3 text-muted">{icon}</div>}
      <p className="font-semibold text-foreground">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message = "Something went wrong.",
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-danger/30 bg-danger/5 px-6 py-10 text-center"
    >
      <AlertCircle className="mb-2 size-6 text-danger" aria-hidden />
      <p className="font-medium text-foreground">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

interface ToastItem {
  id: number;
  title: string;
  description?: string;
  tone: "info" | "success" | "error";
}

const ToastContext = createContext<{ toast: (t: Omit<ToastItem, "id">) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const toast = useCallback((t: Omit<ToastItem, "id">) => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { ...t, id }]);
  }, []);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        // role="region" + accessible name gives the container a stable,
        // unique identity for assistive tech and for tests (other elements
        // also use aria-live="polite", e.g. inline status counters).
        role="region"
        aria-label="Notifications"
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2"
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={() => dismiss(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 4500);
    return () => clearTimeout(timer);
  }, []);

  const Icon = item.tone === "success" ? CheckCircle2 : item.tone === "error" ? AlertCircle : Info;
  const toneClass =
    item.tone === "success" ? "text-accent" : item.tone === "error" ? "text-danger" : "text-primary";

  return (
    <div className="pointer-events-auto flex items-start gap-3 rounded-[var(--radius-card)] border border-border bg-surface p-3 shadow-[var(--shadow-pop)]">
      <Icon className={`mt-0.5 size-4 shrink-0 ${toneClass}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{item.title}</p>
        {item.description && <p className="mt-0.5 text-xs text-muted">{item.description}</p>}
      </div>
      <button onClick={onDismiss} aria-label="Dismiss notification" className="text-muted hover:text-foreground">
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}

// ---------------------------------------------------------------------------
// Container
// ---------------------------------------------------------------------------

export function Container({ className = "", children }: { className?: string; children: ReactNode }) {
  return <div className={`mx-auto w-full max-w-6xl px-4 sm:px-6 ${className}`}>{children}</div>;
}

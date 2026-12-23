/**
 * Layout shell: role-aware Navbar + Sidebar + theme toggle + Clerk UserButton.
 */
import { useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { Search } from "lucide-react";
import { UserButton, useAuth } from "@clerk/clerk-react";
import {
  Briefcase,
  Building2,
  ClipboardList,
  LayoutDashboard,
  Menu,
  Moon,
  ShieldCheck,
  TrendingUp,
  Sun,
  User,
  Users,
  X,
} from "lucide-react";
import type { Role } from "@hirepulse/shared";
import { Container } from "../ui";
import { useTheme } from "../../lib/theme";

export const BrandMark = () => (
  <span className="inline-flex items-center gap-2 font-bold tracking-tight text-foreground">
    <span className="inline-flex size-7 items-center justify-center rounded-[var(--radius-input)] bg-primary text-sm text-on-primary">
      HP
    </span>
    HirePulse
  </span>
);

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      className={`inline-flex size-9 items-center justify-center rounded-[var(--radius-input)] text-muted transition-colors hover:bg-surface hover:text-foreground ${className}`}
    >
      {theme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
    </button>
  );
}

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
}

export function navItemsFor(role: Role): NavItem[] {
  switch (role) {
    case "candidate":
      return [
        { to: "/candidate", label: "Dashboard", icon: <LayoutDashboard className="size-4" /> },
        { to: "/candidate/profile", label: "Profile", icon: <User className="size-4" /> },
        { to: "/candidate/applications", label: "My applications", icon: <ClipboardList className="size-4" /> },
      ];
    case "employer":
      return [
        { to: "/employer", label: "Dashboard", icon: <LayoutDashboard className="size-4" /> },
        { to: "/employer/jobs", label: "Jobs", icon: <Briefcase className="size-4" /> },
        { to: "/employer/company", label: "Company", icon: <Building2 className="size-4" /> },
        { to: "/jobs", label: "Public jobs", icon: <Search className="size-4" /> },
      ];
    case "admin":
      return [
        { to: "/admin", label: "Overview", icon: <LayoutDashboard className="size-4" /> },
        { to: "/admin/moderation", label: "Moderation", icon: <ShieldCheck className="size-4" /> },
        { to: "/admin/companies", label: "Companies", icon: <Building2 className="size-4" /> },
        { to: "/admin/users", label: "Users", icon: <Users className="size-4" /> },
        { to: "/admin/analytics", label: "Analytics", icon: <TrendingUp className="size-4" /> },
        { to: "/admin/audit-log", label: "Audit log", icon: <ClipboardList className="size-4" /> },
      ];
    default:
      return [];
  }
}

function SidebarNav({ role, onNavigate }: { role: Role; onNavigate?: () => void }) {
  return (
    <nav aria-label="Primary" className="flex flex-col gap-1">
      {navItemsFor(role).map((item) =>
        item.disabled ? (
          <span
            key={item.to}
            aria-disabled="true"
            className="flex cursor-not-allowed items-center gap-2 rounded-[var(--radius-input)] px-3 py-2 text-sm text-muted"
            title="Coming in a later phase"
          >
            {item.icon}
            {item.label}
          </span>
        ) : (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center gap-2 rounded-[var(--radius-input)] px-3 py-2 text-sm font-medium transition-colors ${
                isActive ? "bg-primary/10 text-primary" : "text-muted hover:bg-surface hover:text-foreground"
              }`
            }
          >
            {item.icon}
            {item.label}
          </NavLink>
        ),
      )}
    </nav>
  );
}

function ClerkUserButton() {
  const { isSignedIn } = useAuth();
  if (!isSignedIn) return null;
  return <UserButton afterSignOutUrl="/" />;
}

/**
 * Full app shell for authenticated, onboarded users.
 * Mobile: hamburger navbar + slide-over sidebar. Desktop: fixed sidebar.
 */
export function AppShell({ role, children }: { role: Role; children: ReactNode }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();

  return (
    <div className="min-h-dvh bg-background">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-border px-4">
          <Link to="/">
            <BrandMark />
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          <SidebarNav role={role} />
        </div>
        <div className="border-t border-border p-3">
          <ClerkUserButton />
        </div>
      </aside>

      {/* Mobile slide-over */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div
            className="absolute inset-0 bg-foreground/40"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden
          />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-border bg-surface">
            <div className="flex h-16 items-center justify-between border-b border-border px-4">
              <BrandMark />
              <button
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation"
                className="text-muted hover:text-foreground"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              <SidebarNav role={role} onNavigate={() => setMobileNavOpen(false)} />
            </div>
            <div className="border-t border-border p-3">
              <ClerkUserButton />
            </div>
          </div>
        </div>
      )}

      <div className="lg:pl-60">
        {/* Top bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-border bg-background/90 backdrop-blur">
          <div className="flex items-center gap-2 px-4 sm:px-6">
            <button
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="inline-flex size-9 items-center justify-center rounded-[var(--radius-input)] text-muted hover:bg-surface hover:text-foreground lg:hidden"
            >
              <Menu className="size-5" aria-hidden />
            </button>
            <Link to="/jobs" className="text-sm font-medium text-muted transition-colors hover:text-foreground">
              Jobs
            </Link>
            <span aria-hidden className="text-muted">·</span>
            <span className="text-sm font-medium text-muted capitalize">{role} workspace</span>
          </div>
          <div className="flex items-center gap-1 px-4 sm:px-6">
            <ThemeToggle />
            <div className="lg:hidden">
              <ClerkUserButton />
            </div>
          </div>
        </header>

        {/* Skip-to-content: first tab stop, hidden until focused. */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-[var(--radius-input)] focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:text-on-primary"
        >
          Skip to content
        </a>
        <main id="main-content" tabIndex={-1} className="p-4 sm:p-6 focus:outline-none" key={location.pathname}>
          <Container className="max-w-4xl">{children}</Container>
        </main>
      </div>
    </div>
  );
}

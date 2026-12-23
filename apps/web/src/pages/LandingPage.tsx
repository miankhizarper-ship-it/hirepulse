/**
 * Landing page: hero with a working search box (navigates to /jobs?q=...),
 * quick filter links, a Featured jobs section (up to 6 from the API), and
 * the "how it works" steps.
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useAuth } from "@clerk/clerk-react";
import { ArrowRight, Building2, ClipboardList, Search, Sparkles } from "lucide-react";
import { JOB_TYPES, WORK_MODES, type JobType, type WorkMode } from "@hirepulse/shared";
import { useFeaturedJobs } from "../hooks/useJobs";
import { usePageTitle } from "../hooks/usePageTitle";
import { JobCard } from "../components/jobs/JobCard";
import { Badge, Button, Container, Skeleton } from "../components/ui";
import { SiteFooter } from "../components/layout/SiteFooter";
import { BrandMark, ThemeToggle } from "../components/layout/AppShell";

const steps = [
  {
    icon: <Search className="size-5" />,
    title: "1. Find the right role",
    text: "Filter by job type, work mode and tech stack. Clean listings, compensation visible.",
  },
  {
    icon: <ClipboardList className="size-5" />,
    title: "2. Apply in a few clicks",
    text: "Your profile and resume are reused across applications. Track every status.",
  },
  {
    icon: <Building2 className="size-5" />,
    title: "3. Follow the pipeline",
    text: "Employers move applicants from submitted to hired - you always see where you stand.",
  },
];

const jobTypeLabels: Record<JobType, string> = {
  full_time: "Full-time",
  internship: "Internship",
  contract: "Contract",
};

const workModeLabels: Record<WorkMode, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

function FeaturedJobs() {
  const featured = useFeaturedJobs(6);

  return (
    <section className="border-t border-border py-14">
      <Container>
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold text-foreground">Featured jobs</h2>
          <Link to="/jobs" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            Browse all <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>

        {featured.isLoading ? (
          <div className="mt-6 grid gap-4 md:grid-cols-2" aria-label="Loading featured jobs">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-[200px] w-full md:h-36" />
            ))}
          </div>
        ) : featured.isError ? (
          <p className="mt-6 rounded-[var(--radius-card)] border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-muted">
            Featured jobs are unavailable right now. Try the{" "}
            <Link to="/jobs" className="text-primary hover:underline">
              jobs page
            </Link>
            .
          </p>
        ) : !featured.data || featured.data.items.length === 0 ? (
          <div className="mt-6 rounded-[var(--radius-card)] border border-dashed border-border bg-surface px-6 py-8 text-center text-sm text-muted">
            No featured jobs yet - <Link to="/jobs" className="text-primary hover:underline">browse everything</Link>.
          </div>
        ) : (
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            {featured.data.items.slice(0, 6).map((job) => (
              <JobCard key={job.id} job={job} />
            ))}
          </div>
        )}
      </Container>
    </section>
  );
}

export default function LandingPage() {
  usePageTitle(null);
  const { isSignedIn } = useAuth();
  const navigate = useNavigate();
  const [keyword, setKeyword] = useState("");

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    navigate(keyword.trim() ? `/jobs?q=${encodeURIComponent(keyword.trim())}` : "/jobs");
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="border-b border-border">
        <Container className="flex h-16 items-center justify-between">
          <BrandMark />
          <div className="flex items-center gap-4">
            <Link to="/jobs" className="text-sm font-medium text-muted hover:text-foreground">
              Jobs
            </Link>
            <ThemeToggle />
            {isSignedIn ? (
              <Button size="sm" onClick={() => (window.location.href = "/onboarding")}>
                Go to your workspace
              </Button>
            ) : (
              <>
                <Link to="/login" className="text-sm font-medium text-muted hover:text-foreground">
                  Sign in
                </Link>
                <Link to="/signup">
                  <Button size="sm">Get started</Button>
                </Link>
              </>
            )}
          </div>
        </Container>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="border-b border-border py-16 sm:py-24">
          <Container className="max-w-3xl text-center">
            <Badge tone="primary" className="mb-4">
              <Sparkles className="mr-1 size-3" aria-hidden /> Phase 2 preview
            </Badge>
            <h1 className="text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl">
              The job board where{" "}
              <span className="text-primary">every application</span> has a status.
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-base text-muted sm:text-lg">
              HirePulse connects niche teams with candidates who care. No noise, no hidden
              compensation, no black-box hiring.
            </p>
            <form
              onSubmit={submitSearch}
              role="search"
              className="mx-auto mt-8 flex max-w-xl items-center gap-2 rounded-[var(--radius-card)] border border-border bg-surface p-2 shadow-[var(--shadow-card)]"
            >
              <Search className="ml-2 size-4 shrink-0 text-muted" aria-hidden />
              <input
                type="search"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Search roles, skills or companies"
                aria-label="Search jobs"
                className="h-9 min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted focus:outline-none"
              />
              <Button size="sm" type="submit">
                Search
              </Button>
            </form>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {WORK_MODES.map((m) => (
                <Link key={m} to={`/jobs?workMode=${m}`}>
                  <Badge tone={`mode-${m}` as "mode-remote" | "mode-hybrid" | "mode-onsite"} className="cursor-pointer hover:opacity-80">
                    {workModeLabels[m]}
                  </Badge>
                </Link>
              ))}
              {JOB_TYPES.map((t) => (
                <Link key={t} to={`/jobs?jobType=${t}`}>
                  <Badge tone="neutral" className="cursor-pointer hover:opacity-80">
                    {jobTypeLabels[t]}
                  </Badge>
                </Link>
              ))}
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link to={isSignedIn ? "/onboarding" : "/signup"}>
                <Button size="lg">
                  Get started <ArrowRight className="size-4" aria-hidden />
                </Button>
              </Link>
              <Link to={isSignedIn ? "/onboarding" : "/login"}>
                <Button size="lg" variant="secondary">
                  I&apos;m hiring
                </Button>
              </Link>
            </div>
          </Container>
        </section>

        <FeaturedJobs />

        {/* How it works */}
        <section className="border-t border-border py-16">
          <Container>
            <h2 className="text-center text-2xl font-bold text-foreground">How it works</h2>
            <div className="mt-8 grid gap-4 sm:grid-cols-3">
              {steps.map((step) => (
                <div
                  key={step.title}
                  className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-card)]"
                >
                  <div className="mb-3 inline-flex size-9 items-center justify-center rounded-[var(--radius-input)] bg-primary/10 text-primary">
                    {step.icon}
                  </div>
                  <h3 className="font-semibold text-foreground">{step.title}</h3>
                  <p className="mt-1 text-sm text-muted">{step.text}</p>
                </div>
              ))}
            </div>
          </Container>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

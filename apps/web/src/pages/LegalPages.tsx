/**
 * Legal + contact static pages (Phase 6B STEP 6).
 *
 * DRAFT TEMPLATES: the text below is intentionally plain-language placeholder
 * copy describing what HirePulse actually does with data as implemented in
 * Phase 6A (PII scrub on user deletion, private Cloudinary resume assets,
 * short-lived signed links, audit log). It MUST be reviewed by a legal
 * professional before launch — the platform stores resumes and personal data.
 */
import { Link } from "react-router";
import { usePageTitle } from "../hooks/usePageTitle";
import { Container, Card } from "../components/ui";
import { SiteFooter } from "../components/layout/SiteFooter";

const DRAFT_BANNER = (
  <div
    role="note"
    className="mb-6 rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground"
  >
    <strong>Draft template.</strong> This page is placeholder copy written for the
    HirePulse codebase. It must be reviewed and completed by a legal professional
    before launch — HirePulse stores resumes and personal data.
  </div>
);

function LegalShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="border-b border-border">
        <Container className="flex h-14 items-center">
          <Link to="/" className="font-bold tracking-tight text-foreground">
            <span className="mr-2 inline-flex size-7 items-center justify-center rounded-[var(--radius-input)] bg-primary text-sm text-on-primary">HP</span>
            HirePulse
          </Link>
        </Container>
      </header>
      <main className="flex-1 py-10">
        <Container className="max-w-2xl">{children}</Container>
      </main>
      <SiteFooter />
    </div>
  );
}

export function PrivacyPolicyPage() {
  usePageTitle("Privacy Policy", "What data HirePulse collects, who can see it, and how it is deleted.");
  return (
    <LegalShell>
      {DRAFT_BANNER}
      <h1 className="text-2xl font-bold text-foreground">Privacy Policy (draft)</h1>
      <p className="mt-3 text-sm text-muted">Last updated: draft - not yet effective.</p>
      <div className="mt-6 space-y-6 text-sm leading-relaxed text-foreground">
        <section>
          <h2 className="text-lg font-semibold text-foreground">What we collect</h2>
          <p className="mt-2">
            Your account comes from your sign-in provider (name and email). As a
            candidate you can add a headline, skills, experience summary, portfolio
            link, avatar and a resume file. As an employer you add company details and
            job posts. Applications store your profile, cover note and resume.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-foreground">Who can see it</h2>
          <p className="mt-2">
            Employers can see your profile, your email address and your resume only for
            jobs you applied to. They cannot browse candidates. Your resume is stored as
            a private file and is only reachable through short-lived links that expire
            in about five minutes. Platform administrators can moderate jobs and
            companies; moderation actions are recorded in an audit log.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-foreground">Retention and deletion</h2>
          <p className="mt-2">
            When your account is deleted, your profile is anonymized: name, email,
            resume and personal fields are removed, while the application history that
            employers already saw keeps a minimal, de-identified record. Resume files
            are removed from storage. Job posts are de-identified when their company is
            deleted.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-foreground">Contact</h2>
          <p className="mt-2">
            Privacy requests: <span className="text-primary">privacy@hirepulse.example</span>{" "}
            (placeholder - set a real mailbox before launch).
          </p>
        </section>
      </div>
    </LegalShell>
  );
}

export function TermsOfUsePage() {
  usePageTitle("Terms of Use", "The ground rules for using HirePulse.");
  return (
    <LegalShell>
      {DRAFT_BANNER}
      <h1 className="text-2xl font-bold text-foreground">Terms of Use (draft)</h1>
      <p className="mt-3 text-sm text-muted">Last updated: draft - not yet effective.</p>
      <div className="mt-6 space-y-6 text-sm leading-relaxed text-foreground">
        <section>
          <h2 className="text-lg font-semibold text-foreground">Using HirePulse</h2>
          <p className="mt-2">
            HirePulse is a job board and applicant tracker. You agree to post accurate
            job ads and accurate profiles, and not to use the platform for spam,
            discrimination or unlawful content.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-foreground">Content and moderation</h2>
          <p className="mt-2">
            Employers are responsible for their job posts. HirePulse moderates posts:
            new posts from unverified companies are reviewed before publication, and
            administrators can flag, hide or remove content. Accounts and companies can
            be suspended for violations, which disables writing while keeping existing
            records viewable.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-foreground">Availability and liability</h2>
          <p className="mt-2">
            The service is provided as is, without warranty. Placeholder section: a
            lawyer should complete the liability, governing-law and dispute sections
            before launch.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-foreground">Contact</h2>
          <p className="mt-2">
            Legal questions: <span className="text-primary">legal@hirepulse.example</span>{" "}
            (placeholder - set a real mailbox before launch).
          </p>
        </section>
      </div>
    </LegalShell>
  );
}

export function ContactPage() {
  usePageTitle("Contact", "How to reach the HirePulse team.");
  return (
    <LegalShell>
      <h1 className="text-2xl font-bold text-foreground">Contact</h1>
      <Card className="mt-6 p-5">
        <p className="text-sm text-foreground">
          Questions, bug reports or account issues? Write to{" "}
          <span className="font-medium text-primary">support@hirepulse.example</span>{" "}
          (placeholder - set a real mailbox before launch) and include:
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-foreground">
          <li>the email address on your account,</li>
          <li>the page you were on,</li>
          <li>what you expected and what happened instead.</li>
        </ul>
        <p className="mt-4 text-sm text-muted">
          Support is answered on weekdays. Moderation complaints are reviewed by a
          second administrator and logged.
        </p>
      </Card>
    </LegalShell>
  );
}

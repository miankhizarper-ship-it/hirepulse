/**
 * Site footer (Phase 6B STEP 6): shared across public pages. Links to the
 * DRAFT legal pages (Privacy Policy, Terms of Use, Contact) that must be
 * reviewed by a legal professional before launch (the platform stores
 * resumes and personal data).
 */
import { Link } from "react-router";

export function SiteFooter() {
  return (
    <footer className="border-t border-border py-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
        <span>© {new Date().getFullYear()} HirePulse</span>
        <nav aria-label="Footer" className="flex items-center gap-4">
          <Link to="/privacy" className="hover:text-foreground">
            Privacy Policy
          </Link>
          <Link to="/terms" className="hover:text-foreground">
            Terms of Use
          </Link>
          <Link to="/contact" className="hover:text-foreground">
            Contact
          </Link>
        </nav>
      </div>
    </footer>
  );
}

/**
 * Sets document.title per route ("Page · HirePulse") and, optionally, the
 * per-page meta description (Phase 6B STEP 6). Client-rendered SPA: crawlers
 * that only read static HTML will not see these; see the README note.
 */
import { useEffect } from "react";

const DEFAULT_DESCRIPTION = "HirePulse: clean job listings, fast apply, a clear hiring pipeline.";

export function usePageTitle(title: string | null, description?: string): void {
  useEffect(() => {
    document.title = title ? `${title} · HirePulse` : "HirePulse";
    let tag = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!tag) {
      tag = document.createElement("meta");
      tag.name = "description";
      document.head.appendChild(tag);
    }
    tag.content = description ?? DEFAULT_DESCRIPTION;
  }, [title, description]);
}

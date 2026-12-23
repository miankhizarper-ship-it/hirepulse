/**
 * XSS rendering test (Phase 6A STEP 2).
 * Stored user text (job descriptions, titles, company names) must be rendered
 * as TEXT ONLY: React escapes it, so the static markup contains HTML entities
 * and never a live <script>/<img onerror> tag. Rendered with
 * react-dom/server's renderToStaticMarkup - no DOM needed.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { JobCard } from "./JobCard";
import type { PublicJob } from "@hirepulse/shared";

const PAYLOAD = '<script>alert("xss")</script><img src=x onerror=alert(1)>';

function jobFixture(over: Partial<PublicJob>): PublicJob {
  return {
    id: "6b1f7b47f17768d3f46a5a22",
    title: "Fixture Job",
    slug: "fixture-job",
    category: "Frontend",
    techStack: [],
    jobType: "full_time",
    workMode: "remote",
    location: "Remote",
    salary: null,
    description: "A plain fixture description.",
    requirements: "",
    status: "open",
    isFeatured: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    company: { name: "Fixture Co", slug: "fixture-co", logoUrl: "", isVerified: true },
    ...over,
  } as PublicJob;
}

function render(job: PublicJob): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <JobCard job={job} />
    </MemoryRouter>,
  );
}

describe("stored XSS payloads are rendered as text only", () => {
  it("script-tag payload in job title is escaped (no executable tag in markup)", () => {
    const html = render(jobFixture({ title: `${PAYLOAD} Role` }));
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("onerror=alert(1)>");
    // escaped form is present instead
    expect(html).toContain("&lt;script&gt;");
  });

  it("payload in the company name is escaped too", () => {
    const html = render(jobFixture({ company: { name: `${PAYLOAD} Co`, slug: "x", logoUrl: "", isVerified: false } }));
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img");
  });

  it("benign special characters (< > &) are still escaped, not interpreted", () => {
    const html = render(jobFixture({ title: "1 < 2 > 0 & done" }));
    expect(html).not.toMatch(/<2/);
    expect(html).toContain("&lt;");
    expect(html).toContain("&amp;");
  });
});

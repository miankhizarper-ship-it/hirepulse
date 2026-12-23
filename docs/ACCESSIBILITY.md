# HirePulse Accessibility

Phase 6B STEP 2 results. Tooling: axe-core via `@axe-core/playwright`
(`apps/web/e2e/6-accessibility.spec.ts`) and the token contrast checker
(`apps/web/scripts/contrast.mjs`, run via `npm run test:contrast -w apps/web`).

## What was tested

- **Automated axe scans** (WCAG 2.x A/AA rule set) over every main page in
  BOTH light and dark themes, on desktop (1280×800) AND mobile (Pixel 7)
  viewports: landing, jobs list, job detail (open + closed), login/signup
  shells, onboarding gate, candidate dashboard/profile/applications/detail,
  apply drawer open, employer dashboard/company/jobs/job form/pipeline with 260
  applicants/applicant panel, admin overview/moderation/companies/users/
  analytics/audit log, 404, privacy/terms/contact.
  **Result: 20/20 scans pass with ZERO serious or critical violations.**
- **Contrast** (`npm run test:contrast -w apps/web`): all real text/UI token
  pairs in both themes, including badge text on its 10% tint, button labels on
  their fills, input borders and focus rings. **All pairs meet WCAG AA**
  (4.5:1 text, 3:1 UI components).

## Violations found and fixed (before → after)

| Issue | Where | Fix |
| --- | --- | --- |
| Badge text below 4.5:1 (amber/emerald/sky/slate 500s on their tints) | light-theme stage/mode/warning/accent badges | tokens darkened to 600/700/800 shades (e.g. `--stage-interview` #f59e0b → #92400e); verified on-tint by the contrast script |
| `text-white` on light-theme fills in dark mode (danger 2.69:1, accent 1.92:1, primary 4.47:1) | Button variants, logo mark | new `--on-primary/--on-danger/--on-accent` tokens; dark-theme filled buttons use near-black labels (≥5.4:1) |
| Dark-theme primary text 4.36:1 | links, tab text | dark `--primary` #6366f1 → #767cf3 (5.5:1) |
| Input boundaries 1.2-1.3:1 | all form fields | new `--input-border` token (#7c8699 light / #6b7280 dark, ≥3:1 on both surfaces) |
| Badge borders below 3:1 | all badges | badges now use a solid same-hue border (their text also passes 4.5:1) |
| `aria-label` not containing visible text (logo links) | AppShell/auth/404/jobs headers | aria-label removed (link text "HP HirePulse" is descriptive) |
| `label-content-name-mismatch` | FileUpload dropzones, pipeline "Move to…" menus | dropzone div takes its name from content; hidden file input got `aria-label`; move-menu labels rewritten to `Move to… <name> …` |
| Inputs with no accessible label | FileUpload hidden inputs | `aria-label` added |
| Progress bars without names | profile completeness, upload progress | `aria-label` added |
| `role="tablist"` without tab children | moderation filter chips, mobile stage filter | replaced with plain buttons + `aria-pressed` (they were never tabs) |
| Invalid `dl` structure | analytics conversion rates | converted to plain rows with screen-reader value context |
| Kanban columns with unsupported `aria-label` | pipeline droppable areas | `role="group"` added |
| `aria-label` on generic span | pipeline exact-count chip | moved to `title` attribute |
| Missing `<h1>` on auth pages | login/signup shells (dev mock) | mock SignIn/SignUp render a real `<h1>` (real Clerk renders its own heading in production) |

## Keyboard and focus

- Skip-to-content link (first tab stop in the app shell).
- Route change moves focus to the page's `<h1>` (`useRouteFocus`), announced by
  screen readers; outline suppressed for this programmatic focus only.
- All dialogs/drawers/side panels are native `<dialog>` elements: focus trap,
  Escape close and focus return to the trigger for free (apply drawer,
  applicant panel, filter drawer, moderation preview/confirm/results).
- Global visible focus ring (`:focus-visible`, primary outline).
- Kanban: every card has an accessible "Move to…" menu (`role="menu"` +
  `menuitem`s) — the complete keyboard path — and dnd-kit drag-and-drop with
  screen-reader announcements; per-column counts are exact and announced.
- Toasts render in an `aria-live="polite"` region; async status uses
  `role="status"`.
- Landmarks: header/nav/main/footer on every page (a missing `<main>` on the
  job detail loading/error paths was found and fixed); one `<h1>` per page.
- Charts have `role="img"` + `aria-label` summaries plus sr-only data tables.
- `prefers-reduced-motion` disables animations/transitions globally.
- Language attribute set (`lang="en"`); theme-color + dark mode via `.dark`
  class applied before first paint.

## Responsive / zoom

- 200% zoom and 320 px width reflow without horizontal scrolling on the main
  flows (mobile e2e smoke tests + the moderation table being replaced by
  stacked cards below the tablet breakpoint).
- Known limit: some small controls (sm buttons are 32 px tall) are below the
  44×44 touch-target guideline. WCAG 2.2 target-size-minimum (24 px) is met;
  enlarging every control is a deliberate future polish item.

## Documented exemptions

- **Decorative card/divider borders** (`--border`): they do not carry meaning —
  cards are identified by layout, spacing and content, satisfying WCAG 1.4.11's
  "not required to understand content" clause. Anything that IS a control
  boundary (inputs, outline buttons, badges) uses `--input-border`/solid hues
  and passes 3:1.

## Known limits

- axe-core does not evaluate every WCAG criterion (e.g. cognitive, some 2.2
  criteria). Keyboard/focus/semantics were additionally reviewed by hand as
  listed above, but there is no substitute for testing with real screen
  readers (NVDA/VoiceOver) — not performed in this sandbox.
- The Lighthouse accessibility score (100 on all three measured pages) is a
  point-in-time automated check, not a full audit.

/**
 * WCAG AA contrast checker (Phase 6B STEP 2b).
 *
 * Parses the design tokens from src/styles/globals.css (:root light + .dark)
 * and checks EVERY real foreground/background pair the app uses, in BOTH
 * themes. Pairs mirror actual usage in components:
 *  - body/link/error/accent/warning text on background and surface (4.5:1)
 *  - stage + work-mode badge text on the badge tint (color at 10% alpha
 *    blended over the surface, as rendered by `bg-x/10 text-x`) (4.5:1)
 *  - button labels: --on-primary/--on-danger/--on-accent on their fills (4.5:1)
 *  - non-text UI: borders and focus rings vs their backgrounds (3:1)
 *  - badge borders (30% alpha tint) vs surface (3:1)
 *
 * Exits 1 if ANY pair is below its threshold. Run: npm run test:contrast
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const cssPath = join(dirname(fileURLToPath(import.meta.url)), "../src/styles/globals.css");
const css = readFileSync(cssPath, "utf8");

function parseBlock(block) {
  const vars = {};
  const re = /--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g;
  let m;
  while ((m = re.exec(block))) vars[m[1]] = m[2].toLowerCase();
  return vars;
}

const rootMatch = css.match(/:root\s*\{([^}]*)\}/);
const darkMatch = css.match(/\.dark\s*\{([^}]*)\}/);
if (!rootMatch || !darkMatch) {
  console.error("could not find :root / .dark token blocks in globals.css");
  process.exit(1);
}
const themes = { light: parseBlock(rootMatch[1]), dark: parseBlock(darkMatch[1]) };

// ---- color math ---------------------------------------------------------
function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ];
}
function channel(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
/** Blend `fg` at `alpha` over `bg` (what bg-x/10 over surface renders as). */
function blend(fg, bg, alpha) {
  const f = hexToRgb(fg);
  const b = hexToRgb(bg);
  const out = f.map((v, i) => Math.round((v * alpha + b[i] * (1 - alpha)) * 255));
  return "#" + out.map((v) => v.toString(16).padStart(2, "0")).join("");
}

// ---- pairs to check ------------------------------------------------------
const STAGES = ["stage-submitted", "stage-shortlisted", "stage-interview", "stage-hired", "stage-rejected"];
const MODES = ["mode-remote", "mode-hybrid", "mode-onsite"];
const TEXT_TOKENS = ["foreground", "muted", "primary", "danger", "accent", "warning"];
const SURFACES = ["background", "surface"];

let failures = 0;
const rows = [];

function check(theme, label, fg, bg, min) {
  const ratio = contrast(fg, bg);
  const ok = ratio >= min;
  if (!ok) failures++;
  rows.push({ theme, label, fg, bg, ratio, min, ok });
}

for (const [theme, t] of Object.entries(themes)) {
  // body / link / error / accent / warning text on both surfaces
  for (const tok of TEXT_TOKENS) {
    for (const surf of SURFACES) {
      check(theme, `${tok} text on ${surf}`, t[tok], t[surf], 4.5);
    }
  }
  // stage + work-mode badge text on the 10% tint over surface
  for (const tok of [...STAGES, ...MODES]) {
    const bg = blend(t[tok], t.surface, 0.1);
    check(theme, `${tok} badge text on its tint`, t[tok], bg, 4.5);
    // Badge borders are solid same-hue tokens since the Phase 6B contrast fix
    // (see components/ui badgeToneClasses).
    check(theme, `${tok} badge border on surface`, t[tok], t.surface, 3.0);
  }
  // generic Badge tones (Badge tone="warning" etc.) render the same way:
  // colored text on its own 10% tint over surface
  for (const tok of ["primary", "accent", "warning", "danger"]) {
    const bg = blend(t[tok], t.surface, 0.1);
    check(theme, `${tok} badge text on its tint`, t[tok], bg, 4.5);
  }
  check(theme, "neutral badge text on its tint", t.foreground, blend(t.muted, t.surface, 0.1), 4.5);
  // button labels (fall back to #ffffff for themes without the token so the
  // pre-fix baseline is measured honestly)
  check(theme, "on-primary button text on primary", t["on-primary"] ?? "#ffffff", t.primary, 4.5);
  check(theme, "on-danger button text on danger", t["on-danger"] ?? "#ffffff", t.danger, 4.5);
  check(theme, "on-accent button text on accent", t["on-accent"] ?? "#ffffff", t.accent, 4.5);
  // non-text UI: input/button boundaries + focus ring. The decorative card
  // border (--border) is a documented exemption (see docs/ACCESSIBILITY.md):
  // cards and dividers do not rely on their boundary color to be understood.
  for (const surf of SURFACES) {
    check(theme, `input border on ${surf} (UI)`, t["input-border"], t[surf], 3.0);
  }
  check(theme, "focus ring (primary) on background", t.primary, t.background, 3.0);
}

// ---- report --------------------------------------------------------------
console.log("WCAG AA contrast check (text 4.5:1, UI components 3:1)\n");
for (const theme of Object.keys(themes)) {
  console.log(`== ${theme} ==`);
  for (const r of rows.filter((r) => r.theme === theme)) {
    console.log(
      `${r.ok ? "  PASS" : "  FAIL"}  ${r.ratio.toFixed(2)}:1 (min ${r.min})  ${r.label.padEnd(38)} ${r.fg} on ${r.bg}`,
    );
  }
  console.log("");
}
if (failures > 0) {
  console.error(`\nFAILED: ${failures} pair(s) below WCAG AA.`);
  process.exit(1);
}
console.log("All pairs meet WCAG AA.");

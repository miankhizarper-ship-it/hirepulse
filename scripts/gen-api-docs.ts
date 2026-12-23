/**
 * API docs generator (Phase 6B STEP 7).
 *
 * Generates docs/API.md from the single source of truth for authorization:
 * apps/api/src/access-matrix.ts. The matrix is compiled from TypeScript, so
 * this script imports it with tsx (no build step needed).
 *
 * - `npm run docs:api`            regenerate docs/API.md
 * - `npm run check:docs`          fail (exit 1) if docs/API.md is stale —
 *                                 wired into CI so the route table can never
 *                                 drift from the access matrix
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const matrixPath = join(root, "apps/api/src/access-matrix.ts");
const outPath = join(root, "docs/API.md");

// Extract the ACCESS_MATRIX literal + notes without needing a TS runtime: the
// file is a static table, so a targeted parse is deterministic and keeps this
// script dependency-free.
const src = readFileSync(matrixPath, "utf8");

interface Entry {
  method: string;
  path: string;
  access: string;
  note?: string;
}

const entries: Entry[] = [];
const tableStart = src.indexOf("export const ACCESS_MATRIX");
const tableBody = src.slice(tableStart, src.indexOf("];", tableStart));
const re = /\{\s*method:\s*"(\w+)",\s*path:\s*"([^"]+)",\s*access:\s*"(\w+)"(?:,\s*note:\s*"([^"]*)")?[^}]*\}/g;
let m;
while ((m = re.exec(tableBody))) {
  entries.push({ method: m[1]!, path: m[2]!, access: m[3]!, note: m[4] });
}
if (entries.length === 0) {
  console.error("could not parse ACCESS_MATRIX from access-matrix.ts");
  process.exit(1);
}

const LEVEL_MEANING: Record<string, string> = {
  public: "No auth. Anyone may call it.",
  authenticated: "Any signed-in user, including users without a role yet.",
  anyRole: "Any signed-in user WITH a role (candidate, employer or admin).",
  candidate: "Candidates only (others get 403).",
  employer: "Employers only (others get 403).",
  admin: "Admins only (others get 403).",
  webhook: "svix signature verified; missing/invalid signature => 401.",
};

const accessCounts = new Map<string, number>();
for (const e of entries) accessCounts.set(e.access, (accessCounts.get(e.access) ?? 0) + 1);

const rows = entries
  .map((e) => {
    const note = e.note ? ` — ${e.note}` : "";
    return `| \`${e.method}\` | \`${e.path}\` | ${e.access} | ${LEVEL_MEANING[e.access]}${note} |`;
  })
  .join("\n");

const doc = `<!--
  GENERATED FILE - do not edit by hand.
  Source of truth: apps/api/src/access-matrix.ts
  Regenerate:      npm run docs:api
  Stale check:     npm run check:docs (fails CI when out of date)
-->

# HirePulse API

Hono app on Cloudflare Workers. Every route is JSON, authenticated routes take
\`Authorization: Bearer <Clerk session token>\`.

- **${entries.length} routes** declared in the authorization matrix
  (${[...accessCounts.entries()].map(([k, v]) => `${v} ${k}`).join(", ")}).
- The matrix below is generated from \`apps/api/src/access-matrix.ts\`, which the
  \`access-matrix.test.ts\` suite cross-checks against the routes actually
  registered on the Hono app at runtime (a new route without a matrix entry
  fails the test suite).

## Standard error shape

Every non-2xx response has the same body:

\`\`\`json
{
  "error": {
    "code": "FORBIDDEN_ROLE",
    "message": "This action requires the employer role."
  }
}
\`\`\`

| Status | When |
| --- | --- |
| 400 | Validation failed (zod) or invalid input (e.g. operator injection attempt) |
| 401 | Missing/invalid bearer token, or webhook signature invalid |
| 403 | Signed in but not allowed (wrong role, deactivated account, suspended company) |
| 404 | Not found, or an id that does not parse as a Mongo ObjectId |
| 409 | Conflict (duplicate apply, duplicate slug, last-admin change, ...) |
| 413 | JSON body over the 100 kB hardening limit |
| 415 | Non-JSON content type on a body-bearing route |
| 429 | Rate limit exceeded (\`retryAfterSeconds\` included) |
| 500 | Unexpected failure (request id in the log; details are never leaked) |

## Route table (from the access matrix)

| Method | Path | Access | Meaning |
| --- | --- | --- | --- |
${rows}
`;

const existing = (() => {
  try {
    return readFileSync(outPath, "utf8");
  } catch {
    return null;
  }
})();

if (process.argv[2] === "--check") {
  if (existing !== doc) {
    console.error("docs/API.md is out of date with apps/api/src/access-matrix.ts.");
    console.error("Run `npm run docs:api` and commit the result.");
    process.exit(1);
  }
  console.log("docs/API.md is up to date with the access matrix.");
  process.exit(0);
}

writeFileSync(outPath, doc);
console.log(`docs/API.md written (${entries.length} routes).`);

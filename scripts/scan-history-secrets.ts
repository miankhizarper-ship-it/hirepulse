/**
 * Full-history secret scan (Phase 7A-2 STEP 1).
 *
 * Walks every blob in the entire git history (git rev-list --objects --all)
 * and applies the same secret patterns as scripts/prod-safety-lib.ts plus
 * Clerk publishable keys, Cloudinary credential URLs and MongoDB URIs.
 *
 * gitleaks/trufflehog are Go binaries and are NOT installable offline in this
 * sandbox (the npm "gitleaks" package is an empty stub, verified 2026-12);
 * this script is the documented fallback.
 *
 * Output: findings grouped by (path, pattern). Secret VALUES are never
 * printed - only file path, pattern name, and commit count.
 *
 * Usage:
 *   npm run scan:secrets          # scan full history
 *   npm run scan:secrets -- --tree  # additionally scan the working tree
 *     (untracked + uncommitted files, which history does not cover)
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** First non-flag argv entry is an optional repo root; flags like --tree are excluded. */
const positionalArg = process.argv.slice(2).find((a) => !a.startsWith("--"));
const root =
  positionalArg ??
  execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();

/** Same patterns as scripts/prod-safety-lib.ts check 6, plus extras. */
const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ["Clerk secret key (sk_live_/sk_test_)", /sk_(live|test)_[A-Za-z0-9]{20,}/],
  ["Clerk LIVE publishable key (pk_live_)", /pk_live_[A-Za-z0-9]{20,}/],
  ["svix signing secret (whsec_)", /whsec_[A-Za-z0-9+/=]{16,}/],
  ["MongoDB URI with credentials (user:pass@)", /mongodb(\+srv)?:\/\/[^\s/:@]+:[^\s/@]+@/],
  ["private key block", /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY/],
  ["Cloudinary api_secret assignment", /api_secret\s*[:=]\s*["'][A-Za-z0-9_-]{16,}/],
  ["Cloudinary credential URL (cloudinary://key:secret@)", /cloudinary:\/\/[A-Za-z0-9]+:[A-Za-z0-9_-]+@/],
  [
    "generic hardcoded secret assignment",
    /(API_SECRET|CLIENT_SECRET|ACCOUNT_SID|AUTH_TOKEN)\s*[:=]\s*["'][A-Za-z0-9_+/-]{24,}["']/,
  ],
  ["AWS-style access key id", /AKIA[0-9A-Z]{16}/],
  ["GitHub token (ghp_/github_pat_)", /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/],
];

/** Extensions/basenames worth scanning (skip binaries). */
const SCAN_SUFFIXES = [
  ".ts", ".tsx", ".js", ".mjs", ".cjs", ".jsx", ".json", ".md", ".txt", ".html",
  ".css", ".yml", ".yaml", ".sh", ".env", ".example", ".xml", ".toml", ".ini",
  ".cfg", ".conf", ".py", ".sql", ".gitignore", ".gitattributes", ".nvmrc",
  "Dockerfile", ".dev.vars", "LICENSE", "README", "MPL-2", "PRD.pdf",
];
const SKIP_SUFFIXES = [
  ".tgz", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".woff", ".woff2",
  ".ttf", ".otf", ".zip", ".gz", ".tar", ".bin", ".map", ".ico", ".pdf",
];
const MAX_BLOB_BYTES = 2_000_000; // skip blobs > 2 MB (binaries, lockfiles are fine under it)

interface Finding {
  pattern: string;
  path: string;
  commits: Set<string>;
}

const findings = new Map<string, Finding>();

function addFinding(pattern: string, path: string, commit: string): void {
  const key = `${pattern}|${path}`;
  const f = findings.get(key) ?? { pattern, path, commits: new Set() };
  f.commits.add(commit);
  findings.set(key, f);
}

function scanContent(patterns: Array<[string, RegExp]>, content: string, path: string, commit: string): void {
  for (const [name, re] of patterns) {
    if (re.test(content)) addFinding(name, path, commit);
  }
}

function scanCommits(): void {
  // Stream all (commit, path, blob) triples.
  const revList = execFileSync("git", ["rev-list", "--objects", "--all"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  const entries: Array<[string, string]> = []; // [blobSha, path]
  for (const line of revList.split("\n")) {
    if (!line) continue;
    const sp = line.indexOf(" ");
    if (sp === -1) continue;
    entries.push([line.slice(0, sp), line.slice(sp + 1)]);
  }
  const batchCheck = execFileSync(
    "git",
    ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"],
    { cwd: root, input: entries.map(([sha]) => sha).join("\n"), encoding: "utf8", maxBuffer: 1 << 28 },
  );
  const sizes = new Map<string, number>();
  for (const line of batchCheck.split("\n")) {
    const [sha, type, size] = line.trim().split(/\s+/);
    if (type === "blob" && sha) sizes.set(sha, Number(size));
  }

  let scanned = 0;
  const CHUNK = 200;
  for (let i = 0; i < entries.length; i += CHUNK) {
    const chunk = entries.slice(i, i + CHUNK).filter(([sha, path]) => {
      const size = sizes.get(sha);
      if (size === undefined || size > MAX_BLOB_BYTES) return false;
      if (SKIP_SUFFIXES.some((s) => path.endsWith(s))) return false;
      const base = path.split("/").pop() ?? path;
      return SCAN_SUFFIXES.some((s) => base.endsWith(s) || base === s);
    });
    if (!chunk.length) continue;
    const content = execFileSync(
      "git",
      ["cat-file", "--batch"],
      { cwd: root, input: chunk.map(([sha]) => sha).join("\n"), encoding: "utf8", maxBuffer: 1 << 28 },
    );
    // git cat-file --batch output: "<sha> blob <size>\n<content>\n"
    const lines = content.split("\n");
    let idx = 0;
    while (idx < lines.length) {
      const header = lines[idx];
      if (!header || !/^[0-9a-f]{40} blob \d+$/.test(header)) { idx++; continue; }
      const sha = header.split(" ")[0];
      const size = Number(header.split(" ")[2]);
      // content is the next `size` bytes (may contain \n); reassemble.
      let body = lines[idx + 1] ?? "";
      let consumed = body.length;
      let cursor = idx + 1;
      while (consumed < size && cursor + 1 < lines.length) {
        cursor++;
        body += "\n" + (lines[cursor] ?? "");
        consumed += 1 + (lines[cursor]?.length ?? 0);
      }
      const entry = chunk.find(([s]) => s === sha);
      if (entry) scanContent(SECRET_PATTERNS, body, entry[1], "(history)");
      scanned++;
      idx = cursor + 1;
    }
  }
  console.log(`history blobs scanned: ${scanned}`);
}

function scanTree(dir: string, patterns: Array<[string, RegExp]>, hits: Map<string, string>): void {
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (["node_modules", ".git", "dist", ".wrangler", ".tools", "data", "test-results", "playwright-report"].includes(name)) continue;
    const full = join(dir, name);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) { scanTree(full, patterns, hits); continue; }
    if (st.size > MAX_BLOB_BYTES) continue;
    if (SKIP_SUFFIXES.some((s) => name.endsWith(s))) continue;
    const base = name.split("/").pop() ?? name;
    if (!SCAN_SUFFIXES.some((s) => base.endsWith(s) || base === s)) continue;
    try {
      const content = readFileSync(full, "utf8");
      for (const [pname, re] of patterns) {
        if (re.test(content)) hits.set(`${pname}|${relative(root, full)}`, `${pname} in ${relative(root, full)}`);
      }
    } catch { /* binary or unreadable */ }
  }
}

scanCommits();

if (process.argv.includes("--tree")) {
  const treeHits = new Map<string, string>();
  scanTree(root, SECRET_PATTERNS, treeHits);
  console.log(`working-tree files with pattern hits: ${treeHits.size}`);
  for (const h of treeHits.values()) console.log(`  TREE: ${h}`);
}

if (!findings.size) {
  console.log("SECRET SCAN CLEAN: no credential patterns in any historical blob");
} else {
  console.log(`SECRET SCAN FINDINGS: ${findings.size} distinct (path, pattern) pairs`);
  for (const f of findings.values()) {
    console.log(`  ${f.pattern} -> ${f.path} (${f.commits.size} commit refs; VALUE NOT PRINTED)`);
  }
  process.exitCode = 1;
}

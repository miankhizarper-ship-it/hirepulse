# Git history cleanup (Phase 7A-2 STEP 1)

The sandbox git repository root is `/home/z/my-project` (HirePulse lives in
`hirepulse/`). Run every command from that root.

## What was found (2026-12-16)

| Finding | Size | In history? | Action taken |
|---|---|---|---|
| `.tools/` local MongoDB binaries (mongod 208 MB, mongos 161 MB, mongod.tgz 95 MB) | **462.8 MB across 10 blobs** — the entire reason `.git` is 204 MB | YES — added in `a550295` | removed from tracking with `git rm -r --cached`; added to `.gitignore` |
| `data/db/` (local mongod data dir, 161 files on disk) | n/a | **NO — never committed in any of the 6 commits** (`git log --all -- data/` is empty) | added `data/` to both `.gitignore` files anyway (defence in depth) |
| root `.env` (contains a local `file:` DATABASE_URL, no credentials) | tiny | YES — initial commit + `a550295` | removed from tracking; ignored |
| `download/`, `upload/` sandbox artifacts (PDF PRD, reports) | ~0.5 MB | YES | removed from tracking; ignored |
| Secrets in history | - | gitleaks-style scan of all 188 blobs: only **fake test fixtures** (`sk_test_local_placeholder`, `sk_test_aRealSecretFromClerkDashboard` in `apps/api/tests/mock-auth.test.ts`) — no rotation needed | see `npm run scan:secrets` |

The working tree still holds `data/`, `.tools/` and `download/` locally —
only git tracking was removed; nothing on disk was deleted.

## Why rewrite history at all

Removing files from tracking (`git rm -r --cached`) keeps future pushes small,
but the blobs stay in history: the first `git push` would upload ~460 MB of
MongoDB binaries to GitHub. If the repo is to be pushed public, purge them.

## Mandatory backup first

```bash
cd /home/z/my-project
# 1. Commit the current hygiene changes first (untracked-junk removals are
#    already staged as deletions).
git add -A && git commit -m "chore: untrack sandbox junk (tools/data/download/upload/.env)"

# 2. FULL backup clone, plus a tar of .git. Do not skip this.
git clone --no-local --mirror . /home/z/my-project-backup.git
tar -czf /home/z/my-project-git-backup.tgz -C /home/z/my-project .git
# Verify the backup has everything:
git -C /home/z/my-project-backup.git log --oneline | head -3
```

## Purge with git filter-repo (recommended)

```bash
# Install (Python 3.8+):
pip install git-filter-repo        # or: brew install git-filter-repo

cd /home/z/my-project
# Refuse to run on a dirty tree, so commit or stash first.
git filter-repo \
  --invert-paths \
  --path .tools \
  --path .env \
  --path download \
  --path upload \
  --force          # required because the repo has remotes-free history; --force is safe after the backup
```

This rewrites every commit, drops the 462 MB of blobs, and (because the
paths are gone from every commit) shrinks `.git` from ~204 MB to well under
1 MB. `git filter-repo` also removes the `origin` remote — re-add it:

```bash
git remote add origin <your-github-url>
git push --force origin main
```

### BFG alternative

```bash
java -jar bfg.jar --delete-folders .tools --delete-folders download --delete-folders upload --delete-files .env /home/z/my-project.git
# BFG protects HEAD by default; afterwards run:
cd /home/z/my-project && git reflog expire --expire=now --all && git gc --prune=now --aggressive
```

## Verify afterwards

```bash
# 1. History size is small now:
git count-objects -vH            # expect size-pack well under 5 MB
du -sh .git

# 2. The paths are gone from every commit:
git log --all --oneline -- .tools | wc -l        # expect 0
git log --all --oneline -- .env  | wc -l         # expect 0

# 3. No blob anywhere still contains the junk:
git rev-list --objects --all | grep -c "\.tools/" # expect 0

# 4. npm run scan:secrets still reports clean (values never printed).

# 5. Fresh clone works and matches the working tree:
git clone <origin-url> /tmp/fresh-clone && diff -r /tmp/fresh-clone/hirepulse /home/z/my-project/hirepulse --exclude node_modules
```

## Warnings

- **Every clone must be re-cloned** (or fetched with
  `git fetch --all && git reset --hard origin/main`) — old clones keep the
  460 MB and can push it back.
- Commit SHAs change for every commit after the first touched one (here: all
  commits). Reference SHAs in issues/PRs/CI pins are invalidated.
- Never re-add `.tools/`, `data/`, `*.tgz`, `.env` — they are gitignored, but
  `git add -f` overrides that.
- If MongoDB binaries are needed again, download them from
  mongodb.com or keep them OUTSIDE the repo (e.g. `~/.tools`).

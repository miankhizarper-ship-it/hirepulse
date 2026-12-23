#!/usr/bin/env bash
#
# Deploy the web app to Cloudflare Pages, staging or production
# (Phase 7A-1 STEP 3).
#
# Usage:
#   npm run deploy:web:staging
#   npm run deploy:web:production -- --yes-production
#
# Gate chain (aborts on the first failure):
#   1. type-check + lint
#   2. API test suite + web unit tests
#   3. per-environment production build (build:<env>: tsc, vite, _headers)
#   4. check:prod-safety --strict-env <env> (full web scope)
#   5. wrangler pages deploy apps/web/dist --project-name ... --branch ...
#
# Branch mapping: staging -> "staging" (Pages preview deployment),
# production -> "main" (must match the Pages project's production branch).
# Override with PAGES_PROJECT_NAME=<name> if you named the project differently.
#
# Production additionally requires --yes-production and a CLEAN git tree.
set -euo pipefail

ENV_NAME="${1:-}"
shift || true
if [[ "$ENV_NAME" != "staging" && "$ENV_NAME" != "production" ]]; then
  echo "usage: deploy-web.sh <staging|production> [--yes-production]" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [[ "$ENV_NAME" == "production" ]]; then
  if ! printf '%s\n' "$@" | grep -q -- "--yes-production"; then
    echo "REFUSING: production deploys require the explicit flag --yes-production" >&2
    echo "run: npm run deploy:web:production -- --yes-production" >&2
    exit 1
  fi
  if [[ -n "$(git -C "$ROOT" status --porcelain)" ]]; then
    echo "REFUSING: git working tree is dirty - commit or stash before a production deploy" >&2
    git -C "$ROOT" status --short >&2
    exit 1
  fi
fi

PAGES_PROJECT_NAME="${PAGES_PROJECT_NAME:-hirepulse-web}"
if [[ "$ENV_NAME" == "staging" ]]; then
  PAGES_BRANCH="${PAGES_STAGING_BRANCH:-staging}"
else
  PAGES_BRANCH="${PAGES_PRODUCTION_BRANCH:-main}"
fi

step() { printf '\n==> %s\n' "$1"; }

step "type-check"
npm run typecheck

step "lint"
npm run lint

step "API tests (unit + integration)"
npm test

step "web unit tests"
npm run test:web

step "production build for $ENV_NAME (tsc + vite + _headers generation)"
npm run "build:$ENV_NAME" -w apps/web

step "production-safety check (strict, full scope)"
npm run check:prod-safety -- --strict-env "$ENV_NAME"

step "deploying web dist to Pages (project: $PAGES_PROJECT_NAME, branch: $PAGES_BRANCH)"
npx wrangler pages deploy apps/web/dist --project-name "$PAGES_PROJECT_NAME" --branch "$PAGES_BRANCH"

step "done - verify the deployment URL serves index.html and deep links"

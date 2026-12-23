#!/usr/bin/env bash
#
# Deploy the API Worker to staging or production (Phase 7A-1 STEP 3).
#
# Usage:
#   npm run deploy:api:staging
#   npm run deploy:api:production -- --yes-production
#
# Gate chain (aborts on the first failure):
#   1. type-check + lint
#   2. API test suite (MongoDB suites skip automatically when no local Mongo)
#   3. web unit tests
#   4. wrangler deploy --dry-run for the target environment
#   5. check:prod-safety --strict-env <env> --scope api
#
# Production additionally requires --yes-production and a CLEAN git tree.
set -euo pipefail

ENV_NAME="${1:-}"
shift || true
if [[ "$ENV_NAME" != "staging" && "$ENV_NAME" != "production" ]]; then
  echo "usage: deploy-api.sh <staging|production> [--yes-production]" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [[ "$ENV_NAME" == "production" ]]; then
  if ! printf '%s\n' "$@" | grep -q -- "--yes-production"; then
    echo "REFUSING: production deploys require the explicit flag --yes-production" >&2
    echo "run: npm run deploy:api:production -- --yes-production" >&2
    exit 1
  fi
  if [[ -n "$(git -C "$ROOT" status --porcelain)" ]]; then
    echo "REFUSING: git working tree is dirty - commit or stash before a production deploy" >&2
    git -C "$ROOT" status --short >&2
    exit 1
  fi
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

step "wrangler dry-run (env: $ENV_NAME)"
(cd apps/api && npx wrangler deploy --dry-run --env "$ENV_NAME" --outdir dist)

step "production-safety check (strict, scope: api)"
npm run check:prod-safety -- --strict-env "$ENV_NAME" --scope api

step "deploying API worker (env: $ENV_NAME)"
(cd apps/api && npx wrangler deploy --env "$ENV_NAME")

step "done - verify https://... (the worker URL) serves /api/health"

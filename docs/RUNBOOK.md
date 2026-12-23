# HirePulse Runbook

Operational procedures for running HirePulse in production. Companion docs:
[ARCHITECTURE.md](./ARCHITECTURE.md), [API.md](./API.md), [TESTING.md](./TESTING.md).

## Creating the first admin

Phase 1-5 deployments have no admin until one is promoted manually.

1. Sign up in the UI and onboard as a **candidate** (so the `users` document
   exists with your real `clerkId`).
2. Find your id: `mongosh "$MONGODB_URI/your-db" --eval 'db.users.find({email: "you@example.com"}, {clerkId: 1})'`
3. Promote yourself (the script refuses to run in production unless you pass
   `--yes`; see `apps/api/scripts/make-admin.ts`):

   ```bash
   cd apps/api
   MONGODB_URI="mongodb+srv://..." npx tsx scripts/make-admin.ts <clerkId> --yes
   ```

4. Sign out and in so the Clerk session picks up the new role; the webhook
   `user.updated` round-trip mirrors the role into Clerk public metadata.
5. Verify: log in and open `/admin` — the overview should render.

## Moderation policy (suggested starting points)

- **Pending review**: every job from an unverified company starts in
  `pending`. Approve when the posting is a real, lawful job; flag with a
  reason otherwise. The flag reason is stored and shown in the employer's
  moderation history.
- **Verified companies** post without pre-moderation — verify only after
  checking the company identity (domain match with the posting email, real
  logo, sane company page).
- **Featured cap**: featured jobs are capped (the API refuses beyond the cap);
  feature roles rotate — unfeature stale featured posts weekly.
- **Response time target**: pending queue should be emptied daily; the
  moderation table shows the exact pending count at all times.

## Handling a flagged or abusive employer

1. Open `/admin/moderation`, use the preview panel to read the flagged job and
   its moderation history (`audit_target_recent` index backs this view).
2. If the posting is abusive: **Flag** (it leaves the public list immediately —
   e2e-tested) and write a reason the employer will see.
3. Repeat offenses: suspend the **company** (`/admin/companies` → suspend).
   Suspension blocks ALL employer writes (jobs, applications, notes) with a
   visible banner, while keeping existing records readable for audit purposes.
4. Document the decision in the audit log (all of the above actions write
   entries automatically with the acting admin's id).
5. For legal escalations, export the audit entries for the target via
   `db.admin_audit_logs.find({targetType: "...", targetId: "..."})`.

## Deleting or anonymizing a user

Implemented in Phase 6A (`user.deleted` webhook path):

- The Clerk dashboard (or the API) deletes the user → Clerk sends
  `user.deleted` → the Worker scrubs PII: full name, email, headline, skills,
  summary, portfolio, avatar and the private resume asset are removed; the
  user document is deactivated and anonymized (`deletedAt` set).
- Application history stays but is de-identified (employers already saw it;
  candidate name/email are gone).
- The resume file is deleted from Cloudinary storage.
- Manual equivalent (if the webhook was missed):
  `apps/api/scripts/migrate-phase5.ts`-style scrub can be re-run; check
  `db.users.findOne({clerkId})` for `isActive: false` + anonymized fields.

## Rotating secrets

| Secret | Where | Rotation |
| --- | --- | --- |
| `CLERK_SECRET_KEY` | Worker secret (`wrangler secret put`) | Clerk dashboard → API keys → roll; update the secret immediately after. Sessions are verified via JWKS, so no user action is needed. |
| `CLERK_WEBHOOK_SECRET` | Worker secret | Svix dashboard → endpoint → rotate signing secret; update within the old secret's overlap window. |
| `CLOUDINARY_API_SECRET` | Worker secret | Cloudinary console → new key pair → update secret → disable the old pair. |
| `MONGODB_URI` | Worker secret | Atlas → database access → new user/password → update the URI; rolling restart takes the new value on the next isolate boot. |

Rotation checklist: rotate one secret at a time, run `npm run check:prod-safety`
(no secrets ever live in the repo), and confirm `/api/health/db` plus one
authenticated request after each change.

## Restoring from Atlas backups

Phase 7 pre-launch requirement — enable BEFORE launch, backups are not
retroactive:

1. Atlas → your cluster → **Backup**: enable *Continuous Backup* (or
   *Flex/*Serverless backup on smaller tiers). Choose a snapshot schedule that
   matches your tolerance for data loss (default daily + 7-day retention is a
   reasonable start).
2. Practice a restore once into a **staging cluster**:
   Atlas → Backup → snapshot → *Restore to cluster*, then point a dev
   `wrangler dev` at the restored URI and run `npm run conn-status` plus one
   read and one write through the UI.
3. Note the restore ordering: MongoDB restores data but NOT Cloudinary assets —
   resume files come from Cloudinary and are not covered by Atlas snapshots.
   Cloudinary free/standard plans keep asset backups per their own retention;
   verify the plan and keep the media library export option in mind.
4. After a restore into production: re-run `npm run mongo:init-indexes`
   (idempotent) and spot-check `webhook_events` TTL behavior.

## Pre-launch checklist skeleton (Phase 7)

- [ ] Custom domain + Cloudflare route configured; `wrangler deploy` green
- [ ] Real Clerk instance: production keys, redirect URLs, webhook endpoint
- [ ] Real Cloudinary: production cloud, upload preset locked down
- [ ] Atlas M10+ cluster, backups enabled, restore rehearsed
- [ ] Secrets rotated from dev placeholders (see table above)
- [ ] Legal pages reviewed by a professional (Privacy Policy, Terms of Use —
      both currently ship as DRAFT templates)
- [ ] Contact/support mailbox live (placeholders in /privacy /terms /contact)
- [ ] `npm run check:prod-safety` + `npm run check:docs` in the deploy pipeline
- [ ] Rate limit review with real traffic estimates (in-memory limiter caveat)
- [ ] robots.txt + manifest verified on the production origin
- [ ] Cloudflare CDN caching verified for `/api/jobs/filters` (s-maxage=120)

# MongoDB Atlas setup for HirePulse (Phase 7A-2 STEP 2)

One database per environment: `hirepulse_staging` (staging) and `hirepulse`
(production). They can share one Atlas project, ideally one cluster per
environment. Everything below is done in the Atlas web UI unless noted.

## 1. Database users (one per environment)

Create a dedicated user per environment; do not reuse one user for both.

| | Staging | Production |
|---|---|---|
| Username | `hirepulse-staging` | `hirepulse-prod` |
| Password | strong, generated (see below) | strong, generated, different from staging |
| Built-in role | `readWrite` scoped to the app database only | `readWrite` scoped to the app database only |

- When creating the user, pick **"Built-in Role"** → `readWrite` and set the
  **"Database"** field to `hirepulse_staging` / `hirepulse` respectively.
  Do NOT use `readWriteAnyDatabase` or `Atlas admin` - the app only ever
  needs its own database (indexes, migrations and TTL cleanup included).
- Generate the password with a password manager (32+ chars, alphanumeric).
  Atlas rejects some symbols in connection strings unless URL-encoded;
  alphanumeric avoids the problem entirely.
- The password goes into `MONGODB_URI` (a Worker **secret**, set with
  `wrangler secret put MONGODB_URI --env <name>` - see `docs/ENVIRONMENTS.md`
  and `npm run secrets:print`). It is never committed, never a CLI argument.

## 2. Network Access

Cloudflare Workers have **no fixed egress IP addresses** and no VPC peering,
so the cluster must be reachable from the internet with TLS + credential
auth. That means **Network Access → Add IP Address → `0.0.0.0/0`** (allow
access from anywhere). This is a genuine requirement, not an option.

Compensating controls (all of which this repo already has or sets up):

1. **TLS enforced** by the connection string (`tls=true` is default on
   `mongodb+srv://` endpoints).
2. **Least-privilege user**: `readWrite` on one database only, per
   environment, with a strong generated password (above).
3. **Strong auth + no shell access**: the app talks only through the driver;
   disable user passwords you do not need and delete the default temp user
   Atlas creates during onboarding.
4. **Application-level rate limiting** on every write route (Workers Rate
   Limiting bindings, 6A) and the DB-level rules in the API layer.
5. **Alerts** (below) catch failed-auth floods and connection spikes.
6. Audit/database access history is available in Atlas even on M0 for
   troubleshooting; enable Project Settings → Auditing on paid tiers.

If your plan supports it, prefer restricting to the Cloudflare egress list
only where such a feature is offered (unverified whether it is available for
Workers in 2026-12 - check the Atlas UI; `0.0.0.0/0` is the safe default).

## 3. TLS

- Atlas endpoints are TLS-only; the MongoDB driver negotiates TLS
  automatically with `mongodb+srv://` and with `mongodb://` (certificate
  validation is on by default). Do not set `tlsInsecure=true` anywhere.

## 4. Connection string format: what is known vs unverified

**Known (validated in the Phase 1 spike from Node):** both
`mongodb+srv://` (SRV lookup) and plain `mongodb://host:port` URIs work with
the native driver.

**UNVERIFIED:** whether SRV (`mongodb+srv://`) resolves correctly **inside
Cloudflare Workers** on this project's configuration. SRV needs DNS SRV/TXT
lookups at connect time; Workers' DNS handling for the MongoDB driver has
historically been fine, but this must be confirmed on the FIRST real staging
deploy (check `GET /api/health/db` returns `{ok:true}`).

**Exact fallback if SRV fails in Workers:** use the standard non-SRV string.
In Atlas: Clusters → Connect → Drivers → copy the URI, then replace the
`mongodb+srv://cluster0.xxxxx.mongodb.net` host part with the explicit host
list shown under "Advanced" (three `cluster0-shard-00-00.xxxxx.mongodb.net:27017`
etc. entries):

```
mongodb://hirepulse-staging:<password>@cluster0-shard-00-00.xxxxx.mongodb.net:27017,cluster0-shard-00-01.xxxxx.mongodb.net:27017,cluster0-shard-00-02.xxxxx.mongodb.net:27017/hirepulse_staging?tls=true&replicaSet=atlas-xxxxx-shard-0&authSource=admin&retryWrites=true&w=majority
```

(keep `replicaSet` and `authSource=admin` exactly as the Atlas dialog shows
them for your cluster - transactions require the replica set).

## 5. Backups by tier

- **M0 / Flex (free/shared tiers): NO scheduled backups.** Atlas point-in-time
  restores are not available; a manual dump routine is mandatory before
  launch (see the checklist in `docs/LAUNCH-CHECKLIST.md`).
- **Dedicated tiers (M10+):** enable Continuous Cloud Backups in Cluster
  settings (schedule + retention window) - then the manual routine below
  becomes a secondary safety net.

### Manual mongodump routine (required on M0/Flex)

Install `mongodump` (MongoDB Database Tools) on a machine you control - do
NOT run it from inside the Worker. Schedule daily via cron:

```bash
# ~/.mongodump-env (chmod 600) - holds the credentials OUT of crontab
#   export MONGODB_URI='mongodb+srv://hirepulse-prod:<password>@cluster0.xxxxx.mongodb.net'

#!/bin/bash
# dump-production.sh - daily production dump, 7-day rotation
set -euo pipefail
source ~/.mongodump-env
STAMP=$(date +%Y-%m-%d)
DUMPS_DIR="$HOME/hirepulse-dumps"          # local staging area, NOT the repo
mkdir -p "$DUMPS_DIR"
mongodump --uri "$MONGODB_URI" --db hirepulse --gzip --archive="$DUMPS_DIR/hirepulse-$STAMP.archive.gz"
# delete dumps older than 7 days locally
find "$DUMPS_DIR" -name 'hirepulse-*.archive.gz' -mtime +7 -delete
```

Where to store dumps safely (pick one, in order of preference):

1. **Encrypted cloud object storage** (e.g. `rclone` to S3/R2 with
   server-side encryption + a bucket policy denying public access, and
   credentials in that tool's own config - never in the repo).
2. **Your workstation's encrypted volume** (FileVault/LUKS) if nothing else
   exists - still better than no backup.

Never store dumps in the HirePulse repo, in `download/`, or in any sync
folder without encryption - a dump contains all user PII (emails, resumes'
metadata) and must be treated as a production secret.

**Test the restore at least once before launch** (the launch checklist
requires it):

```bash
mongorestore --uri "mongodb://localhost:27017" --nsInclude 'hirepulse_restore.*' --gzip --archive="$DUMPS_DIR/hirepulse-2026-XX-XX.archive.gz" --nsFrom 'hirepulse.*' --nsTo 'hirepulse_restore.*'
```

then inspect `hirepulse_restore` counts against the live database.

## 6. Alerts to enable (Atlas → Alerts)

| Alert | Suggested threshold | Why |
|---|---|---|
| Connections | > 80% of the tier's max (M0: 100) | Workers open short-lived pools per request; a leak or misconfigured pool size shows here first |
| CPU (normalized) | sustained > 80% for 5+ minutes | heavy queries / missing indexes / scale seeding mistakes |
| Storage used | > 80% of tier quota | M0 caps at 512 MB; a run-away collection must be caught early |
| Failed authentication | any sustained rate | someone is hammering the (necessarily public) endpoint |
| Query targeting / scanned > returned | available on paid tiers | early warning of a COLLSCAN regression |

Also keep the Workers side observable: `wrangler tail` for
`exceeded CPU` messages and Mongo driver errors (see `docs/DEPLOYMENT.md`).

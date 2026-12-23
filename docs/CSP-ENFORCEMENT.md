# Switching CSP to enforcing (Phase 7A-1 checklist)

The web build ships `Content-Security-Policy-Report-Only` by default: it
cannot be fully validated offline because violations only appear when real
Clerk sign-in and real Cloudinary uploads run in a real browser against the
deployed environment. Follow this checklist once per environment before
flipping `CSP_MODE=enforce`.

## 1. Deploy with Report-Only first

Leave `CSP_MODE` unset (or `"report"`) in `apps/web/.env.<env>` and deploy.
Report-Only CSP violations are printed in the browser console but never
blocked, so nothing breaks while you observe.

## 2. Exercise every third-party touchpoint

Open the deployed site in a normal browser window (DevTools console visible,
"Preserve log" on) and complete:

- Clerk sign-up, sign-in and sign-out (loads the Frontend API, Turnstile
  challenges from `challenges.cloudflare.com`, and `*.protect.clerk.com` fraud
  protection on non-443 ports)
- Clerk user button / account portal (images from `img.clerk.com`)
- A full Cloudinary signed upload through the API (requests to
  `api.cloudinary.com`, images from `res.cloudinary.com`)
- Resume viewing (authenticated asset delivery from Cloudinary)
- Job list, job detail, company page, admin pages (fonts from
  `fonts.googleapis.com` / `fonts.gstatic.com` if used)

## 3. Watch for Report-Only violations

The console prints CSP violations like:

```
[Report Only] Refused to load the script 'https://...' because it violates
the following Content Security Policy directive: "script-src ..."
```

For each distinct violation, decide: allow it (extend the CSP in
`apps/web/scripts/generate-headers.ts` and its tests), or treat it as an
attack/noise (do not allow). No violation-reporting endpoint is configured -
the browser console is the only observation point, so repeat this on desktop
and mobile browsers.

## 4. Flip the mode and rebuild

1. Set `CSP_MODE="enforce"` in `apps/web/.env.<env>`.
2. Rebuild: `npm run build:<env> -w apps/web` (the generated
   `dist/_headers` now contains `Content-Security-Policy:` instead of
   `Content-Security-Policy-Report-Only:`).
3. Confirm with `check:prod-safety -- --strict-env <env>` and deploy again.

## 5. Verify after enforcing

- Repeat step 2 and confirm zero CSP errors in the console and no broken
  functionality.
- Confirm the response header in DevTools Network tab:
  `Content-Security-Policy: default-src 'self'; ...` on document responses.

## Notes

- The API Worker sets its own security headers (Phase 6A middleware); this
  file only affects Pages-served web assets.
- Rollback: set `CSP_MODE="report"` (or remove it), rebuild, redeploy.
  Pages rollbacks are dashboard-only (per the Cloudflare docs, checked
  2026-12).
- If a violation appears only for some users (e.g. specific browser
  extensions are not the cause - extensions are exempt - but region-specific
  Clerk hosts can differ), keep the failing directive in Report-Only by
  splitting header names in `generate-headers.ts` and document it here.

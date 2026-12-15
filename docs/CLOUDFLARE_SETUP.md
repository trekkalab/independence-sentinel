# Cloudflare Setup Status — The Independence Sentinel

**Account:** `1 Travis Personal Projects` (`e78b6fbf864e186fbcf84fc9576d9150`)
**Zone:** `independencesentinel.com` (`b5ee0e805a545b750259eedca0720642`, status `active`, SSL `full`)
**Nameservers:** `conrad.ns.cloudflare.com`, `lara.ns.cloudflare.com`
**Cloudflare Pages Project:** `independence-sentinel` → https://independence-sentinel.pages.dev (`production_branch: stage-1-signup`)

---

## Completed in Cloudflare

1. **Cloudflare Pages Project Created:** `independence-sentinel` (`independence-sentinel.pages.dev`).
2. **WordPress Origin DNS Restored (zero Error 1000):** Replaced the 8 auto-imported Cloudflare proxy `A`/`AAAA` records with `A 5.161.115.149` (proxied) for `@` and `www` so the legacy WordPress site remains accessible for export before cutover.
3. **Postmark Subdomain DNS Added:**
   - `CNAME pm-bounces.mail.independencesentinel.com` → `pm.mtasv.net` (DNS only)
   - `TXT _dmarc.mail.independencesentinel.com` → `"v=DMARC1; p=quarantine; rua=mailto:dmarc@trekka.io"` (DNS only)
4. **Legacy Apex Email & Verification Records Preserved:** Untouched per cutover rules (`_dmarc`, SPF, `facebook-domain-verification`, MX).
5. **Cutover Redirect Rules Ready:** `stage-1/_redirects` prepared for legacy WordPress paths.

---

## Remaining Manual / Token-Scoped Items

1. **Postmark DKIM TXT Record (`mail.independencesentinel.com`):**
   - In Postmark → *Sender Signatures* → add domain `mail.independencesentinel.com` (Return-Path `pm-bounces.mail.independencesentinel.com` is already live in DNS).
   - Add the generated `<selector>._domainkey.mail.independencesentinel.com` `TXT` record to Cloudflare DNS (DNS only) and click **Verify**.
2. **Cloudflare D1 Database (`independence-sentinel-stage1`):**
   - The current API token does not include `Account > D1: Edit` permission. Run once with a D1-enabled token or Wrangler login:
     ```bash
     cd stage-1/worker
     npx wrangler d1 create independence-sentinel-stage1
     # Paste the returned database_id into stage-1/worker/wrangler.toml
     npx wrangler d1 execute independence-sentinel-stage1 --remote --file=./schema.sql
     npx wrangler secret put POSTMARK_SERVER_TOKEN
     npx wrangler secret put ADMIN_API_KEY
     npx wrangler deploy
     ```
3. **Cloudflare Email Routing (`events@independencesentinel.com`):**
   - Pick the destination inbox to forward `events@independencesentinel.com` to, verify it under *Email Routing → Destination addresses*, and enable Email Routing on `independencesentinel.com`.
4. **Cutover to Pages (after WordPress export & preview QA):**
   - Attach custom domains `independencesentinel.com` and `www.independencesentinel.com` to the `independence-sentinel` Pages project and remove the `5.161.115.149` `A` records.

# Cloudflare Setup Status — The Independence Sentinel

**Account:** `1 Travis Personal Projects` (`e78b6fbf864e186fbcf84fc9576d9150`)
**Zone:** `independencesentinel.com` (`b5ee0e805a545b750259eedca0720642`, status `active`, SSL `full`, Always Use HTTPS `on`)
**Nameservers:** `conrad.ns.cloudflare.com`, `lara.ns.cloudflare.com`
**Cloudflare Pages Project:** `independence-sentinel` → https://independence-sentinel.pages.dev (`production_branch: stage-1-signup`)
**Custom Domains:** https://independencesentinel.com & https://www.independencesentinel.com

---

## Completed in Cloudflare

1. **Cloudflare Pages Deployed (`stage-1/public/`):**
   - No-form Stage 1 landing page with Sample Issue No. 1, ownership/pen-name disclosures, `events@independencesentinel.com` submission link, and Brand DNA tokens.
   - Legacy WordPress redirect rules in `stage-1/public/_redirects` + `stage-1/public/404.html` fallback.
2. **Live DNS Cutover to Cloudflare Pages (WordPress origin replaced):**
   - `CNAME independencesentinel.com` → `independence-sentinel.pages.dev` (proxied)
   - `CNAME www.independencesentinel.com` → `independence-sentinel.pages.dev` (proxied)
   - Enabled **Always Use HTTPS**.
3. **Postmark DNS Added (DNS only):**
   - `TXT 20260411162109pm._domainkey.independencesentinel.com` (DKIM key)
   - `CNAME pm-bounces.independencesentinel.com` → `pm.mtasv.net` (Return-Path for apex)
   - `MX independencesentinel.com` → `10 inbound.postmarkapp.com` (Postmark Inbound for `events@independencesentinel.com` & newsletter replies)
   - `CNAME pm-bounces.mail.independencesentinel.com` → `pm.mtasv.net` (Return-Path for `mail.` subdomain if added later)
   - `TXT _dmarc.mail.independencesentinel.com` → `"v=DMARC1; p=quarantine; rua=mailto:dmarc@trekka.io"`
4. **Legacy Apex Verification & DMARC/SPF Records Preserved:** Untouched (`_dmarc`, SPF, `facebook-domain-verification`).

---

## Postmark Server (`IndependenceSentinel`, ID `21384980`)
- **Outbound Domain:** `independencesentinel.com` **verified** (DKIM + Return-Path live)
- **Broadcast Stream ID:** `broadcast` (`FROM_EMAIL = "The Sentinel <noreply@independencesentinel.com>"`, `TrackOpens: true`, `TrackLinks: "HtmlOnly"`)
- **Inbound Domain:** `independencesentinel.com` **active** via `MX 10 inbound.postmarkapp.com` (`events@independencesentinel.com` now accepts mail into Postmark Inbound Activity!)

---

## Remaining Token-Scoped Item

1. **Cloudflare D1 Database (`independence-sentinel-stage1`) & Worker Deploy:**
   - `$CLOUDFLARE_API_TOKEN` still returned `Authentication error (10000)` for `D1: Edit`. Once `Account > D1: Edit` is added to the token (or run locally with `wrangler`):
     ```bash
     cd stage-1/worker
     npx wrangler d1 create independence-sentinel-stage1
     # Paste the returned database_id into stage-1/worker/wrangler.toml
     npx wrangler d1 execute independence-sentinel-stage1 --remote --file=./schema.sql
     npx wrangler secret put POSTMARK_SERVER_TOKEN
     npx wrangler secret put ADMIN_API_KEY
     npx wrangler secret put POSTMARK_WEBHOOK_SECRET
     npx wrangler deploy
     ```
   - After deploy, point Postmark's Inbound & Broadcast webhooks to:
     - `https://<worker-url>/api/webhooks/postmark?secret=<POSTMARK_WEBHOOK_SECRET>`
     - `https://<worker-url>/api/webhooks/postmark/inbound?secret=<POSTMARK_WEBHOOK_SECRET>`

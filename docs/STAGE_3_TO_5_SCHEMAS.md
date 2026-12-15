# Stage 2–5 Reference Schemas & Cloudflare Architecture

This guide preserves the useful domain models from the original Payload CMS build on `main` (`src/payload/collections/`) and reshapes them for **Cloudflare D1 (SQLite)** aligned with the **December 14, 2026 roadmap**.

> **Rule of the roadmap:** None of these tables or Workers are deployed in Stage 1. Stage 1 runs with zero custom software until the Thursday email hits **500 local subscribers and 40%+ opens in 30 days**.

---

## 1. Cloudflare Stack by Stage

| Stage | Trigger | Cloudflare Features Used | External Services |
|---|---|---|---|
| **1. Prove demand** | Now | **Cloudflare Pages** (static site), **DNS**, **`_redirects`** (old WP URLs → `/`), **Email Routing** (free `events@independencesentinel.com` forwarding), **Web Analytics** | Rented newsletter platform (Buttondown / Beehiiv / Kit / Resend Broadcasts) sending from `mail.independencesentinel.com` |
| **2. Automate gathering** | 500 subs & 40%+ opens | **Workers + Cron Triggers** (nightly scraping), **D1** (events DB), **Queues** (dedupe), **Email Routing `onEmail` Worker** (ingest `events@` submissions), **Cloudflare Access** (human editor approval UI) | Rented newsletter platform (API draft creation) + LLM API |
| **3. Site** | ~1,000 subs | **Pages / Workers**, **D1** (`events`, `groups_and_clubs`, `directory_listings`), **R2** (photos/logos, zero egress) | Same |
| **4. Revenue** | ~2,500 subs | **Workers** (Stripe webhooks), **D1** (`sponsors`, `issue_sponsorships`, `featured_event_orders`), **Email Sending** (transactional receipts only) | Stripe + rented newsletter platform |
| **5. Student section** | 3–4 issues published | **D1** (`schools`, `student_contributors`, `student_features`), **Cloudflare Access** (teacher/principal sign-off without custom auth), **Email Sending** (approval alerts) | School contacts |

### Why NOT Cloudflare Email Sending for the Thursday Newsletter?
Cloudflare **Email Service** has two distinct parts:
1. **Cloudflare Email Routing (Free, unlimited)** — **Use this.** Ideal for receiving `events@independencesentinel.com` now and feeding inbound submissions directly into a Worker (`onEmail`) in Stage 2.
2. **Cloudflare Email Sending (Public Beta, Workers Paid $5/mo)** — **Transactional only.** Cloudflare's FAQ explicitly prohibits marketing/newsletter broadcasts on Email Sending, provides no open/click tracking (required to measure the Stage 1 **40%+ open rate** gate), has no subscriber/one-click unsubscribe management, and throttles new accounts with conservative daily quotas. Use it only for **transactional receipts and editor/teacher notifications** in Stages 2–5, and keep the Thursday broadcast on a dedicated newsletter platform sending from `mail.independencesentinel.com`.

---

## 2. Schema Mapping: Old Payload CMS (`main`) → New D1 Reference (`docs/schemas/stage-3-5.sql`)

### Stage 2 & 3 — Events & Community Groups
- **Carried from `src/payload/collections/Events.ts`:** `title`, `description`, `start_at`, `end_at`, `venue`, `address`, `organizer`, `submission_source`, `category`, `image_url`, `approved`, `featured`.
- **Added for the Dec 14 spec:**
  - `price_text` — resolves the Issue No. 1 gap (*"Add a price or 'free' to each pick once confirmed"*).
  - `editorial_opinion` — The Sentinel's one-line take.
  - `verified_by` & `verified_at` — enforces the promise *"every listing is checked by a person before it goes out."*
  - `source_url`, `source_id`, `dedupe_hash` — supports Stage 2 nightly collector/dedupe agents.
  - `is_paid_featured` — supports Stage 4 self-serve featured event listings without mixing them into organic editorial picks.
- **New table (`groups_and_clubs`):** Stage 3 explicitly sequences **events calendar → groups and clubs → business directory** (and explicitly **no jobs board**).

### Stage 3 — Business Directory
- **Carried from `src/payload/collections/DirectoryListings.ts`:** `name`, `category` (12 categories), `tier` (`verified` / `enhanced` / `sponsor`), `address`, `phone`, `website`, `description`, `hours`, `image_url`, `tagline`, `featured_sponsor`, `sponsor_start_date`, `sponsor_end_date`, `active`.
- **Adjusted:** Added `stripe_customer_id` / `verification_checked_at` for automated card-on-file verification, and kept `jobs` permanently out of scope.

### Stage 4 — Issue Sponsorships & Self-Serve Featured Events
- **Simplified from `src/payload/collections/Advertisers.ts` & `AdPlacements.ts`:**
  - Replaced the 6 display-ad slot types (`homepage_hero`, `sidebar`, `section_sponsor`, `sponsored_story`, `in_article`, etc.) with the Dec 14 model: **one `"presented_by"` sponsor per issue at a published price**, plus **self-serve featured event listings** (`featured_event_orders`).
  - Added `is_house_business` (e.g., The Sentinel Room) and `is_alcohol_business` (`0` or `1`) on `sponsors`, enforced by a SQLite trigger/check so **no alcohol sponsor can ever be attached to a student section slot**.

### Stage 5 — Student Journalism Pilot
- **Carried from `src/payload/collections/Schools.ts`, `Users.ts`, and `Articles.ts`:**
  - `schools` pre-seeded conceptually for the 4 Independence-area high schools, keeping `district` explicit (`Independence School District` for Truman, William Chrisman, Van Horn; `Fort Osage R-I School District` for Fort Osage).
  - `student_contributors` captures full public byline, school affiliation, and `graduation_year` (feeds **Stage 6** Truman Heartland Community Foundation scholarship tracking).
  - `student_features` keeps the streamlined approval states (`draft` → `submitted` → `returned` → `school_approved` → `published`), permanent public `slug` (for college/portfolio links), and `approver_role` (`teacher` | `principal` | `district_office`) so whichever sign-off policy each district chooses works cleanly.
  - Dropped unused Payload collections (`Obituaries`, `PublicNotices`, generic `Opinion` / daily news sections) and replaced custom user passwords with **Cloudflare Access**.

---

## 3. Applying Later on Cloudflare D1

When Stage 2 or Stage 3 triggers are met:

```bash
wrangler d1 create independence-sentinel
wrangler d1 execute independence-sentinel --file=./docs/schemas/stage-3-5.sql
```

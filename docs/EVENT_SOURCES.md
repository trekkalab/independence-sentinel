# Independence, Missouri — Event Sources & Website vs. Newsletter Playbook

This guide maps the best **verified local event sources** for Independence, Missouri and defines the two-tier editorial workflow:

- **Website Calendar (Comprehensive):** All verified local events — collected from trusted Independence sources + community submissions via `/submit` (human-approved after verification).
- **Thursday Newsletter (Curated Short List):** Only the **8–12 best weekend picks** hand-selected by the editor (`featured_in_issue = 1`), each with a one-line opinion from The Sentinel.

---

## Tier 1 — Primary Official Calendars (Highest Signal, Local-Only)

| # | Source | URL | What It Covers | Ingestion Method |
|---|---|---|---|---|
| 1 | **City of Independence Events** | `https://www.independencemo.gov/events` | City festivals, Parks & Rec programs (George Owens Nature Park, Roger T. Sermon Center), Mayor's events, civic calendar | Drupal HTML / structured listing (filter out routine board/commission meetings for the public weekend board) |
| 2 | **City of Independence Parks & Rec** | `https://www.independencemo.gov/government/city-departments/parks-rec/activities-and-programs/upcoming-programs-and-events` | Family programs, nature walks, seasonal trails, youth clubs | HTML / City Drupal calendar |
| 3 | **Visit Independence (Official CVB)** | `https://visitindependence.com/events/` | Tourism-grade events across Independence: mansions, arts, Cable Dahmer Arena, Uptown Market, seasonal festivals | JS-rendered listings (check underlying JSON endpoint / XHR feed in Stage 2) |
| 4 | **Independence Square Association** | `https://indepsquare.com/events/` | Downtown Square signature events (Living Windows, Sounds on the Square, Roots Music Festival, Pumpkin Glow, Farmers Market) | WordPress calendar (supports `.ics` / Add-to-Calendar feeds; check `/wp-json/tribe/events/v1/events`) |
| 5 | **City Open Data — Special Events Permits** | `https://apps.indepmo.org/Apps/OpenData/specialevents` | Permitted block parties, 5Ks, craft fairs, parades, neighborhood festivals (often appears here *weeks* before social media!) | Clean public HTML table / Open Data feed |

---

## Tier 2 — Anchor Venues, Arts, History & Libraries

| # | Source | URL | What It Covers | Ingestion Method |
|---|---|---|---|---|
| 6 | **Mid-Continent Public Library (MCPL)** | `https://www.mymcpl.org/events` (filter to **North Independence**, **South Independence**, and **Midwest Genealogy Center** branches) | Free family storytimes, teen D&D/board games, puzzle races, author talks, genealogy workshops | Structured event pages (`mymcpl.org/events/<id>/...`) |
| 7 | **Englewood Arts** | `https://www.englewoodarts.art/events-store` & `https://www.englewoodarts.art/exhibition` | 3rd Friday Artwalk, gallery openings, glass/ceramics/wood workshops, live performances | Squarespace JSON (`?format=json`) |
| 8 | **Puppetry Arts Institute** | `https://puppetryartsinstitute.org/` | Marionette shows, museum exhibits, puppet-making workshops on Winner Rd | WordPress HTML / RSS |
| 9 | **Cable Dahmer Arena** | `https://www.cabledahmerarena.com/events` | KC Mavericks hockey, KC Comets indoor soccer, concerts, comedy tours, family shows, free Santa Skate | Structured HTML event listing + detail pages |
| 10 | **Truman Presidential Library & Institute** | `https://www.trumanlibraryinstitute.org/tli-events/` | Special exhibitions, White Glove Wednesdays, author/historian lectures | WordPress HTML |
| 11 | **Bingham-Waggoner Estate** | `https://www.bwestate.net/events` | Holiday tours, Antique & Craft Fair, seasonal galas, family holiday events | Squarespace JSON (`?format=json`) |
| 12 | **Vaile Victorian Mansion** | `https://www.vailemansion.org/events` | Victorian Christmas tours, strawberry festival, heritage events | Wix public page (check monthly/seasonally) |
| 13 | **Independence Chamber of Commerce** | `https://www.ichamber.biz/` (GrowthZone / ChamberMaster calendar) | SantaCaliGon Days, Halloween Parade, ribbon cuttings, civic briefings | ChamberMaster public calendar / RSS |

---

## Tier 3 — Regional / Nearby Feeds (Filter Strictly to Independence & Immediate East Jackson County)

| # | Source | URL | Filter Rule |
|---|---|---|---|
| 14 | **Missouri Dept. of Conservation — Burr Oak Woods** | `https://mdc.mo.gov/events` | Filter strictly to **Burr Oak Woods Conservation Nature Center** (10 min from Independence) |
| 15 | **Jackson County Parks + Rec** | `https://www.jacksongov.org/` (`Events-directory`) | Filter to Independence / eastern Jackson County parks (Historic Truman Courthouse, Fleming Park, Missouri Town) |
| 16 | **Eventbrite — Independence, MO** | `https://www.eventbrite.com/d/mo--independence/events/` | Require physical venue address inside Independence ZIP codes (`64050–64058`) so KC-wide spam is dropped |
| 17 | **Independence School District (ISD) & Local High Schools** | `https://www.isdschools.org/education/district-calendars` | Truman, William Chrisman, Van Horn, and Fort Osage sports/arts — Stage 5 student section uses `Article` schema (never `Event` schema for school-premises minor events) |
| 18 | **Patch Independence Calendar & KC Parent** | `https://patch.com/missouri/independence-mo/calendar`, `https://kcparent.com/events/` | Secondary cross-check only — always trace back to the primary venue URL for verification |

---

## Tier 4 — Community Self-Submissions (`/submit`)

Anyone hosting an event in Independence can submit directly at `https://independencesentinel.com/submit`:

1. **Mandatory public verification link** (`https://...` checked by [`validatePublicUrl`](../stage-1/functions/lib/sanitize.js)).
2. **AI Input Sanitizer & Quarantine:** All fields pass through [`sanitizeText`](../stage-1/functions/lib/sanitize.js) and [`detectPromptInjection`](../stage-1/functions/lib/sanitize.js). Suspicious submissions are quarantined (`MANUAL ONLY`) and never touch Stage 2 AI.
3. **2-Step Email + SMS Verification (once Twilio A2P is live):** Submitter confirms both email and mobile phone via 6-digit codes before entering the approval queue.
4. **Two-Level Publishing Decision:**
   - **Approve for Website (`publish_to_site = 1`):** Publishes to the public Independence community calendar (`/events` and `/events/<slug>` in Stage 3) after a human checks the link, date, and venue.
   - **Promote in Newsletter (`featured_in_issue_id`):** Editor picks only **8–12 standout events** per week for Thursday's email and writes The Sentinel's one-line take.

---

## Recommended Ingestion Cadence (Stage 2 Automation)

1. **Nightly Cloudflare Cron Worker** fetches Tier 1 & Tier 2 feeds (preferring Squarespace `?format=json`, WordPress REST/iCal, and Open Data tables over heavy scraping).
2. **Deduplicate** by `(normalized_title, start_date, venue_slug)` so an event listed on both `visitindependence.com` and `indepsquare.com` merges into one canonical row while keeping both source URLs.
3. **Zero-Tool Extraction LLM** normalizes unstructured pages using [`wrapUntrustedForAI`](../stage-1/functions/lib/sanitize.js) and assigns one of our 8 reader preference categories (`arts-culture`, `food-markets`, `family`, `outdoors`, `community`, `music`, `history`, `schools`).
4. **Human Editor Triage (Wednesday Afternoon):**
   - Bulk-approve clean community & official events for the **website calendar**.
   - Star **8–12 picks** for **Thursday's newsletter**, verify price/time directly against the primary venue link, and add The Sentinel's opinion.
   - Apply SHAFT / content guardrails: keep the homepage/SMS-linked public flows clean and enforce the non-alcohol sponsor firewall on Stage 5 student sections.

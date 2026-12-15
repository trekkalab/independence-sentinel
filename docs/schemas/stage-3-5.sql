-- ============================================================================
-- The Independence Sentinel — Stage 2 to Stage 5 Reference Schema
-- Target: Cloudflare D1 (SQLite)
-- Derived from legacy Payload CMS collections on `main` + Dec 14, 2026 spec.
-- NOT deployed in Stage 1.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------------------
-- STAGE 2: Automated Gathering & Human Verification (Trigger: 500 subs, 40%+ opens)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS event_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,                      -- e.g. "City of Independence Holiday Guide"
  source_type TEXT NOT NULL CHECK (source_type IN ('rss', 'ics', 'html', 'email_inbound', 'manual')),
  url TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  last_fetched_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_number INTEGER NOT NULL UNIQUE,    -- No. 1, No. 2, ...
  edition_name TEXT NOT NULL DEFAULT 'Weekend edition',
  publish_date TEXT NOT NULL,              -- ISO date (Thursday), e.g. '2026-12-17'
  subject_line TEXT NOT NULL,
  preview_text TEXT NOT NULL,
  intro_letter TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'sent')),
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Evolves src/payload/collections/Events.ts
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  editorial_opinion TEXT,                  -- The Sentinel's one-line take
  start_at TEXT NOT NULL,                  -- ISO 8601 datetime
  end_at TEXT,
  time_display TEXT,                       -- Human display e.g. "Thu to Sat 10 a.m. to 4 p.m."
  day_bucket TEXT CHECK (day_bucket IN ('friday', 'saturday', 'sunday', 'all_weekend', 'other')),
  venue TEXT,
  address TEXT,
  organizer TEXT,
  price_text TEXT,                         -- Required before publish: e.g. "Free", "$12", "Tickets required"
  category TEXT CHECK (category IN (
    'government', 'business', 'community', 'schools',
    'arts-culture', 'sports', 'music', 'family'
  )),
  submission_source TEXT NOT NULL DEFAULT 'staff' CHECK (
    submission_source IN ('staff', 'community', 'agent', 'sponsor')
  ),
  source_id INTEGER REFERENCES event_sources(id) ON DELETE SET NULL,
  source_url TEXT,
  dedupe_hash TEXT UNIQUE,                 -- Prevents duplicate ingestion across nightly runs
  image_url TEXT,                          -- Cloudflare R2 key/URL (Stage 3+)

  -- Editorial & human verification guardrails
  verified_by TEXT,                        -- Named human checker (required before approval)
  verified_at TEXT,
  approved INTEGER NOT NULL DEFAULT 0,
  is_paid_featured INTEGER NOT NULL DEFAULT 0, -- Stage 4 self-serve featured event; never disguised as organic pick
  issue_id INTEGER REFERENCES issues(id) ON DELETE SET NULL,

  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),

  -- Enforce "every listing is checked by a person before it goes out"
  CHECK (approved = 0 OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_events_start_at ON events(start_at);
CREATE INDEX IF NOT EXISTS idx_events_issue_id ON events(issue_id);
CREATE INDEX IF NOT EXISTS idx_events_approved ON events(approved, start_at);

-- ----------------------------------------------------------------------------
-- STAGE 3: Public Site — Groups & Clubs + Business Directory (~1,000 subs)
-- Note: Explicitly NO jobs board per roadmap.
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS groups_and_clubs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,                  -- e.g. 'civic', 'hobby', 'youth', 'arts', 'outdoors', 'service'
  meeting_schedule TEXT,                   -- e.g. "1st & 3rd Saturdays at 9 a.m."
  location TEXT,
  contact_email TEXT,
  website TEXT,
  description TEXT,
  verified_by TEXT,
  verified_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Evolves src/payload/collections/DirectoryListings.ts
CREATE TABLE IF NOT EXISTS directory_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN (
    'dining', 'retail', 'professional', 'healthcare', 'home',
    'automotive', 'arts', 'nonprofit', 'religious',
    'government', 'education', 'other'
  )),
  tier TEXT NOT NULL DEFAULT 'verified' CHECK (tier IN ('verified', 'enhanced', 'sponsor')),
  address TEXT,
  phone TEXT,
  website TEXT,                            -- Enhanced & Sponsor
  description TEXT,                        -- Enhanced & Sponsor
  hours TEXT,                              -- Enhanced & Sponsor
  image_url TEXT,                          -- Cloudflare R2 URL (Enhanced photo / Sponsor logo)
  tagline TEXT,                            -- Sponsor only
  featured_sponsor INTEGER NOT NULL DEFAULT 0,
  sponsor_start_date TEXT,
  sponsor_end_date TEXT,
  stripe_customer_id TEXT,                 -- Card-on-file verification
  verification_checked_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_directory_active_tier ON directory_listings(active, tier, featured_sponsor);

-- ----------------------------------------------------------------------------
-- STAGE 4: Revenue — Issue Sponsors & Self-Serve Featured Events (~2,500 subs)
-- Evolves src/payload/collections/Advertisers.ts & AdPlacements.ts
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sponsors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  address TEXT,
  website TEXT,
  is_house_business INTEGER NOT NULL DEFAULT 0,    -- 1 for The Sentinel Room (triggers ownership disclosure)
  is_alcohol_business INTEGER NOT NULL DEFAULT 0,  -- 1 blocks assignment to student_section slots
  billing_status TEXT NOT NULL DEFAULT 'active' CHECK (billing_status IN ('active', 'pending', 'inactive')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One "presented by" sponsor per issue (plus optional separate non-alcohol student section sponsor)
CREATE TABLE IF NOT EXISTS issue_sponsorships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  sponsor_id INTEGER NOT NULL REFERENCES sponsors(id) ON DELETE RESTRICT,
  slot_type TEXT NOT NULL CHECK (slot_type IN ('main_presented_by', 'student_section')),
  offer_copy TEXT NOT NULL,
  disclosure_text TEXT NOT NULL,
  published_price_cents INTEGER NOT NULL DEFAULT 0,
  stripe_payment_intent_id TEXT,
  paid INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (issue_id, slot_type)             -- Strictly one sponsor per slot per issue
);

-- Enforce non-alcohol sponsor rule for the student section at the database level
CREATE TRIGGER IF NOT EXISTS trg_block_alcohol_student_sponsor_insert
BEFORE INSERT ON issue_sponsorships
WHEN NEW.slot_type = 'student_section'
BEGIN
  SELECT CASE
    WHEN (SELECT is_alcohol_business FROM sponsors WHERE id = NEW.sponsor_id) = 1
    THEN RAISE(ABORT, 'Alcohol businesses cannot sponsor the student section.')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_block_alcohol_student_sponsor_update
BEFORE UPDATE OF sponsor_id, slot_type ON issue_sponsorships
WHEN NEW.slot_type = 'student_section'
BEGIN
  SELECT CASE
    WHEN (SELECT is_alcohol_business FROM sponsors WHERE id = NEW.sponsor_id) = 1
    THEN RAISE(ABORT, 'Alcohol businesses cannot sponsor the student section.')
  END;
END;

-- Self-serve featured event listings (Stage 4)
CREATE TABLE IF NOT EXISTS featured_event_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  issue_id INTEGER REFERENCES issues(id) ON DELETE SET NULL,
  purchaser_email TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  stripe_checkout_session_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'refunded', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ----------------------------------------------------------------------------
-- STAGE 5: Student Section Pilot (Trigger: 3-4 issues published)
-- Evolves src/payload/collections/Schools.ts, Users.ts, and Articles.ts
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS schools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,               -- Truman, William Chrisman, Van Horn, Fort Osage
  district TEXT NOT NULL,                  -- Independence School District vs Fort Osage R-I School District
  pilot_status TEXT NOT NULL DEFAULT 'planned' CHECK (pilot_status IN ('planned', 'pilot', 'active', 'paused')),
  required_approver_role TEXT NOT NULL DEFAULT 'teacher' CHECK (
    required_approver_role IN ('teacher', 'principal', 'district_office')
  ),
  primary_contact_name TEXT,
  primary_contact_email TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS student_contributors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,                 -- Displayed in permanent public byline
  school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  graduation_year INTEGER,                 -- Used for Stage 6 scholarship eligibility tracking
  bio TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS student_features (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  headline TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,               -- Permanent public portfolio URL (/students/<slug>)
  deck TEXT,
  topic TEXT NOT NULL CHECK (topic IN ('sports', 'performance', 'arts', 'school_life')),
  body_markdown TEXT NOT NULL,
  student_id INTEGER NOT NULL REFERENCES student_contributors(id) ON DELETE RESTRICT,
  school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  issue_id INTEGER REFERENCES issues(id) ON DELETE SET NULL,

  -- School approval workflow (handled via Cloudflare Access, no custom passwords)
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'submitted', 'returned', 'school_approved', 'published', 'archived')
  ),
  approver_name TEXT,
  approver_email TEXT,
  approver_role TEXT CHECK (approver_role IN ('teacher', 'principal', 'district_office')),
  school_approved_at TEXT,

  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),

  -- Enforce school approval before publication
  CHECK (status != 'published' OR (approver_name IS NOT NULL AND school_approved_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_student_features_status ON student_features(status, published_at);
CREATE INDEX IF NOT EXISTS idx_student_features_school ON student_features(school_id);

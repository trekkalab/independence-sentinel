-- Migration 006: Site Publish Switches, Facebook Auto-Publish, Groups & Business Directories,
-- and Stripe Issue Sponsorships + Self-Serve Featured Event Orders.

-- 1. Site-wide feature switches & pricing settings
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO site_settings (key, value) VALUES
  ('publish_groups_directory', '0'),
  ('publish_business_directory', '0'),
  ('publish_advertise', '1'),
  ('facebook_auto_publish', '0'),
  ('facebook_skip_alcohol', '1'),
  ('issue_sponsor_price_cents', '15000'),
  ('featured_event_price_cents', '3500');

-- 2. Track paid-featured flag and Facebook publish status on events, plus city preferences on subscribers
ALTER TABLE events ADD COLUMN is_paid_featured INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN fb_post_id TEXT;
ALTER TABLE events ADD COLUMN fb_posted_at TEXT;
ALTER TABLE subscribers ADD COLUMN cities_json TEXT;

-- 3. Social publishing audit log (Facebook Page & future channels)
CREATE TABLE IF NOT EXISTS social_posts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL DEFAULT 'facebook',
  event_id TEXT,
  external_post_id TEXT,
  message TEXT NOT NULL,
  link_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('posted', 'failed')),
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_social_posts_event ON social_posts(event_id, platform);
CREATE INDEX IF NOT EXISTS idx_social_posts_created ON social_posts(created_at DESC);

-- 4. Community Groups & Clubs Directory (Stage 3 — gated by publish_groups_directory)
CREATE TABLE IF NOT EXISTS groups_and_clubs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'civic' CHECK (
    category IN ('civic', 'hobby', 'youth', 'arts', 'outdoors', 'service', 'sports', 'faith', 'business')
  ),
  city TEXT NOT NULL DEFAULT 'Independence',
  meeting_schedule TEXT,
  location TEXT,
  contact_email TEXT,
  website TEXT,
  description TEXT,
  image_url TEXT,
  verified_by TEXT,
  verified_at TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_groups_active ON groups_and_clubs(active, category, city);

-- Starter local groups (invisible to public until publish_groups_directory is switched ON in /editor)
INSERT OR IGNORE INTO groups_and_clubs
  (id, name, slug, category, city, meeting_schedule, location, website, description, verified_by, verified_at, active)
VALUES
  ('grp-01', 'Englewood Arts District', 'englewood-arts-district', 'arts', 'Independence', '3rd Fridays · 6:00 p.m. Artwalk', 'Winner Rd, Englewood, Independence, MO', 'https://www.englewoodarts.art/', 'Independent galleries, working studios, theater performances, and monthly 3rd Friday artwalks in historic Englewood.', 'editorial-seed', '2026-12-15T00:00:00Z', 1),
  ('grp-02', 'Jackson County Historical Society', 'jackson-county-historical-society', 'civic', 'Independence', 'Year-round tours & archives', '1859 Jail Museum, 217 N Main St, Independence, MO', 'https://www.jchs.org/', 'Preserving Eastern Jackson County history through the 1859 Jail Museum, archives, lectures, and community heritage programs.', 'editorial-seed', '2026-12-15T00:00:00Z', 1),
  ('grp-03', 'Friends of George Owens Nature Park', 'friends-of-george-owens-nature-park', 'outdoors', 'Independence', 'Seasonal walks & volunteer days', '1601 S Speck Rd, Independence, MO', 'https://www.independencemo.gov/parks', 'Community conservationists, hikers, and families supporting trails, wildlife programs, and youth outdoor classes.', 'editorial-seed', '2026-12-15T00:00:00Z', 1);

-- 5. Local Business Directory (Stage 3 — gated by publish_business_directory; NO jobs board)
CREATE TABLE IF NOT EXISTS directory_listings (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'other' CHECK (
    category IN (
      'dining', 'retail', 'professional', 'healthcare', 'home',
      'automotive', 'arts', 'nonprofit', 'religious',
      'government', 'education', 'other'
    )
  ),
  city TEXT NOT NULL DEFAULT 'Independence',
  tier TEXT NOT NULL DEFAULT 'verified' CHECK (tier IN ('verified', 'enhanced', 'sponsor')),
  address TEXT,
  phone TEXT,
  website TEXT,
  description TEXT,
  hours TEXT,
  image_url TEXT,
  tagline TEXT,
  featured_sponsor INTEGER NOT NULL DEFAULT 0 CHECK (featured_sponsor IN (0, 1)),
  sponsor_start_date TEXT,
  sponsor_end_date TEXT,
  is_alcohol_business INTEGER NOT NULL DEFAULT 0 CHECK (is_alcohol_business IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_directory_active_tier ON directory_listings(active, featured_sponsor DESC, tier, city);

-- Starter directory listing (invisible to public until publish_business_directory is switched ON in /editor)
INSERT OR IGNORE INTO directory_listings
  (id, name, slug, category, city, tier, address, website, description, image_url, tagline, featured_sponsor, active)
VALUES
  ('dir-01', 'Three Trails Lofts', 'three-trails-lofts', 'other', 'Independence', 'sponsor', '208 1/2 W Lexington Ave, Independence, MO 64050', 'https://threetrailslofts.com', 'Fully furnished historic lofts right on Independence Square, steps from 20+ restaurants, local shops, and the Truman Library.', '/images/sponsors/three-trails-lofts.webp', 'Stay right on Historic Independence Square — book direct and save 10-15%.', 1, 1);

-- 6. Stripe-Powered Issue Sponsorships ("Presented by" — strictly 1 active sponsor per Thursday issue slot)
CREATE TABLE IF NOT EXISTS issue_sponsorships (
  id TEXT PRIMARY KEY,
  issue_date TEXT NOT NULL,                -- ISO Thursday date YYYY-MM-DD
  slot_type TEXT NOT NULL DEFAULT 'main_presented_by' CHECK (slot_type IN ('main_presented_by', 'student_section')),
  business_name TEXT NOT NULL,
  contact_name TEXT,
  contact_email TEXT NOT NULL,
  contact_phone TEXT,
  website TEXT NOT NULL,
  address TEXT,
  offer_copy TEXT NOT NULL,
  image_url TEXT,
  disclosure_text TEXT,
  is_house_business INTEGER NOT NULL DEFAULT 0 CHECK (is_house_business IN (0, 1)),
  is_alcohol_business INTEGER NOT NULL DEFAULT 0 CHECK (is_alcohol_business IN (0, 1)),
  amount_cents INTEGER NOT NULL DEFAULT 0,
  stripe_checkout_session_id TEXT UNIQUE,
  stripe_payment_intent_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'comped', 'cancelled', 'refunded')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_issue_sponsorships_active_slot
  ON issue_sponsorships(issue_date, slot_type)
  WHERE status IN ('paid', 'comped');
CREATE INDEX IF NOT EXISTS idx_issue_sponsorships_date ON issue_sponsorships(issue_date ASC);

-- Enforce non-alcohol sponsor rule for future student section slots at the database level
CREATE TRIGGER IF NOT EXISTS trg_block_alcohol_student_sponsor_insert
BEFORE INSERT ON issue_sponsorships
WHEN NEW.slot_type = 'student_section' AND NEW.is_alcohol_business = 1
BEGIN
  SELECT RAISE(ABORT, 'Alcohol businesses cannot sponsor the student section.');
END;

CREATE TRIGGER IF NOT EXISTS trg_block_alcohol_student_sponsor_update
BEFORE UPDATE OF slot_type, is_alcohol_business ON issue_sponsorships
WHEN NEW.slot_type = 'student_section' AND NEW.is_alcohol_business = 1
BEGIN
  SELECT RAISE(ABORT, 'Alcohol businesses cannot sponsor the student section.');
END;

-- 7. Stripe-Powered Self-Serve Featured Event Orders
CREATE TABLE IF NOT EXISTS featured_event_orders (
  id TEXT PRIMARY KEY,
  event_id TEXT,
  title TEXT NOT NULL,
  start_date TEXT NOT NULL,
  date_display TEXT NOT NULL,
  venue TEXT NOT NULL,
  price TEXT NOT NULL DEFAULT 'Check venue',
  category_slug TEXT NOT NULL DEFAULT 'community',
  verify_url TEXT NOT NULL,
  image_url TEXT,
  description TEXT,
  purchaser_name TEXT,
  purchaser_email TEXT NOT NULL,
  purchaser_phone TEXT,
  age_restricted INTEGER NOT NULL DEFAULT 0 CHECK (age_restricted IN (0, 1)),
  amount_cents INTEGER NOT NULL DEFAULT 3500,
  stripe_checkout_session_id TEXT UNIQUE,
  stripe_payment_intent_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'approved', 'refunded', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_featured_orders_status ON featured_event_orders(status, created_at DESC);

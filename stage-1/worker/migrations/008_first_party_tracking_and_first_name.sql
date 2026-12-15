-- Migration 008: Optional First Name for personal email greetings +
-- First-Party Interest Tracking & Advertiser Audience Intelligence

-- 1. Optional First Name & Privacy Opt-Out on Subscribers
ALTER TABLE subscribers ADD COLUMN first_name TEXT;
ALTER TABLE subscribers ADD COLUMN tracking_opt_out INTEGER NOT NULL DEFAULT 0;

-- 2. First-Party Engagement Events (site views, filters, bookmarks, outbound & sponsor clicks, email clicks)
CREATE TABLE IF NOT EXISTS first_party_events (
  id TEXT PRIMARY KEY,
  visitor_id TEXT NOT NULL,                  -- First-party anonymous browser ID or hashed subscriber ID
  subscriber_id INTEGER,                     -- Optional link to subscribers.id (never exposed to advertisers)
  event_type TEXT NOT NULL,                  -- event_view, event_save, filter_change, outbound_click, sponsor_click, email_click, email_sponsor_click
  entity_slug TEXT,                          -- Event slug, sponsor slug/name, or issue slug
  category_slug TEXT,                        -- arts-culture, food-markets, family, outdoors, community, music, history, schools, sponsor
  city TEXT,                                 -- independence, blue-springs, lees-summit, sugar-creek, grain-valley, raytown, oak-grove
  age_restricted INTEGER NOT NULL DEFAULT 0, -- 1 for 21+ spirits/nightlife engagement
  meta_json TEXT,                            -- Optional compact JSON (label, issue, free_only)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fpe_created ON first_party_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fpe_type_created ON first_party_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fpe_cat_created ON first_party_events(category_slug, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fpe_city_created ON first_party_events(city, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fpe_visitor ON first_party_events(visitor_id, created_at DESC);

-- 3. Per-Subscriber Aggregated Interest Affinity Scores (powers Advertiser Audience Segments)
CREATE TABLE IF NOT EXISTS subscriber_interests (
  subscriber_id INTEGER NOT NULL,
  dimension TEXT NOT NULL CHECK (dimension IN ('category', 'city', 'segment')),
  value TEXT NOT NULL,                       -- e.g. 'family', 'music', 'independence', '21_plus', 'free_events', 'sponsor_engaged'
  score INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (subscriber_id, dimension, value)
);
CREATE INDEX IF NOT EXISTS idx_sub_interests_dim_val ON subscriber_interests(dimension, value, score DESC);

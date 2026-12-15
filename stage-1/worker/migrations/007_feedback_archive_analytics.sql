-- Migration 007: Past Editions Archive, 1-Click Reader Poll Feedback,
-- and Unified Analytics Imports (Google Search Console + GA4 + Clarity)
-- powering automatic editorial & sponsorship optimization.

-- 1. Permanent Web Archive of Published Thursday Editions (/issues & /issues/<slug>)
CREATE TABLE IF NOT EXISTS published_issues (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  issue_number INTEGER NOT NULL,
  vol_label TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  subject TEXT NOT NULL,
  preview_text TEXT,
  intro_note TEXT,
  weather_line TEXT,
  html_body TEXT NOT NULL,
  events_json TEXT,                        -- JSON snapshot of featured events (title, slug, category, city)
  sponsor_name TEXT,
  recipient_count INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_published_issues_num ON published_issues(issue_number DESC);

-- 2. 1-Click Reader Poll Feedback ("How was this week's edition?")
CREATE TABLE IF NOT EXISTS issue_feedback (
  id TEXT PRIMARY KEY,
  issue_slug TEXT NOT NULL,
  voter_hash TEXT NOT NULL,                -- SHA-256 of subscriber token or IP+UA (dedupes double clicks)
  rating TEXT NOT NULL CHECK (rating IN ('spot_on', 'good', 'too_quiet')),
  cities_json TEXT,                        -- Voter's chosen cities at time of vote (if known)
  categories_json TEXT,                    -- Voter's chosen categories at time of vote (if known)
  comment TEXT,                            -- Optional short reader note from thank-you page
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (issue_slug, voter_hash)
);
CREATE INDEX IF NOT EXISTS idx_issue_feedback_slug ON issue_feedback(issue_slug, rating);

-- 3. Unified External Analytics Snapshots (Google Search Console, GA4, Microsoft Clarity)
CREATE TABLE IF NOT EXISTS analytics_snapshots (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('gsc', 'ga4', 'clarity')),
  period_label TEXT NOT NULL,              -- e.g. 'Last 28 days (2026-11-17 to 2026-12-15)'
  summary_json TEXT NOT NULL,              -- Totals: clicks, impressions, ctr, avgPosition, sessions, engagementRate, etc.
  top_queries_json TEXT,                   -- Top search queries (GSC)
  top_pages_json TEXT,                     -- Top landing/event pages (GSC / GA4 / Clarity)
  notes TEXT,
  imported_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_analytics_source_date ON analytics_snapshots(source, created_at DESC);

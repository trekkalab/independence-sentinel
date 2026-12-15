-- ============================================================================
-- The Independence Sentinel — Stage 1 Postmark + D1 Schema
-- Stream: IndependenceSentinelBroadcast
-- Tracks subscribers, 1-click unsubscribes, issue sends, and Postmark webhooks
-- (for the Stage 1 target: 500 local subscribers & 40%+ unique opens).
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'unsubscribed', 'bounced', 'complained')
  ),
  source TEXT NOT NULL DEFAULT 'web',          -- e.g. 'qr_lofts', 'join_page', 'web', 'import', 'preferences'
  unsubscribe_token TEXT NOT NULL UNIQUE,
  preferences_json TEXT,                       -- JSON array of enabled event category slugs
  sms_phone TEXT,                              -- Optional mobile number for weekly SMS alerts
  sms_newsletter_opt_in INTEGER NOT NULL DEFAULT 0 CHECK (sms_newsletter_opt_in IN (0, 1)),
  sms_opted_in_at TEXT,
  subscribed_at TEXT NOT NULL DEFAULT (datetime('now')),
  unsubscribed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_subscribers_status ON subscribers(status);
CREATE INDEX IF NOT EXISTS idx_subscribers_sms ON subscribers(sms_newsletter_opt_in, status);

-- Short-lived hashed 6-digit verification codes for /submit (Email via Postmark + SMS via Twilio)
CREATE TABLE IF NOT EXISTS verification_codes (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
  destination TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_verification_lookup ON verification_codes(channel, destination, expires_at DESC);

CREATE TABLE IF NOT EXISTS issue_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_slug TEXT NOT NULL UNIQUE,             -- e.g. 'issue-001'
  subject TEXT NOT NULL,
  message_stream TEXT NOT NULL DEFAULT 'broadcast',
  recipient_count INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS postmark_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL,
  issue_slug TEXT,                             -- Matched via Postmark Tag (e.g. 'issue-001')
  recipient TEXT NOT NULL COLLATE NOCASE,
  record_type TEXT NOT NULL CHECK (
    record_type IN ('Delivery', 'Open', 'Click', 'Bounce', 'SpamComplaint', 'SubscriptionChange')
  ),
  is_first_open INTEGER DEFAULT 0,
  raw_json TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pm_events_issue_type ON postmark_events(issue_slug, record_type, recipient);
CREATE INDEX IF NOT EXISTS idx_pm_events_message_id ON postmark_events(message_id);

CREATE TABLE IF NOT EXISTS inbound_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL UNIQUE,
  from_email TEXT NOT NULL COLLATE NOCASE,
  from_name TEXT,
  to_email TEXT NOT NULL COLLATE NOCASE,
  subject TEXT,
  text_body TEXT,
  stripped_reply TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed', 'archived', 'spam', 'quarantined')),
  ai_flags TEXT,                               -- JSON array of matched prompt-injection rule IDs (skip AI when non-null)
  raw_json TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_inbound_status ON inbound_submissions(status, received_at DESC);

CREATE TABLE IF NOT EXISTS event_submissions (
  id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  date_time TEXT NOT NULL,
  venue TEXT NOT NULL,
  price TEXT NOT NULL,
  verify_url TEXT NOT NULL,
  description TEXT,
  submitter_name TEXT NOT NULL,
  submitter_email TEXT NOT NULL COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'quarantined')),
  ai_flags TEXT,                               -- JSON array of matched prompt-injection rule IDs (skip AI when non-null)
  reviewed_by TEXT,
  reviewed_at TEXT,
  submitted_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_event_submissions_status ON event_submissions(status, submitted_at DESC);

-- Community events board (open website calendar + curated Thursday newsletter picks)
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  start_date TEXT NOT NULL,                    -- ISO date YYYY-MM-DD (used for sorting & deduping)
  date_display TEXT NOT NULL,                  -- Human-readable time window, e.g. 'Fri, Dec 18 · 6 p.m.'
  venue TEXT NOT NULL,
  price TEXT NOT NULL DEFAULT 'Check venue',
  category_slug TEXT NOT NULL DEFAULT 'community' CHECK (
    category_slug IN ('arts-culture', 'food-markets', 'family', 'outdoors', 'community', 'music', 'history', 'schools')
  ),
  verify_url TEXT NOT NULL,
  image_url TEXT,                              -- Event photo imported from the source website (or /images/events/*.webp)
  description TEXT,
  sentinel_take TEXT,                          -- Editor's one-line opinion (used when featured in Thursday's newsletter)
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (
    source_type IN ('manual', 'submission', 'scraper')
  ),
  source_name TEXT,                            -- e.g. 'City of Independence', 'Englewood Arts', 'Community Submission'
  dedupe_key TEXT UNIQUE,                      -- normalized_title|start_date for nightly scraper deduping
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'quarantined')
  ),
  publish_to_site INTEGER NOT NULL DEFAULT 0 CHECK (publish_to_site IN (0, 1)),
  featured_in_newsletter INTEGER NOT NULL DEFAULT 0 CHECK (featured_in_newsletter IN (0, 1)),
  age_restricted INTEGER NOT NULL DEFAULT 0 CHECK (age_restricted IN (0, 1)),
  ai_flags TEXT,                               -- JSON array of matched prompt-injection rule IDs
  verified_by TEXT,
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (status != 'approved' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_events_public ON events(status, publish_to_site, start_date ASC);
CREATE INDEX IF NOT EXISTS idx_events_newsletter ON events(featured_in_newsletter, start_date ASC);
CREATE INDEX IF NOT EXISTS idx_events_category ON events(category_slug, start_date ASC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'reader' CHECK (role IN ('reader', 'editor')),
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_role ON push_subscriptions(role);

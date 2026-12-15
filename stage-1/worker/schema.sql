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

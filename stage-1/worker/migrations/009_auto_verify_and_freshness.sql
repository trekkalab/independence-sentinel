-- Migration 009: Sanitized Auto-Verify & Auto-Publish Gate + Tiered Published-Event Freshness Checker

ALTER TABLE events ADD COLUMN verification_status TEXT;        -- verified, needs_review, quarantined, unverified
ALTER TABLE events ADD COLUMN verification_confidence INTEGER; -- 0..100
ALTER TABLE events ADD COLUMN verification_notes TEXT;
ALTER TABLE events ADD COLUMN auto_published INTEGER NOT NULL DEFAULT 0;

ALTER TABLE events ADD COLUMN last_freshness_check_at TEXT;
ALTER TABLE events ADD COLUMN freshness_status TEXT;           -- ok, canceled, sold_out, broken_link, changed
ALTER TABLE events ADD COLUMN freshness_notes TEXT;

CREATE INDEX IF NOT EXISTS idx_events_freshness
  ON events(status, publish_to_site, start_date, last_freshness_check_at);

CREATE INDEX IF NOT EXISTS idx_events_verification
  ON events(status, verification_status, created_at DESC);

INSERT OR IGNORE INTO site_settings (key, value) VALUES ('auto_verify_publish', '0');
INSERT OR IGNORE INTO site_settings (key, value) VALUES ('auto_freshness_check', '1');

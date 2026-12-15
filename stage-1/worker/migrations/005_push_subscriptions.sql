-- ============================================================================
-- Migration 005: Web Push Notification Subscriptions (PWA + Editor Alerts)
-- Stores browser PushSubscription endpoints (P-256 ECDH + auth secret) with role:
--   'reader' -> public readers opting into weekly edition / local alerts
--   'editor' -> authenticated editor devices alerted when new events are gathered
-- ============================================================================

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

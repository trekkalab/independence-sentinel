-- Migration 004: Add 21+ age_restricted flag for alcohol-related events (Trekka Summit Step 126)
ALTER TABLE events ADD COLUMN age_restricted INTEGER NOT NULL DEFAULT 0 CHECK (age_restricted IN (0, 1));

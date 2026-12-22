-- Automatic sending is a per-mailbox opt-in and is disabled for every existing installation.
CREATE TABLE IF NOT EXISTS sending_automation_settings (
  id TEXT PRIMARY KEY CHECK (id = 'primary'),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  allowed_recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_categories JSONB NOT NULL DEFAULT '["personal","work","academic"]'::jsonb,
  daily_limit INTEGER NOT NULL DEFAULT 5 CHECK (daily_limit BETWEEN 1 AND 20),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sending_automation_recipients_array CHECK (jsonb_typeof(allowed_recipients) = 'array'),
  CONSTRAINT sending_automation_categories_array CHECK (jsonb_typeof(allowed_categories) = 'array')
);

INSERT INTO sending_automation_settings (id)
VALUES ('primary')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE proposed_drafts
  ADD COLUMN IF NOT EXISTS gmail_sent_message_id TEXT;
ALTER TABLE proposed_drafts
  ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;

ALTER TABLE proposed_drafts DROP CONSTRAINT IF EXISTS proposed_drafts_status_check;
ALTER TABLE proposed_drafts ADD CONSTRAINT proposed_drafts_status_check
  CHECK (status IN (
    'pending','creating','created_in_gmail','rejected','failed','superseded',
    'sending','sent_automatically','send_failed'
  ));

CREATE INDEX IF NOT EXISTS proposed_drafts_sent_at_idx
  ON proposed_drafts (sent_at DESC)
  WHERE status = 'sent_automatically';
CREATE INDEX IF NOT EXISTS proposed_drafts_sending_stale_idx
  ON proposed_drafts (updated_at)
  WHERE status = 'sending';

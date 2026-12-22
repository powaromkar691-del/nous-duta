CREATE TABLE IF NOT EXISTS oauth_connections (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  encrypted_tokens TEXT NOT NULL,
  history_id TEXT,
  sync_start_history_id TEXT,
  sync_after_date TEXT,
  full_sync_page_token TEXT,
  initial_sync_complete BOOLEAN NOT NULL DEFAULT FALSE,
  last_synced_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE oauth_connections ADD COLUMN IF NOT EXISTS sync_after_date TEXT;

CREATE TABLE IF NOT EXISTS emails (
  gmail_message_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  from_name TEXT,
  from_email TEXT,
  to_email TEXT,
  subject TEXT NOT NULL DEFAULT '(no subject)',
  message_id_header TEXT,
  references_header TEXT,
  received_at TIMESTAMPTZ,
  label_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_inbound BOOLEAN NOT NULL DEFAULT TRUE,
  encrypted_content TEXT,
  encrypted_analysis TEXT,
  category TEXT,
  priority TEXT,
  requires_reply BOOLEAN NOT NULL DEFAULT FALSE,
  is_bounce BOOLEAN NOT NULL DEFAULT FALSE,
  analyzed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS emails_received_at_idx ON emails(received_at DESC);
CREATE INDEX IF NOT EXISTS emails_priority_idx ON emails(priority);
CREATE INDEX IF NOT EXISTS emails_analyzed_at_idx ON emails(analyzed_at);

CREATE TABLE IF NOT EXISTS proposed_drafts (
  id UUID PRIMARY KEY,
  original_message_id TEXT NOT NULL UNIQUE REFERENCES emails(gmail_message_id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  encrypted_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','creating','created_in_gmail','rejected','failed','superseded')),
  gmail_draft_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE proposed_drafts DROP CONSTRAINT IF EXISTS proposed_drafts_status_check;
ALTER TABLE proposed_drafts ADD CONSTRAINT proposed_drafts_status_check CHECK (status IN ('pending','creating','created_in_gmail','rejected','failed','superseded'));
CREATE INDEX IF NOT EXISTS proposed_drafts_status_idx ON proposed_drafts(status, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_runs (
  id UUID PRIMARY KEY,
  trigger_type TEXT NOT NULL DEFAULT 'scheduled',
  status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed','skipped')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  synced_count INTEGER NOT NULL DEFAULT 0,
  analyzed_count INTEGER NOT NULL DEFAULT 0,
  drafts_created INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS agent_runs_started_idx ON agent_runs(started_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);

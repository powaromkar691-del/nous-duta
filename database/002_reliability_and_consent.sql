ALTER TABLE emails ADD COLUMN IF NOT EXISTS reply_to_email TEXT;
CREATE INDEX IF NOT EXISTS emails_thread_received_idx ON emails(thread_id, received_at DESC);
CREATE INDEX IF NOT EXISTS emails_reply_queue_idx ON emails(requires_reply, received_at DESC) WHERE requires_reply = TRUE;

ALTER TABLE agent_runs DROP CONSTRAINT IF EXISTS agent_runs_status_check;
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_status_check
  CHECK (status IN ('running','succeeded','partial','failed','skipped'));

CREATE TABLE IF NOT EXISTS ai_processing_consents (
  id TEXT PRIMARY KEY CHECK (id = 'primary'),
  accepted_at TIMESTAMPTZ,
  policy_version TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO ai_processing_consents (id, accepted_at, policy_version)
VALUES ('primary', NULL, NULL)
ON CONFLICT (id) DO NOTHING;

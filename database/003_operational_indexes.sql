-- Query-path indexes for mailbox triage, audit review, and interrupted-run recovery.
CREATE INDEX IF NOT EXISTS emails_unanalyzed_received_idx
  ON emails (received_at DESC)
  WHERE analyzed_at IS NULL;

CREATE INDEX IF NOT EXISTS emails_label_ids_gin_idx
  ON emails USING GIN (label_ids);

CREATE INDEX IF NOT EXISTS agent_runs_status_started_idx
  ON agent_runs (status, started_at DESC);

CREATE INDEX IF NOT EXISTS agent_runs_running_since_idx
  ON agent_runs (started_at)
  WHERE status = 'running';

CREATE INDEX IF NOT EXISTS proposed_drafts_pending_created_idx
  ON proposed_drafts (created_at DESC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS audit_logs_action_created_idx
  ON audit_logs (action, created_at DESC);

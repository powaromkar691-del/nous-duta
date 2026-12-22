ALTER TABLE emails
  ADD COLUMN IF NOT EXISTS analysis_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE emails
  ADD COLUMN IF NOT EXISTS analysis_state TEXT NOT NULL DEFAULT 'pending';

ALTER TABLE emails
  ADD COLUMN IF NOT EXISTS next_analysis_at TIMESTAMPTZ;

ALTER TABLE emails
  ADD COLUMN IF NOT EXISTS last_analysis_error TEXT;

ALTER TABLE emails DROP CONSTRAINT IF EXISTS emails_analysis_attempts_check;
ALTER TABLE emails ADD CONSTRAINT emails_analysis_attempts_check
  CHECK (analysis_attempts >= 0);

ALTER TABLE emails DROP CONSTRAINT IF EXISTS emails_analysis_state_check;
ALTER TABLE emails ADD CONSTRAINT emails_analysis_state_check
  CHECK (analysis_state IN ('pending','retrying','completed','failed'));

UPDATE emails
SET analysis_state='completed'
WHERE analyzed_at IS NOT NULL AND analysis_state <> 'completed';

CREATE INDEX IF NOT EXISTS emails_analysis_retry_idx
  ON emails (next_analysis_at, received_at ASC)
  WHERE analyzed_at IS NULL AND analysis_state IN ('pending','retrying');

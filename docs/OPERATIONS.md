# Operations and recovery runbook

This runbook covers the controls that can be verified from the repository and the procedures that must be completed in the hosting and provider accounts. Do not treat a green CI run as proof of a healthy live Gmail integration.

## Runtime checks

- `GET /health` is a liveness endpoint. It confirms that the Node process can answer.
- `GET /ready` is a readiness endpoint. It confirms PostgreSQL is reachable and all required migrations (001–005) have been applied.
- Authenticated `GET /api/health-detail` reports Gmail connection state, initial-sync completion, most recent agent run, analysis queue depth, pending draft count, scheduler attestation, automatic-send policy state and queue counts.
- A failed readiness check should not be worked around by disabling the health check. Inspect the migration or database issue.

## Daily schedule

The intended schedule is 09:00 Asia/Kolkata, equivalent to 03:30 UTC (`30 3 * * *`). The cloud cron is independent of the user's computer and browser.

`SCHEDULED_JOB_ENABLED` is a dashboard attestation flag. It defaults to false so the UI does not claim that a schedule is operational merely because the application is running in production. Set it to true only after the cron service is deployed, enabled, and a controlled run has succeeded. It does not create, start, or stop the scheduler.

## Analysis retry and dead-letter handling

Individual email analysis failures are retried after 5, 10, 20, and 40 minutes (bounded exponential backoff). After five unsuccessful attempts, the email is moved to the `failed` analysis state and excluded from automatic queue selection so a poison message cannot starve other mail. The Email Intelligence page marks the item as failed and offers a manual retry action. That action resets the attempt counter and queues the message again; fix the provider/configuration problem before using it. Retry state is recorded in the `emails` table, while run-level partial/failure details are recorded in `agent_runs`.

## Failure notifications

Set optional `OPS_WEBHOOK_URL` to a trusted HTTPS endpoint that accepts JSON POST requests. The service sends alerts for failed and partial runs. Payloads contain the application name, event name, timestamp, run ID, counts, and error class only. Email bodies, subjects, addresses, OAuth tokens, and AI responses are never included.

The notification is best-effort and has a five-second timeout. The database run record and service logs remain the system of record. A webhook failure does not fail the Gmail run.

## Data export and deletion

In Settings:

- **Export my data** streams a JSON export containing mailbox metadata, decrypted stored message content and analysis, proposed drafts, automatic-send settings and sent-message metadata, execution history, consent metadata, and audit records. OAuth tokens, session cookies, and encryption keys are excluded.
- **Delete all NousDūta data** requires the workspace password and exact phrase `DELETE_MY_DATA`. It attempts Google OAuth token revocation, deletes local mailbox data, draft proposals, OAuth tokens, run history, consent records, automatic-send settings, and sessions, then retains one minimal deletion audit event.

Deletion does not remove messages or Gmail drafts from the user's Google account. If Google revocation cannot be confirmed, the user must revoke access in Google Account security settings. Data already copied to provider monitoring systems or external database backups follows those providers' own lifecycle and retention policies.

There is no automatic expiry of stored mailbox content in the current release. The user-initiated deletion flow is the supported application-level erasure control.

## PostgreSQL backups and restore

Backups are not configured by this repository, and the Render Blueprint is intentionally left unchanged. The available managed backup, point-in-time recovery, retention, and restore features depend on the selected database plan and current Render account settings. Verify these in the Render Dashboard before production use; do not assume a backup exists.

Minimum operational standard:

1. Confirm the database plan's backup/PITR coverage, retention, and restore procedure.
2. Before schema changes or encryption-key rotation, take a fresh database backup.
3. Store backups outside the application database, encrypted at rest, with restricted access and a documented retention period.
4. Restore a backup into a separate, isolated database on a recurring schedule and verify row counts, migrations, and application decryption.
5. Record the restore date, source backup, operator, and result.

For a controlled manual backup using PostgreSQL client tools, use an approved secure machine with a trusted database connection string:

```bash
pg_dump --format=custom --no-owner --no-acl --file=nousduta-backup.dump "$DATABASE_URL"
pg_restore --list nousduta-backup.dump
```

Encrypt the resulting file before placing it in external storage. For example, with age:

```bash
age -r "$BACKUP_AGE_RECIPIENT" -o nousduta-backup.dump.age nousduta-backup.dump
```

A restore must target a newly created, isolated database, never the live production database:

```bash
pg_restore --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL" nousduta-backup.dump
```

Do not use `--clean` against a production target. Remove temporary plaintext backups after verifying the encrypted copy. Keep backup encryption keys separate from application secrets.

## Encryption-key rotation

The API now includes a transactional AES-256-GCM re-encryption utility:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Use that output as `TOKEN_ENCRYPTION_KEY_NEXT`, while `TOKEN_ENCRYPTION_KEY` remains the current key. Take and verify a backup first. Stop the web service and cron worker so no process can write using the old key during rotation. From the repository root, with the production database connection and both keys supplied securely:

```bash
npm ci
npm run db:rotate-key
```

The command re-encrypts stored OAuth credentials, email bodies, analyses, and proposed drafts in one PostgreSQL transaction. If any record fails, the transaction rolls back. It prints counts, never plaintext or key material.

After successful rotation, update `TOKEN_ENCRYPTION_KEY` to the new value on every service that accesses the database before starting any application process. Remove `TOKEN_ENCRYPTION_KEY_NEXT` after verification. If services are restarted with the old key after a successful rotation, encrypted records will no longer be readable.

## Incident response

- **Unexpected AI output or undesired automatic replies:** disable automatic replies in Settings immediately. For a full stop, revoke AI-processing consent; this also disables automatic sending and blocks future AI processing/draft approval.
- **Suspected Google token compromise:** use the local data deletion action or revoke the app in Google Account security settings; inspect OAuth connection and audit records.
- **Unexpected draft:** reject it in the dashboard and inspect the source email/thread before reconnecting.
- **Ambiguous automatic-send outcome:** open Draft approvals, inspect Gmail Sent for the exact recipient/subject/thread, then use the matching reconciliation action. Never choose “not sent” without checking; the application deliberately does not retry ambiguous sends.
- **Repeated run failures:** inspect the run ID and safe error class in the dashboard, check database readiness, Google OAuth token validity, Gmail quota, OpenAI API availability, and the optional operations webhook.
- **Lost encryption key:** restore the matching key from the approved secrets recovery procedure. There is no cryptographic way to recover encrypted values without the original key or a verified backup with its matching key.

## Release acceptance

A production release requires successful repository CI plus real integration evidence for OAuth refresh across restarts, Gmail pagination/history/deletions, OpenAI structured-output and refusal behaviour, draft approval against live Gmail threads, owner-opt-in automatic sending to a dedicated test mailbox (including cap, recipient, category, confidence, freshness, consent and stale-thread rejections), ambiguous-send reconciliation, scheduled cron execution, database backup/restore, and deletion/revocation. Keep automatic sending disabled until those live checks pass.

# NousDūta production-readiness record

This record deliberately separates source-code controls from live-service evidence. Passing CI does not prove that OAuth, Gmail, OpenAI, Render scheduling, backups, or recovery work against production accounts.

## Repository-level controls implemented

- [x] Locked dependency installation with `npm ci`.
- [x] Strict, non-mutating npm audit in CI.
- [x] API and frontend TypeScript checks, unit tests, and production builds.
- [x] PostgreSQL migration integration test against a disposable PostgreSQL service.
- [x] Gmail History API fixture tests for paginated history, duplicate changed IDs, deleted messages, cursor checkpointing, initial scan pagination, and expired-history recovery.
- [x] OAuth token persistence tests for same-mailbox refresh-token preservation and mailbox-change isolation.
- [x] Mocked Chromium browser smoke tests for login, consent, draft approval, data export, deletion safeguards, and mobile navigation.
- [x] Disposable PostgreSQL CI rehearsal for encryption-key rotation, old-key rejection, `pg_dump`, `pg_restore`, and decryptability after restore.
- [x] CodeQL static analysis and Dependabot update workflows.
- [x] Separate liveness (`/health`) and readiness (`/ready`) endpoints; readiness checks all five migrations.
- [x] PostgreSQL operational indexes for pending analysis, Gmail labels, runs, drafts, and audit history.
- [x] Per-message exponential AI retry schedule, five-attempt dead-letter isolation, and explicit user-triggered retry.
- [x] PostgreSQL integration migration coverage includes analysis retry/dead-letter fields and optional auto-send settings/send tracking.
- [x] Stale worker-run recovery and oldest-first queued-email processing to prevent backlog starvation.
- [x] Advisory-lock coordination across worker execution, Gmail Draft creation, and local data deletion.
- [x] Live Gmail thread freshness check immediately before creating an approved draft.
- [x] Owner-opt-in automatic reply control, disabled by default, with exact recipient allowlist, personal/work/academic categories, 95% model-confidence threshold, 24-hour source-age window and configurable rolling daily cap.
- [x] Live Gmail thread freshness check immediately before an owner-authorized send.
- [x] Serialized send evaluation, durable ambiguous-send quarantine, owner reconciliation and no automatic retry after a potentially accepted send.
- [x] Global API, login, manual-run, and destructive-action rate limits.
- [x] User-triggered, snapshot-consistent JSON data export.
- [x] Password-confirmed local data deletion, Google token revocation attempt, session clearing, and minimal deletion audit.
- [x] Encrypted storage envelope tests for round-trip, nonce uniqueness, wrong-key and ciphertext-tamper handling.
- [x] Transactional encryption-key rotation utility for OAuth tokens, email bodies, analysis and proposed drafts.
- [x] Optional operational webhook alerts for partial/failed runs and stale-run recovery; payloads exclude mailbox contents.
- [x] Provider errors are represented in audit/run records by safe error classes rather than raw provider exception text.
- [x] Privacy notice and operations runbook updated to describe actual application controls and limitations.

## External acceptance gates — still required

These cannot be marked complete from repository inspection or CI alone.

### Identity and OAuth
- [ ] Configure the intended Google OAuth audience/publishing state and complete restricted-scope verification/security assessment requirements applicable to the deployment.
- [ ] Complete a real Gmail OAuth authorization with offline access.
- [ ] Verify refresh-token persistence across actual web-service and cron-process restarts.
- [ ] Verify revocation and reauthorization behaviour using the real Google account.

### Integrations and correctness
- [ ] Run end-to-end tests against a dedicated Gmail test mailbox.
- [ ] Verify full-sync pagination, 90-day boundary, Spam/Trash scope, history cursor expiry, message deletions and idempotent recovery against Gmail.
- [ ] Verify Gmail Draft creation, stale-thread detection, owner-opt-in send restrictions, exact recipient allowlisting, category/confidence/freshness checks, daily cap, consent revocation and concurrent sends against a dedicated test mailbox.
- [ ] Verify an ambiguous Gmail send timeout is never retried and can be reconciled correctly after checking Gmail Sent.
- [ ] Verify OpenAI structured output, refusal handling, model availability, token/cost limits, retry and timeout behaviour using the configured API key.
- [ ] Measure Gmail quota handling and transient-provider retry behaviour under realistic load.

### Data protection and privacy
- [ ] Test export and deletion against a seeded staging database, including a Google token-revocation success and failure case.
- [ ] Define the data retention period approved for the actual deployment. Current code does not automatically expire message content; deletion is user-initiated.
- [ ] Perform an encryption-key rotation rehearsal on a verified staging backup, then verify that all services can decrypt the rotated data.
- [ ] Review the privacy notice and data-processing terms against the exact deployed provider settings and jurisdiction.
- [ ] Test reauthentication, session invalidation, CSRF and rate limits in the deployed environment.

### Operations and recovery
- [ ] Keep the existing Render deployment untouched until the owner authorizes a deployment change.
- [ ] Verify the Render database plan's backup/PITR coverage, schedule and retention; no new backup service is provisioned by this branch.
- [ ] Restore a production-like backup into an isolated database and verify schema plus decryption.
- [ ] Configure an approved `OPS_WEBHOOK_URL` and verify delivery of safe partial/failure alerts.
- [ ] Confirm the existing Render cron service is active and its next execution corresponds to 09:00 Asia/Kolkata (03:30 UTC). The dashboard scheduler-attestation flag defaults to false and must not be set true until this is verified.
- [ ] Execute a controlled scheduled run and inspect run counters, audit events, logs, retry behaviour and runtime limits.
- [ ] Validate hosting billing limits and resource sizing against realistic mailbox volume.

## Release policy

Do not describe the deployed service as production-ready until the applicable external acceptance gates above have evidence. Automatic sending is implemented only as a disabled-by-default, owner-opt-in feature. Do not enable it on a production mailbox until the automatic-send external acceptance gates above have passed. Keep the ability to disable it immediately, and retain the exact recipient allowlist, category restrictions, confidence threshold, age limit, daily cap, audit trail and no-blind-retry reconciliation.

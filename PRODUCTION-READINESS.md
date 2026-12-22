# NousDūta production-readiness record

This record separates repository-level engineering controls from live-service acceptance. A green CI run is necessary, but it does not prove that Google OAuth, Gmail, OpenAI, PostgreSQL, Render scheduling, backups, or recovery work in production.

## Repository controls

- [x] Locked npm dependency installation (npm ci).
- [x] TypeScript checks, unit tests, and production builds in CI.
- [x] Dependency audit that does not mutate dependencies during CI.
- [x] PostgreSQL migration integration job using a disposable PostgreSQL service.
- [x] CodeQL static analysis workflow.
- [x] Dependabot updates for npm dependencies and GitHub Actions.
- [x] Separate liveness (/health) and readiness (/ready) endpoints.
- [x] Readiness fails until required database migrations are present.
- [x] Agent run recovery marks stale running rows failed after an interrupted worker.
- [x] Draft approval re-reads the live Gmail thread immediately before creating a Gmail draft.
- [x] Sending remains disabled; approval creates a Gmail Draft only.

## Mandatory live acceptance gates

These items cannot be marked complete from source-code inspection alone.

### Identity and OAuth
- [ ] Configure the production Google OAuth consent screen and verify restricted Gmail scopes as required for the intended distribution.
- [ ] Complete a real OAuth authorization with offline access.
- [ ] Verify refresh-token persistence across web-service and cron-job restarts.
- [ ] Verify disconnect/revocation behaviour and remove stored credentials when the user disconnects.

### Data protection and privacy
- [ ] Verify encryption key handling and rotation/recovery procedures.
- [ ] Implement and test user-initiated mailbox data export and permanent deletion.
- [ ] Define retention periods for message bodies, summaries, drafts, and audit records.
- [ ] Verify backups are encrypted, scheduled, retained, and restorable.
- [ ] Verify access controls, session expiry, CSRF protection, and rate limits in the deployed environment.
- [ ] Review the privacy notice against the exact deployed data flows and provider retention terms.

### Integrations and correctness
- [ ] Run end-to-end tests against a dedicated Gmail test mailbox.
- [ ] Verify full sync pagination, the 90-day boundary, Spam/Trash handling, incremental history, cursor expiry, deletions, and duplicate prevention.
- [ ] Verify live-thread freshness checks before creating replies.
- [ ] Verify OpenAI structured output, refusal handling, timeout/retry behaviour, token/cost budgets, and model availability.
- [ ] Verify Gmail API quota handling and transient-error backoff.
- [ ] Verify email content cannot override system policy or trigger external actions.
- [ ] Verify approval creates a Gmail Draft and never sends a message.

### Operations
- [ ] Deploy the Render Blueprint and confirm all required secrets are set on both web and cron services.
- [ ] Confirm the cron service is active and its next run is scheduled for 09:00 Asia/Kolkata (03:30 UTC).
- [ ] Execute a controlled manual run and inspect logs, counters, audit events, and retry behaviour.
- [ ] Verify a full scheduled run completes within the platform execution limit.
- [ ] Configure alerting for failed/partial runs, stale runs, OAuth expiry, database connectivity, and missed schedules.
- [ ] Test database restore and application recovery.
- [ ] Confirm billing limits and resource sizing under realistic mailbox volume.

## Release policy

Do not describe the system as production-ready until every mandatory live acceptance gate above has evidence. Do not enable automatic sending as part of this release. Any future send capability requires a separate threat model, explicit user opt-in, recipient and content checks, rate limits, auditability, and a kill switch.

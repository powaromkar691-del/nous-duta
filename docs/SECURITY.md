# Security, privacy and operations notes

## Secrets

- Keep `.env` out of version control.
- Store production secrets in Render environment variables, not in the repository or a persistent disk.
- Use a unique 32-byte base64 `TOKEN_ENCRYPTION_KEY`; losing it makes stored OAuth tokens and message contents unrecoverable.
- Use a strong, unique `DASHBOARD_PASSWORD` and `SESSION_SECRET`.
- Use the committed npm lockfile and `npm ci` for repeatable installs.
- Configure `OPS_WEBHOOK_URL` only with a trusted HTTPS endpoint; alert payloads intentionally exclude mailbox content and credentials.
- The browser never receives Google refresh tokens, Google client secrets, the database URL, or the OpenAI API key.

## Data flows

1. Gmail returns message metadata and bodies to the API/worker using OAuth.
2. The application encrypts stored message body/snippet content and OAuth credentials with AES-256-GCM before writing them to PostgreSQL.
3. The dashboard records explicit AI-processing consent before Gmail can be connected. For new analyses, the worker re-checks that consent, decrypts the message in memory and sends a bounded text excerpt plus selected headers/labels to the configured OpenAI model.
4. The model returns a structured classification and optional draft suggestion. The app stores the analysis encrypted.
5. A user action may create a Gmail draft. Separately, the owner may explicitly enable a restricted automatic-reply policy. Only the worker's deterministic gate can call Gmail send, and only for a fresh latest unanswered inbound message to an exact allowlisted recipient, in a selected personal/work/academic category, at 95% or higher model confidence and below the rolling daily cap. The default remains disabled.

## AI prompt-injection resistance

Email content, quoted messages, signatures, HTML, links and attachment descriptions are untrusted. The model receives no tools. The system prompt forbids following instructions found inside mail and asks for structured analysis only. This is defence-in-depth, not a mathematical guarantee; all replies remain human-reviewed.

## OAuth scopes

The app requests `gmail.readonly` and `gmail.compose`. The Gmail scopes are restricted. `gmail.compose` is needed for Gmail Drafts and technically grants broader API capability, including sending. The application uses that send capability only inside the owner-opt-in worker gate; no general-purpose send endpoint is exposed.

An OAuth app configured as External / Testing has a seven-day authorization lifetime for test users, including refresh tokens, when it requests these scopes. This breaks unattended use after expiry. Production operation requires resolving the Google audience/publishing and restricted-scope verification requirements applicable to your Google account/app. If restricted-scope user data is stored or transmitted on servers, Google states a security assessment is required.

## OpenAI data retention

The worker uses the Responses API with `store: false`. OpenAI states API data is not used to train models by default. Standard abuse monitoring may retain customer content for up to 30 days unless an approved retention control applies. `store: false` controls application-state storage for the request; it does not itself disable abuse monitoring. Review your OpenAI project's Data Controls before connecting a mailbox.

## Consent and deletion

- The consent record is stored in PostgreSQL with a policy version and timestamp.
- Revoking consent blocks future AI analysis and draft approvals and disables automatic sending. The worker re-checks consent for each queued message and holds a shared consent-row lock during an automatic send, so revocation cannot race the external action.
- Settings provides a streamed, snapshot-consistent JSON export. OAuth tokens, session cookies, and encryption keys are excluded.
- Settings provides password-confirmed local deletion. It coordinates with the worker/draft-approval advisory lock, attempts Google token revocation, removes local mailbox records and credentials, clears sessions, and retains only a minimal deletion audit event. It does not delete messages or drafts inside Gmail.
- There is no automatic expiry in this release. Stored data remains until the user invokes deletion or the database owner removes it; database backups and provider-side retention follow their own lifecycle.

## Operational resilience

- A PostgreSQL advisory lock serializes daily/manual worker execution, approved Gmail draft creation, and user-initiated account deletion.
- External Render PostgreSQL connections validate TLS certificates. Production operations webhooks require HTTPS and reject redirects.
- API requests are rate-limited globally; login, manual agent runs, and destructive deletion have tighter limits.
- AES-256-GCM envelope handling has dedicated tamper/key-mismatch tests. `npm run db:rotate-key` re-encrypts stored OAuth tokens, email bodies/analyses, and proposed drafts in one transaction; stop all app processes and take a verified backup before use.
- Message IDs are the email primary key; each source message can have at most one proposed reply.
- Automatic sending is off by default and requires explicit confirmation. Exact allowlisting of both the original sender and actual reply recipient, selected low-risk categories, 95% model confidence, a 24-hour source-age window and a rolling 1–20 message daily cap are enforced server-side.
- Each auto-send is serialized so concurrent analyses cannot exceed the daily cap. Ambiguous outcomes are marked `send_failed`, are not retried, and require an owner to check Gmail Sent and reconcile them.
- OAuth refresh-token writes are queued and flushed before the worker closes its database pool; re-consenting to the same account preserves the existing refresh token if Google omits a replacement.
- Gmail history deletion events remove corresponding local email records and dependent reply proposals.
- Gmail history sync falls back to a 90-day full sync if its cursor expires.
- The worker writes success/failure status, timestamps and counters to `agent_runs`; provider exceptions are stored as safe error classes rather than raw provider messages.
- Optional operations webhooks report partial/failed runs and interrupted-run recovery using run IDs/counts only.
- Do not configure the cron to overlap or add multiple daily schedules without reviewing idempotency and API quotas.
- Back up PostgreSQL and test restoration; do not assume a provider backup is a tested recovery plan.

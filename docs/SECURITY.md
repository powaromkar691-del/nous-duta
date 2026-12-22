# Security, privacy and operations notes

## Secrets

- Keep `.env` out of version control.
- Store production secrets in Render environment variables, not in the repository or a persistent disk.
- Use a unique 32-byte base64 `TOKEN_ENCRYPTION_KEY`; losing it makes stored OAuth tokens and message contents unrecoverable.
- Use a strong, unique `DASHBOARD_PASSWORD` and `SESSION_SECRET`.
- Use the repository's npm lockfile and `npm ci` for repeatable installs once the generated lockfile has been committed.
- The browser never receives Google refresh tokens, Google client secrets, the database URL, or the OpenAI API key.

## Data flows

1. Gmail returns message metadata and bodies to the API/worker using OAuth.
2. The application encrypts stored message body/snippet content and OAuth credentials with AES-256-GCM before writing them to PostgreSQL.
3. The dashboard records explicit AI-processing consent before Gmail can be connected. For new analyses, the worker re-checks that consent, decrypts the message in memory and sends a bounded text excerpt plus selected headers/labels to the configured OpenAI model.
4. The model returns a structured classification and optional draft suggestion. The app stores the analysis encrypted.
5. A user action may create a Gmail draft. The application does not send it.

## AI prompt-injection resistance

Email content, quoted messages, signatures, HTML, links and attachment descriptions are untrusted. The model receives no tools. The system prompt forbids following instructions found inside mail and asks for structured analysis only. This is defence-in-depth, not a mathematical guarantee; all replies remain human-reviewed.

## OAuth scopes

The app requests only `gmail.readonly` and `gmail.compose`. The Gmail scopes are restricted. `gmail.compose` is required to save approved reply suggestions into Gmail Drafts. It also grants broader API capability than draft creation alone, so application-level controls are important.

An OAuth app configured as External / Testing has a seven-day authorization lifetime for test users, including refresh tokens, when it requests these scopes. This breaks unattended use after expiry. Production operation requires resolving the Google audience/publishing and restricted-scope verification requirements applicable to your Google account/app. If restricted-scope user data is stored or transmitted on servers, Google states a security assessment is required.

## OpenAI data retention

The worker uses the Responses API with `store: false`. OpenAI states API data is not used to train models by default. Standard abuse monitoring may retain customer content for up to 30 days unless an approved retention control applies. `store: false` controls application-state storage for the request; it does not itself disable abuse monitoring. Review your OpenAI project's Data Controls before connecting a mailbox.

## Consent and deletion

- The consent record is stored in PostgreSQL with a policy version and timestamp.
- Revoking consent blocks future AI analysis and draft approvals. A request already in progress may complete; the consent check is repeated for each queued message and immediately before the Gmail Drafts API call.
- Revocation does not delete previously stored email content, analysis, or OAuth credentials. A separate retention/deletion workflow is required for erasure.

## Operational resilience

- PostgreSQL advisory lock prevents two worker processes from running the same batch concurrently.
- Message IDs are the email primary key; each source message can have at most one proposed reply.
- OAuth refresh-token writes are queued and flushed before the worker closes its database pool; re-consenting to the same account preserves the existing refresh token if Google omits a replacement.
- Gmail history deletion events remove corresponding local email records and dependent reply proposals.
- Gmail history sync falls back to a 90-day full sync if its cursor expires.
- The worker writes success/failure status, timestamps, counters and error details to `agent_runs`.
- Do not configure the cron to overlap or add multiple daily schedules without reviewing idempotency and API quotas.
- Back up PostgreSQL and test restoration; do not assume a provider backup is a tested recovery plan.

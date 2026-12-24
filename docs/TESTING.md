# Testing and verification

This guide distinguishes automated repository checks from provider-backed acceptance testing. A green CI run does not prove that a live Gmail account, Google OAuth application, OpenAI project, or hosted deployment is correctly configured.

## Run the repository checks

Use Node.js 24 LTS (the exact patch is pinned in `.node-version` and `.nvmrc`) and npm 11.

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run check
```

For SQL migration testing, use a disposable PostgreSQL 16 database:

```bash
npm run db:migrate
```

Never use a production database or a personal mailbox for automated tests.

## Automated coverage currently in the repository

| Area | Current automated coverage |
|---|---|
| AI consent | Consent gate and transaction/lock behaviour unit tests |
| Analysis policy | Structured analysis normalization and deterministic policy tests |
| Analysis retries | Bounded backoff and dead-letter threshold tests |
| Automatic-reply policy | Owner opt-in, consent, recipient, category, freshness, confidence and quota policy tests |
| Encryption | AES-256-GCM envelope round-trip, nonce uniqueness and invalid-ciphertext/key handling |
| Gmail content | MIME body extraction, empty/missing multipart branches, malformed Base64URL, nested multipart parsing, HTML sanitisation/entities, attachment exclusion including RFC 2231 filenames, quoted-printable decoding, address parsing, bounce handling and reply construction |
| Gmail sync | Multi-page History API cursor handling, changed-ID deduplication, deleted-message removal, initial scan pagination, expired-history full-sync recovery, and 429/500/503 provider-error propagation without cursor reset |
| Draft approval safety | Rejects a changed live Gmail thread when a newer message exists or the latest message is SENT/DRAFT; only the exact latest inbound original can be approved |
| OAuth persistence | Existing refresh-token preservation on same-mailbox reconnect, no token carry-over when mailbox identity changes, and requested-scope contract |
| Database schema and recovery | GitHub Actions applies all five SQL migrations, checks required tables/columns, rehearses key rotation with disposable keys and verifies `pg_dump`/`pg_restore` against a second ephemeral PostgreSQL 16 database |
| Browser and accessibility | Mocked Chromium coverage for email search/category/priority filters, pagination, detail failures, analysis retries, automatic-reply validation, consent revocation, landmarks, modal focus/Escape handling, reduced motion and mobile keyboard navigation |
| Build quality | GitHub Actions runs locked install, high-severity npm audit, API/web TypeScript checks, unit tests, production builds and mocked Chromium browser smoke tests |
| Static analysis | CodeQL workflow scans JavaScript/TypeScript; Dependabot proposes dependency updates |

## Coverage that still requires implementation or external credentials

The following are not implied by the current unit tests or migration job:

- Live-provider browser end-to-end testing against Google OAuth and Gmail still requires dedicated credentials; the repository includes mocked browser smoke tests for login, consent, draft approval, export, deletion safeguards and mobile navigation.
- Live Gmail API integration against a dedicated synthetic test mailbox: the opt-in harness and a manual GitHub Actions workflow are included. A provider-backed run still requires the dedicated mailbox and separate OAuth project/client secrets described below.
- End-to-end OAuth authorization, reconnect and revocation checks using a dedicated Google Cloud OAuth project.
- End-to-end checks of automatic-reply enforcement, Gmail delivery, ambiguous-send reconciliation and concurrency.
- OpenAI Structured Outputs, refusal, provider-timeout, rate-limit and model-availability tests using a separately billed API project.
- Restore rehearsal against a verified staging/production-like backup, live key rotation on an isolated staging database, and live scheduled-worker verification.
- Accessibility checks and real-browser/device acceptance testing.

Continue expanding the test suite incrementally. Provider credentials must be stored as GitHub Actions secrets or in a dedicated test secret manager; never place credentials, real message content, email addresses, or mailbox exports in repository files or CI logs.

## Browser smoke suite

The CI workflow installs Playwright 1.56.0 without changing the application dependency lockfile, builds the web app, starts Vite preview and runs the mocked browser suite in Chromium.

Run locally with Node.js 24 and npm 11:

```bash
npm ci
npm install --no-save --package-lock=false @playwright/test@1.56.0
npx playwright install chromium
npm run build -w @nousduta/web
npx playwright test
```

The tests intercept the HTTP API and use synthetic data. They validate browser/UI contracts only; they do not authenticate to Google, send Gmail messages, call OpenAI, or verify the live server.

## Open testing contributions

The following scoped issues are open for contributors:

- [Add live-provider Gmail integration tests with a dedicated test mailbox](https://github.com/powaromkar691-del/nous-duta/issues/15).

These issues are invitations for independent contributions, not evidence that the work or external adoption has already happened.


## Opt-in live Gmail integration test

The repository includes an explicitly opt-in live test harness for an isolated Gmail account. It is excluded from ordinary pull-request CI and never sends email. The suite checks that the OAuth token belongs to the declared dedicated account, verifies the application's offline OAuth authorization URL contract and refresh-token persistence, creates two uniquely named synthetic Gmail Drafts, synchronizes their History API events, deletes one of those Drafts, verifies the deletion reaches the local test database, and then cleans up its fixtures and attempts to revoke the test refresh token.

The runner refuses to continue without the two dedicated-account/project attestations and a PostgreSQL database whose name contains `test`, `testing`, or `sandbox`. It also rejects reuse of the configured application database or configured application OAuth client when those values are present in the environment. The test database must be empty except for schema migrations. The runner generates a disposable encryption key/session secret and writes a privacy-safe report containing hashed account/project identifiers rather than email addresses, OAuth tokens or other secrets.

Configure these variables in an isolated shell or secret manager only:

- `GMAIL_LIVE_TESTS=1`
- `GMAIL_TEST_DEDICATED_ACCOUNT=YES`
- `GMAIL_TEST_DEDICATED_PROJECT=YES`
- `GMAIL_TEST_ACCOUNT_EMAIL` — the dedicated synthetic Gmail test mailbox.
- `GMAIL_TEST_PROJECT_ID` — the separate Google Cloud project ID.
- `GMAIL_TEST_CLIENT_ID`, `GMAIL_TEST_CLIENT_SECRET`, and `GMAIL_TEST_REDIRECT_URI` — the OAuth client registered in that project.
- `GMAIL_TEST_REFRESH_TOKEN` — refresh token authorized only for the Gmail scopes used by NousDūta.
- `GMAIL_TEST_DATABASE_URL` — disposable PostgreSQL URL with a database name containing `test`, `testing`, or `sandbox`.

Run on macOS/Linux:

```bash
npm ci
npm run test:gmail:live
```

Run in Windows PowerShell after setting the same variables in the current shell:

```powershell
npm ci
npm run test:gmail:live
```

The runner applies migrations only to the explicitly supplied test database. Keep automatic sending disabled. The test suite calls Gmail Draft create/delete APIs only; it does not call `messages.send`, does not invoke OpenAI, and does not use the production Render database. The refresh token is revoked during cleanup after the connected mailbox identity has been verified; a new token is needed for another test run. A result file may be written to the ignored `test-results/gmail-live-report.json`.

This is a live provider test harness, not evidence of a completed live-provider acceptance run. It does not automate Google's interactive consent screen, prove restricted-scope verification approval, validate OpenAI, or replace a full hosted OAuth callback acceptance test. History pagination, cursor expiry and 429/500/503 error handling remain deterministically covered by mocked unit tests because those conditions should not be forced against a live mailbox.

## Running the dedicated live Gmail workflow

The repository includes a manual workflow named **Live Gmail integration**. It uses a fresh PostgreSQL 16 service container for each run, so no hosted or persistent database credential is needed. The workflow exists on the PR branch and becomes dispatchable from **Actions** after PR #10 is merged into the repository's default branch; GitHub only exposes `workflow_dispatch` for workflows present on the default branch.

Before dispatching it:

1. Create a dedicated Gmail test account containing only synthetic test data.
2. Create a separate Google Cloud project and OAuth client for this test account. Do not use the project's normal production OAuth client.
3. Configure the OAuth consent screen for testing and add only the dedicated test account as a test user. Enable the Gmail API. The OAuth grant must include exactly the application's requested scopes: `https://www.googleapis.com/auth/gmail.readonly` and `https://www.googleapis.com/auth/gmail.compose`.
4. Create the refresh token using that dedicated account and OAuth client. The configured redirect URI must be registered on that OAuth client and must match the redirect URI saved below.
5. In GitHub, open **Settings → Environments** and create an environment named `gmail-live-test`. Add these environment secrets (never commit them or paste them into a chat):

| Environment secret | Value |
|---|---|
| `GMAIL_TEST_ACCOUNT_EMAIL` | Dedicated synthetic Gmail account address |
| `GMAIL_TEST_PROJECT_ID` | Separate Google Cloud project ID |
| `GMAIL_TEST_CLIENT_ID` | OAuth client ID from that project |
| `GMAIL_TEST_CLIENT_SECRET` | OAuth client secret from that project |
| `GMAIL_TEST_REDIRECT_URI` | Exact registered redirect URI used for the OAuth client |
| `GMAIL_TEST_REFRESH_TOKEN` | Refresh token granted to the dedicated test account |

Then open **Actions → Live Gmail integration → Run workflow**, select the branch containing the workflow (after merge, the default branch), and tick the explicit confirmation that the target is a dedicated test account/project. The job refuses to run without the six environment secrets. It starts a temporary `nousduta_test` PostgreSQL database, applies migrations and invokes `npm run test:gmail:live`. The privacy-safe `gmail-live-report.json` is uploaded as a short-lived workflow artifact even when the test fails.

The live suite verifies account identity before creating any Gmail data, refresh-token persistence, the OAuth URL/scope contract, creation of two uniquely labelled synthetic Gmail Drafts, History API sync, deletion-event sync and cleanup. It does not send messages, invoke OpenAI or connect to Render. It attempts to revoke the dedicated test refresh token during cleanup after account identity is verified, so obtain a fresh token before another run.

**Important:** a successful run validates this test account and OAuth client only. It does not constitute Google's production OAuth restricted-scope verification or prove that an interactive hosted OAuth callback works for general users. The test account should remain separate and disposable.
## Disposable database recovery rehearsal

The CI migration job also builds the API utility and runs `scripts/ci-maintenance-rehearsal.mjs` against its ephemeral PostgreSQL 16 service. The rehearsal creates synthetic encrypted OAuth, message, analysis and draft rows; runs the real database key-rotation command with two throwaway 32-byte keys; verifies that the new key decrypts every row and the old key no longer does; then runs `pg_dump`/`pg_restore` into a second disposable database and verifies the restored ciphertext still decrypts. This is a repeatable CI recovery test, not evidence that a hosted production backup has been restored.

## Test-account safety requirements

1. Use a dedicated Gmail account containing only synthetic test messages.
2. Use a separate Google Cloud project and OAuth client for testing.
3. Use a separate OpenAI Platform project with explicit budget/usage limits.
4. Use a disposable PostgreSQL database and synthetic rows.
5. Keep automatic sending disabled unless a test specifically validates the owner-authorized policy path; any send test must target an address controlled by the test operator.
6. Revoke test OAuth credentials and delete test data after the test cycle.
7. Record the exact commit, test environment, test date, outcome and any limitations in the pull request or release record.

## Reporting results

For each validation, state whether it was:
- **Automated in CI** — repeatable check run against the commit.
- **Manual acceptance** — a human performed and recorded the steps.
- **Not verified** — the required provider account, environment, or test coverage is unavailable.

Do not describe a deployment as production-verified while applicable external gates in [PRODUCTION-READINESS.md](../PRODUCTION-READINESS.md) remain unverified.

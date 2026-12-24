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
| Gmail content | MIME body extraction, nested multipart/alternative and multipart/related parsing, HTML sanitisation, attachment exclusion, base64url decoding, address parsing, bounce handling and reply construction |
| Gmail sync | Multi-page History API cursor handling, changed-ID deduplication, deleted-message removal, initial scan pagination and expired-history full-sync recovery |
| OAuth persistence | Existing refresh-token preservation on same-mailbox reconnect, no token carry-over when mailbox identity changes, and requested-scope contract |
| Database schema and recovery | GitHub Actions applies all five SQL migrations, checks required tables/columns, rehearses key rotation with disposable keys and verifies `pg_dump`/`pg_restore` against a second ephemeral PostgreSQL 16 database |
| Build quality | GitHub Actions runs locked install, high-severity npm audit, API/web TypeScript checks, unit tests, production builds and mocked Chromium browser smoke tests |
| Static analysis | CodeQL workflow scans JavaScript/TypeScript; Dependabot proposes dependency updates |

## Coverage that still requires implementation or external credentials

The following are not implied by the current unit tests or migration job:

- Live-provider browser end-to-end testing against Google OAuth and Gmail still requires dedicated credentials; the repository includes mocked browser smoke tests for login, consent, draft approval, export, deletion safeguards and mobile navigation.
- Live Gmail API integration tests against a dedicated synthetic test mailbox, including OAuth authorization, refresh-token refresh, revocation and real provider quota/error handling.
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

- [Extend browser coverage to more workspace flows and accessibility checks](https://github.com/powaromkar691-del/nous-duta/issues/14).
- [Add live-provider Gmail integration tests with a dedicated test mailbox](https://github.com/powaromkar691-del/nous-duta/issues/15).
- [Add MIME fixtures for malformed boundaries and unusual encodings — good first issue](https://github.com/powaromkar691-del/nous-duta/issues/16).

These issues are invitations for independent contributions, not evidence that the work or external adoption has already happened.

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

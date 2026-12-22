# Changelog

All notable project changes are recorded here.

## Unreleased — reliability and production-readiness pass

### Security and privacy
- Restricted the Google OAuth request to the two Gmail scopes the workflow needs.
- Added explicit, recorded consent before Gmail connection and OpenAI processing.
- Added consent revocation; future AI analysis and draft approval are blocked after revocation.
- Hid mailbox identity from unauthenticated status checks.
- Enforced same-origin checks for state-changing API requests and disabled API response caching.
- Preserved existing refresh tokens when Google omits a new refresh token for the same account.

### Gmail correctness
- Added Reply-To parsing and use it as the preferred reply recipient.
- Added handling for Gmail history deletion events and removed deleted messages from local storage.
- Excluded MIME attachments from message-body extraction.
- Hardened RFC 822 reply construction for header injection and UTF-8 subjects/bodies.
- Added a final approval-time consent check and latest-message check before creating Gmail drafts.

### AI reliability
- Replaced JSON mode with Structured Outputs parsed through Zod.
- Added per-message exponential backoff and a five-attempt dead-letter state so a repeatedly failing email cannot block the analysis queue.
- Added an authenticated manual retry action for dead-lettered messages and visible queue status in the dashboard.
- Added confidence thresholds and deterministic suppression for promotions, newsletters, notifications, bounces, spam and trash.
- Added strict calendar-date validation for extracted deadlines.
- Marked partial analysis failures as partial runs so unresolved messages remain queued for a later run.

### Operations and delivery
- Added tracked SQL migrations with a PostgreSQL advisory lock.
- Added separate liveness/readiness checks, four-migration PostgreSQL CI coverage, operational database indexes, and safe recovery of interrupted runs.
- Added snapshot-consistent data export, password-confirmed local deletion, best-effort Google token revocation, and transactional encryption-key rotation.
- Added HTTPS verification for external Render PostgreSQL TLS and optional privacy-safe operational webhook alerts.
- Moved migrations to Render's pre-deploy phase; the daily cron no longer runs schema DDL.
- Added CI for TypeScript checks, tests and production builds.
- Pinned Node 24.24.0 LTS to match the current OpenAI Node SDK runtime support.
- Updated the frontend to React 19.3, Vite 8, the matching React plugin 6, Tailwind 4.3 and Skeleton React 5.
- Upgraded the test runner from vulnerable Vitest 3 to Vitest 5.1.2.
- Generated and committed the npm lockfile; Render and CI now use `npm ci` for repeatable installs.
- Applied compatible transitive dependency security updates; the December 22, 2026 npm audit reported zero known vulnerabilities.
- Separated database configuration from Gmail/OpenAI application configuration so migrations need only a database URL.

### Open-source collaboration
- Added an MIT-licensed contributor onboarding path with contribution guide, Code of Conduct, security disclosure policy, support and governance documents.
- Added architecture, API, local-development and operations documentation, plus issue forms, a pull-request template, and CODEOWNERS.
- Reworked the README for developers who want to fork, run, self-host or contribute.

### Verification status
- The hardening branch's CI has passed dependency installation, strict npm audit, backend/frontend type-checking, 20 unit tests, production builds, and all four SQL migrations against PostgreSQL 16.
- CodeQL is enabled and runs independently. The optional Scorecard workflow was removed after its container registry required an external billing-enabled project.
- Live Gmail OAuth, OpenAI calls, Render database/cron deployment, backups and restore still require environment-backed validation before calling a deployed service production-verified.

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
- Added confidence thresholds and deterministic suppression for promotions, newsletters, notifications, bounces, spam and trash.
- Added strict calendar-date validation for extracted deadlines.
- Marked partial analysis failures as partial runs so unresolved messages remain queued for a later run.

### Operations and delivery
- Added tracked SQL migrations with a PostgreSQL advisory lock.
- Moved migrations to Render's pre-deploy phase; the daily cron no longer runs schema DDL.
- Added CI for TypeScript checks, tests and production builds.
- Pinned Node 24.24.0 LTS to match the current OpenAI Node SDK runtime support.
- Updated the frontend to React 19.3, Vite 8, the matching React plugin 6, Tailwind 4.3 and Skeleton React 5.
- Separated database configuration from Gmail/OpenAI application configuration so migrations need only a database URL.

### Verification status
- The source has been reviewed and changes have been pushed.
- A successful end-to-end install/build, live Gmail OAuth flow, OpenAI request and Render deployment are still required before calling the service production-verified.
- GitHub Actions CI is configured to run on pushes, pull requests and manual dispatch. The connector-created push did not yet return an associated Actions run.

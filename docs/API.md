# API reference

The API is an internal application interface for the dashboard, not a stable public third-party API. Breaking changes may occur before a versioned API contract is introduced.

## Authentication

The dashboard uses a server-side session cookie named `nousduta.sid`. Login and every protected route require the session. State-changing `/api` requests must include the exact `Origin` matching `APP_BASE_URL`; requests without an Origin are rejected.

## Public health

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Liveness check; process responds |
| GET | `/ready` | Readiness check; database and required migrations available |
| GET | `/api/auth/status` | Session state; unauthenticated responses do not reveal mailbox identity |

## Authentication and consent

| Method | Path | Auth | Description |
|---|---|---:|---|
| POST | `/api/auth/login` | No | Validate workspace password and create a fresh session |
| POST | `/api/auth/logout` | Yes | Destroy the current session |
| POST | `/api/auth/ai-consent` | Yes | Record explicit AI processing consent |
| POST | `/api/auth/ai-consent/revoke` | Yes | Block future AI processing/draft approval and disable automatic sending |
| GET | `/auth/google` | Yes | Begin Google OAuth after consent |
| GET | `/auth/google/callback` | Yes | Validate OAuth state and persist encrypted credentials |

## Dashboard and mailbox

| Method | Path | Description |
|---|---|---|
| GET | `/api/dashboard` | Overview stats, connection, latest runs, recent messages, pending drafts |
| GET | `/api/emails?limit=50` | List indexed messages; server caps the requested page size |
| GET | `/api/emails/:id` | Return message detail and decrypted analysis for the authenticated user |
| POST | `/api/emails/:id/retry-analysis` | Reset a dead-lettered analysis to pending and request a manual run |
| GET | `/api/drafts` | List proposed replies and statuses |
| PUT | `/api/drafts/:id` | Edit a pending proposed reply |
| POST | `/api/drafts/:id/approve` | Verify live thread and create a Gmail Draft |
| POST | `/api/drafts/:id/reject` | Reject a pending suggestion |
| GET | `/api/runs` | List recent agent runs |
| GET | `/api/activity` | List recent audit events |
| GET | `/api/settings` | Current connection, consent, schedule attestation, automatic-send policy and capabilities |
| POST | `/api/settings/auto-send` | Save owner opt-in, exact recipient allowlist, eligible categories and rolling daily cap |
| POST | `/api/drafts/:id/reconcile-send` | Reconcile an ambiguous send only after checking Gmail Sent; requires explicit owner confirmation |
| GET | `/api/health-detail` | Authenticated operational status and queue counts |
| POST | `/api/agent/run-now` | Start a bounded manual agent run |

## Automatic sending

Automatic sending is disabled by default. Enabling requires active AI consent, a connected Gmail account, at least one exact recipient address, selected categories, a daily cap from 1 to 20, and the literal confirmation `ENABLE_AUTO_SEND`. The worker requires both the original sender and actual reply recipient to be allowlisted, imposes a non-configurable 95% model-confidence threshold and 24-hour source-message age limit, verifies the latest unanswered inbound message both in PostgreSQL and the live Gmail thread, and records each send in the audit log. Only personal, work and academic categories can be selected. Other proposals remain pending for review.

A `send_failed` item means the Gmail send outcome may be ambiguous. The owner must inspect Gmail Sent, then call `/api/drafts/:id/reconcile-send` with either `resolution: 'sent'` or `resolution: 'not_sent'` and `confirmation: 'I_CHECKED_GMAIL_SENT'`. This endpoint never retries the send. A confirmed not-sent item returns to the normal draft-review queue.

## Privacy controls

| Method | Path | Description |
|---|---|---|
| GET | `/api/privacy/export` | Stream a consistent JSON export of local application data; excludes OAuth secrets/session cookies/encryption keys |
| POST | `/api/privacy/delete` | Password-confirmed deletion of local mailbox records and credentials; attempts Google token revocation |

Deletion does not delete messages or existing Gmail drafts inside the Google account. If Google revocation cannot be confirmed, the owner must revoke access in Google Account security settings.

## Error semantics

- `400`: invalid request input.
- `401`: no authenticated session.
- `403`: consent, origin, or password policy rejected the action.
- `404`: requested local resource not found.
- `409`: state conflict, such as stale thread, non-pending draft, or active worker lock.
- `202`: a background action has been accepted; it may complete asynchronously.
- `503`: service not ready (health/readiness checks).

Responses avoid returning raw provider exception payloads. Consult restricted service logs using the associated run/trace information; never publish logs containing private mailbox data.

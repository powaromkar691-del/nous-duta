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
| POST | `/api/auth/ai-consent/revoke` | Yes | Block future AI processing and draft approval |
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
| GET | `/api/settings` | Current connection, consent, schedule attestation and capabilities |
| GET | `/api/health-detail` | Authenticated operational status and queue counts |
| POST | `/api/agent/run-now` | Start a bounded manual agent run |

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

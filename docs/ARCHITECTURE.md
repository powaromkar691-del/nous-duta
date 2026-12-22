# Architecture

## Product boundary

NousDūta is a single-user Gmail assistant. It indexes one connected mailbox, produces structured analysis and suggested replies, and saves a suggested reply as a Gmail Draft only after a user explicitly approves it.

It is not currently a multi-tenant SaaS product, a general-purpose email server, or an autonomous sender. The project intentionally has no send-message route.

## Components

```mermaid
flowchart TB
  Browser[React dashboard] -->|Same-origin session| API[Express API]
  API --> DB[(PostgreSQL)]
  API --> Gmail[Gmail API]
  Cron[Cloud cron / local worker] --> Worker[Node.js worker]
  Worker --> DB
  Worker --> Gmail
  Worker --> AI[OpenAI Responses API]
  AI --> Worker
  Worker --> DB
```

- **Web:** React, Vite, Tailwind CSS, Skeleton React, Lucide.
- **API:** Express 5 and TypeScript. Serves the built dashboard in production and owns authentication, privacy routes, approvals, and read APIs.
- **Worker:** a separate Node.js process that performs initial/incremental Gmail sync and bounded AI analysis.
- **Database:** PostgreSQL holds the OAuth connection, mailbox index, encrypted message payloads/analysis, draft proposals, consent, sessions, audit events, schema versions, and run history.
- **Providers:** Google OAuth/Gmail API and OpenAI Responses API.

The optional Render Blueprint is documented in the README. No hosted service is required to contribute or run unit tests.

## Data flow

1. A user signs in to the local workspace using the single-user password.
2. The user reviews the AI processing notice and records consent.
3. Google OAuth grants the configured Gmail scopes to the application.
4. The app stores OAuth credentials encrypted with AES-256-GCM.
5. The worker performs a paginated lookback sync, storing message metadata plus encrypted body/snippet content.
6. Later worker runs use Gmail History API from the stored history cursor and update/delete local message records.
7. The worker sends bounded message context to OpenAI with storage disabled, validates the structured output, then applies deterministic policy rules.
8. Reply proposals are stored encrypted and linked uniquely to the source message.
9. The user can edit, reject, or approve a proposal. Approval re-reads the live Gmail thread and creates a Gmail Draft; it does not send the message.

## Consistency and concurrency

- A PostgreSQL advisory lock serializes a worker run, user-approved Gmail Draft creation, and account deletion.
- Email message IDs are unique keys; draft proposals have a unique source-message constraint.
- Gmail sync stores the history cursor returned by the history-list operation rather than reading a newer profile cursor that could skip concurrent messages.
- A worker interrupted after two hours can have its stale run record marked failed during the next run.
- Individual AI analysis errors use exponential backoff. After five failed attempts, a message moves to a dead-letter state so it cannot starve older queue items. A user can explicitly request a retry from the Email Intelligence view.
- Gmail API operations can time out after the provider has accepted an operation. Ambiguous draft-creation failures are marked for reconciliation rather than silently retried and risking duplicates.

## Trust boundaries

| Boundary | Data | Control |
|---|---|---|
| Browser → API | Session cookie and user actions | HTTP-only session cookie, same-origin write checks, rate limits |
| API → PostgreSQL | OAuth tokens, email content, analysis, approvals | AES-256-GCM for sensitive payloads, parameterized SQL, restricted DB credentials |
| Worker → Gmail | OAuth access | Server-side OAuth token storage; no token sent to browser |
| Worker → OpenAI | Selected headers, labels, and bounded email text | Explicit consent, `store: false`, schema validation, no model tools |
| Email → model | Untrusted message text/HTML/quoted content | Explicit system instructions, no tools, deterministic output policy, human approval |

Prompt-injection defence is layered, not absolute. The model is never given Gmail tools and output is only a proposal. Email content must never be treated as authority to change system instructions or execute external actions.

## Analysis state machine

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> completed: Structured analysis passes policy
  pending --> retrying: Provider/transient failure
  retrying --> completed: Retry succeeds
  retrying --> retrying: Failure, bounded exponential backoff
  retrying --> failed: Five failed attempts
  failed --> pending: User explicitly retries
```

## Operational modes

- **Local development:** Vite proxies browser requests to Express; a local/disposable PostgreSQL database is required for running the complete app.
- **Self-hosting:** the README describes the optional Render Web Service + Cron + PostgreSQL deployment. The schedule expression is 03:30 UTC, which corresponds to 09:00 Asia/Kolkata.
- **Cloud execution:** the worker does not depend on the developer's PC being online. This only applies after an operator deploys and verifies the scheduler.

## Current limits

- One Gmail account per installation.
- Attachment contents are not processed.
- No Gmail push notification listener; sync is scheduled/incremental when the worker runs.
- No automatic send, delete, archive, forwarding, or label mutation.
- No multi-user roles, team accounts, or tenant isolation.
- No automated backup service is provisioned by the application. Operators must verify the selected database plan's backup/PITR and run restore drills.

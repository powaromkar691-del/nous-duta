# Technology research and architecture decisions

**Research checked:** 22 December 2026. The primary links below should be rechecked before a commercial release because platform policies and model availability can change.

## Decisions

| Area | Selected approach | Reasoning and trade-offs |
|---|---|---|
| Runtime | Node.js 24.24.0 LTS; package supports Node.js 22.12+ and 24.x | Node 24 is an Active LTS release and is explicitly supported by the current OpenAI Node SDK. Node 26 is not listed in that SDK's supported runtimes, so this project pins Node 24 for vendor compatibility. It is the preferred production baseline; keep local compatibility broad enough for supported developer machines. |
| Language | TypeScript 5.9.3 | Provides safer contracts across the API, worker and dashboard integration. |
| API | Express 5.1 | Sufficient for a small, single-user API and static application host. A more opinionated framework would add little value at this scale. |
| Frontend | React 19.3.1 + Vite 8.4.4 | A focused dashboard with a small build chain. Production serves the compiled UI from the API origin to simplify cookie/session handling. |
| Design | Tailwind CSS 4.3.5 + Skeleton React 5.0.7 + Lucide | Skeleton provides a React component package and design system; Lucide provides a consistent icon family. 21st.dev is used as a component reference/source workflow, not a runtime package. |
| Email integration | Gmail API + server-side OAuth 2.0 | Official API for mailbox access, message synchronization and draft creation. Keep scope selection as narrow as the required workflow allows. |
| AI interface | OpenAI Node SDK 7.80.0 + Responses API + Structured Outputs | Use `responses.parse()` with `zodTextFormat()` so output is schema-validated, a configurable model ID and `store: false` for each analysis request. |
| Default model | `gpt-6-luna` (configurable) | OpenAI positions Luna for small, repeatable, high-volume tasks such as triage. Evaluate against a representative anonymized message set before changing the default. |
| Test runner | Vitest 5.1.2 | Current supported major with security fixes for the test worker and mock packages. |
| Persistence | PostgreSQL + explicit SQL migrations | Keeps mailbox state, encrypted content, OAuth connection, cursor, proposals, sessions, run history and audit events in one durable store. |
| Queue | No Redis/BullMQ in the first single-user release | One scheduled job per day can use PostgreSQL advisory locking, unique constraints and a bounded batch. Add a queue for higher concurrency, multi-account workloads, or near-real-time processing. |
| Scheduler | Render Cron | Separates batch execution from the always-on web service and provides run history/logs. Schedules use UTC; `30 3 * * *` is 09:00 Asia/Kolkata. |
| Deployment | Render Web Service + Cron + PostgreSQL | One blueprint provisions the API/UI, daily worker and shared database. The worker runs independently of the developer's computer. |

## Gmail sync strategy

1. Perform a first full sync using paginated `users.messages.list` and `users.messages.get`.
2. Persist the latest Gmail history cursor.
3. Use `users.history.list` for subsequent changes rather than rescanning the full mailbox.
4. If Gmail returns `404` because the history cursor is too old, perform a full-sync recovery.
5. Bound messages per run and keep the page cursor so a large initial mailbox can be completed across runs.

Google notes that history records are typically available for at least a week, but the actual retention period may be shorter; clients must recover with a full sync when the stored cursor is no longer accepted.

## OAuth and privacy constraints

- `gmail.readonly` and `gmail.compose` are restricted Gmail scopes.
- `gmail.compose` is needed for the approved-draft workflow. It is technically broader than a draft-only capability; the application deliberately calls Gmail's Drafts API and does not expose a send route.
- Google states that an External OAuth app in Testing can receive refresh tokens that expire after seven days when non-basic scopes are requested. This will break unattended jobs. Resolve OAuth app publishing/verification requirements before depending on unattended production use.
- Google indicates that restricted-scope data stored or transmitted on servers may require a security assessment for applicable app categories. Confirm the current policy for the deployment and audience.
- The app encrypts OAuth tokens and stored message/analysis payloads at the application layer, uses a server-side session, and treats message bodies as untrusted input.
- OpenAI states API data is not used for model training by default. Standard abuse-monitoring logs may retain content for up to 30 days unless an approved retention control applies. `store: false` controls application-state storage; it does not automatically disable abuse-monitoring retention.

## Why not add more infrastructure yet?

For one account and one daily batch, Redis, a workflow engine, microservices, vector search and a separate frontend hosting origin create more operational surface than product value. The current design keeps the deployment legible. Introduce those systems only when a measurable requirement appears: multiple accounts, concurrent queues, high-frequency triggers, retrieval across large historical corpora, or complex multi-step workflows.

## Dependency security checks

The lockfile is generated by npm 11.21.3 on Node.js 24.24.0 and committed to the repository. CI uses `npm ci --include=dev`, runs a non-mutating `npm audit --audit-level=high`, type-checks both workspaces, runs unit tests, builds production assets, and verifies SQL migrations against a disposable PostgreSQL service. CodeQL and Dependabot workflows provide static analysis and dependency update proposals. Dependency audit results are time-specific and do not guarantee that future advisories will not be published.

## Primary references

- Node.js release schedule: https://nodejs.org/en/about/previous-releases
- Node.js 24.24.0 release: https://nodejs.org/en/download/archive/v24.24.0
- React versions: https://react.dev/versions
- Skeleton React introduction: https://www.skeleton.dev/docs/react/get-started/introduction
- Skeleton React fundamentals: https://www.skeleton.dev/docs/react/get-started/fundamentals
- 21st.dev component library: https://21st.dev/
- Gmail synchronization: https://developers.google.com/workspace/gmail/api/guides/sync
- Gmail history list: https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list
- Gmail scopes: https://developers.google.com/workspace/gmail/api/auth/scopes
- Google OAuth 2.0: https://developers.google.com/identity/protocols/oauth2
- Render Cron Jobs: https://render.com/docs/cronjobs
- Render PostgreSQL: https://render.com/docs/postgresql-creating-connecting
- OpenAI models: https://developers.openai.com/api/docs/models
- OpenAI Structured Outputs: https://developers.openai.com/api/docs/guides/structured-outputs
- OpenAI Node SDK: https://www.npmjs.com/package/openai
- Vitest migration guide: https://main.vitest.dev/guide/migration/
- OpenAI Responses API: https://developers.openai.com/api/docs/guides/migrate-to-responses
- OpenAI data controls: https://developers.openai.com/api/docs/guides/your-data


## Operational and privacy hardening

- Per-message AI failures use bounded exponential backoff (5, 10, 20, 40 minutes) and are dead-lettered after five failed attempts; the dashboard permits an explicit manual retry. This prevents one poison message from starving the oldest-first queue.

- Authenticated JSON data export is streamed from a repeatable-read PostgreSQL snapshot so mailbox changes during export do not cause offset inconsistencies.
- User-initiated local data deletion requires password re-entry and an exact confirmation phrase, attempts Google token revocation, coordinates with the worker/draft-approval lock, deletes local mailbox data and sessions, and retains only a minimal deletion audit event.
- API and sensitive actions are rate-limited. Error/audit messages avoid raw provider exception text.
- Optional failure webhooks contain only operational metadata and never message bodies, subjects, recipient addresses or OAuth credentials.
- AES-256-GCM envelope tests cover round-trips, nonce uniqueness, wrong keys and tamper detection. A transactional key-rotation utility is included; it requires a verified backup and all app/worker processes stopped.
- Operational indexes target the pending-analysis queue, Gmail labels, agent run status, pending drafts and audit filtering.
- The project intentionally does not claim that backups, live OAuth, Gmail integration, provider alert delivery, or the Render scheduler are verified by source-level CI.

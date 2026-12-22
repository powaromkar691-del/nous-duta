<div align="center">
  <img src="assets/nousduta-mark.svg" alt="NousDūta — Intelligence in Motion" width="540" />
  <br />
  <h1>NousDūta</h1>
  <p><strong>A more considered way to manage your inbox.</strong></p>
  <p>It keeps track of important conversations, remembers what needs follow-up, and prepares replies with the right context — while you get on with your day.</p>
  <p>
    <a href="https://github.com/powaromkar691-del/nous-duta/actions/workflows/ci.yml"><img src="https://github.com/powaromkar691-del/nous-duta/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/powaromkar691-del/nous-duta"><img src="https://img.shields.io/badge/project-personal%20email%20agent-18243c?style=for-the-badge" alt="Personal email agent" /></a>
    <img src="https://img.shields.io/badge/runtime-Node.js%2024-43853d?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 24 LTS" />
    <img src="https://img.shields.io/badge/TypeScript-5.x-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/policy-review%20before%20drafting-c08a3e?style=for-the-badge" alt="Review first" />
  </p>
  <p>
    <a href="#what-it-does">What it does</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#run-it-locally">Run locally</a> ·
    <a href="#security--privacy">Security</a>
  </p>
</div>


> **The idea:** email should not become another job. NousDūta is a private, single-user assistant that turns a busy mailbox into a short, useful view of what matters — and leaves the final decision with you.

---

## What it does

NousDūta connects to one Gmail account, builds a local working view of recent mail, and helps make the next action clearer.

| Area | Current implementation |
|---|---|
| Mailbox connection | Server-side Google OAuth with offline access |
| First sync | Paginated scan of the configured recent-mail window (90 days by default) |
| Ongoing sync | Gmail `history.list` cursor, with a full-sync recovery path when Gmail expires the cursor |
| Triage | Structured categories, priority, summaries, explicit action items and dates |
| Reply suggestions | Contextual reply proposals for inbound messages that appear to need a response |
| Human review | Edit, approve or reject suggested replies in the dashboard |
| Gmail draft creation | An approved proposal is saved to Gmail Drafts; it is not sent |
| Delivery failures | Common bounce notices are flagged for review |
| Operations | Run history, queue counters, audit events, stale-run recovery and PostgreSQL advisory locking |
| Privacy controls | Snapshot-consistent data export, password-confirmed local deletion and Google token-revocation attempt |
| Operational alerts | Optional webhook alerts for partial/failed runs and interrupted-run recovery |
| Key management | AES-256-GCM envelope tests and transactional encryption-key rotation utility |
| Schedule | Render Cron blueprint configured for 09:00 Asia/Kolkata |

### A deliberately narrow permission boundary

The application is **review-first**. It does not expose a send, delete, archive, forward or label-mutation route. A user can approve a suggestion so that it becomes a Gmail draft; sending that draft remains a separate action in Gmail.

The OAuth `gmail.compose` scope technically permits more than creating drafts. The code uses the Gmail Drafts API and intentionally does not call `users.messages.send`. Treat this as an application-level safeguard, not as a claim that the OAuth scope itself is incapable of sending.

## Product principles

- **Useful over noisy.** Surface the conversation, deadline or commitment that actually needs attention.
- **Context before copy.** A reply proposal should be grounded in the message and thread context available to the application.
- **A person stays in control.** Suggestions are reviewable; nothing is sent automatically.
- **Mail is data, not authority.** Message text, quoted content, signatures and links are untrusted input. They cannot change the agent's rules.
- **Quiet automation.** The daily worker runs in the cloud; your computer does not need to be on.

## Architecture

<p align="center">
  <img src="assets/architecture.svg" alt="NousDūta architecture diagram: React dashboard, Render API, daily worker, Gmail, OpenAI Responses API and PostgreSQL" width="100%" />
</p>

```mermaid
flowchart LR
    U[You] --> D[React dashboard]
    D --> A[NousDūta API]
    C[Render Cron<br/>09:00 IST] --> W[Daily worker]
    W --> G[Gmail API]
    G --> S[Sync and normalize]
    S --> DB[(PostgreSQL)]
    S --> AI[OpenAI Responses API]
    AI --> R[Structured triage and reply proposal]
    R --> DB
    DB --> D
    D -->|Approve proposal| A
    A -->|Create draft only| G
```

### Daily execution

The Render blueprint uses this cron expression:

```text
30 3 * * *
```

Render schedules use **UTC**, so `03:30 UTC` corresponds to **09:00 IST**. The cron job is a cloud process: it does not depend on a laptop, editor or browser session being open. It becomes active only after the blueprint has been deployed and the required services and secrets have been configured.

The first run performs a bounded historical sync. Later runs use Gmail's history cursor to fetch mailbox changes rather than repeatedly downloading the full history. If Gmail no longer accepts the stored cursor, the sync service falls back to a fresh full sync.

## Technology choices

| Layer | Choice | Why it fits this project |
|---|---|---|
| Runtime | Node.js 24.24.0 LTS | Active LTS release; explicitly supported by the OpenAI Node SDK and pinned in `.nvmrc` and `.node-version` |
| Language | TypeScript | Shared types and explicit API/domain contracts |
| API | Express 5.1 | Small, familiar HTTP surface for a single-user application |
| Tests | Vitest 5.1.2 | Supported test runner with current security fixes |
| Frontend | React 19.3.1 + Vite 8.4.4 | Fast dashboard development; same-origin production serving |
| Styling | Tailwind CSS 4.3.5 | Utility-first styling with a small build pipeline |
| UI system | Skeleton React 5.0.7 + Lucide | Design tokens, reusable primitives and consistent iconography |
| UI references | 21st.dev | Source-level React component inspiration; not a runtime dependency |
| Mail | Gmail API + Google OAuth 2.0 | Official mailbox API and delegated user access |
| AI | OpenAI SDK 7.80.0 + Responses API + Structured Outputs | Zod-validated output with `store: false` in the request |
| Data | PostgreSQL + SQL migrations | Durable mail index, OAuth connection, approvals, sessions and audit trail |
| Deployment | Render Web Service + Cron + PostgreSQL | A dashboard and independent scheduled worker in one blueprint |

There is intentionally no Redis/BullMQ dependency in the current single-mailbox build. PostgreSQL state, a worker advisory lock and unique constraints cover the current once-daily workload. A queue can be introduced if the product expands to multiple accounts, frequent concurrent processing or real-time workloads.

## Repository layout

```text
nous-duta/
├── apps/
│   ├── api/
│   │   └── src/
│   │       ├── middleware/       # dashboard authentication
│   │       ├── routes/           # auth, dashboard and privacy endpoints
│   │       ├── services/         # mailbox sync and daily agent
│   │       ├── ai.ts             # structured AI analysis
│   │       ├── config.ts         # validated environment
│   │       ├── db.ts             # PostgreSQL access
│   │       ├── gmail.ts          # Gmail OAuth/API client
│   │       ├── gmail-content.ts  # MIME parsing and reply construction
│   │       ├── crypto-envelope.ts # tested AES-256-GCM envelope
│   │       ├── rotate-encryption-key.ts # transactional data-key rotation
│   │       ├── ops.ts            # privacy-safe operational webhook alerts
│   │       ├── crypto-envelope.ts # tested AES-256-GCM envelope
│   │       ├── rotate-encryption-key.ts # transactional key rotation
│   │       ├── ops.ts            # privacy-safe operational alerts
│   │       ├── security.ts       # sessions and encryption helpers
│   │       ├── server.ts         # API and production static hosting
│   │       └── worker.ts         # scheduled worker entry point
│   └── web/
│       └── src/                  # React dashboard and styling
├── assets/                       # README visuals and diagrams
├── database/                     # SQL schema migrations
├── docs/
│   ├── OPERATIONS.md
│   ├── PRODUCTION-READINESS.md
│   ├── RESEARCH-DECISIONS.md
│   └── SECURITY.md
├── .env.example
├── package.json                  # npm workspaces
└── render.yaml                   # Render services and database blueprint
```

## Run it locally

### Requirements

- Node.js 24.24.0 LTS (the repository pins this version; Node.js 22.12+ or 24.x is accepted by the package engine range).
- npm 11.21.3 (ships with the pinned Node.js 24.24.0 runtime).
- PostgreSQL 15 or newer.
- A Google Cloud project with the Gmail API enabled.
- An OpenAI API key. ChatGPT subscriptions and API billing are separate.

### Install and configure

```bash
git clone https://github.com/powaromkar691-del/nous-duta.git
cd nous-duta
npm ci
Copy-Item .env.example .env
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead of `cp` if preferred.

Create a PostgreSQL database, then fill in `.env`. Generate the encryption key with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Set that value as `TOKEN_ENCRYPTION_KEY`. Keep the same key for every service that reads or writes the same database. If it is lost, encrypted OAuth credentials and mailbox content cannot be decrypted.

### Google OAuth setup

1. Create or select a Google Cloud project.
2. Enable the **Gmail API**.
3. Create an OAuth 2.0 Client ID of type **Web application**.
4. Add the local callback URL to Authorized redirect URIs:

   ```text
   http://localhost:4000/auth/google/callback
   ```

5. Use the matching deployed callback URL after deploying to Render.
6. Review Google's OAuth publishing, verification and restricted-scope requirements before relying on long-lived unattended access or distributing the application.

Before Gmail is connected, the dashboard asks you to acknowledge that message text and selected headers are sent to OpenAI for analysis. Consent can be revoked from Settings; future AI processing and draft approval are then blocked. Revocation does not erase mailbox content already stored in PostgreSQL. The application requests `gmail.readonly` to read and synchronise mail and `gmail.compose` to create approved drafts. Both are classified as restricted Gmail scopes by Google. An External OAuth app left in Testing mode can receive refresh tokens that expire after seven days when these scopes are requested. This is incompatible with unattended daily operation; configure the OAuth app appropriately and complete applicable verification/assessment requirements before production use.

### Start the application

```bash
npm run db:migrate
npm run dev
```

- Vite dashboard: `http://localhost:5173`
- API: `http://localhost:4000`
- Health check: `http://localhost:4000/health`

Sign in using `DASHBOARD_PASSWORD`, then connect Gmail from the dashboard.

Useful commands:

```bash
npm run typecheck
npm run test
npm run build
```

## Configuration

See [`.env.example`](.env.example) for the full template.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `DASHBOARD_PASSWORD` | Single-user dashboard password (minimum 12 characters) |
| `SESSION_SECRET` | Session signing secret (minimum 32 characters) |
| `TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte AES-256-GCM key |
| `GOOGLE_CLIENT_ID` | Google OAuth Web Client ID |
| `GOOGLE_CLIENT_SECRET` | Google OAuth Web Client Secret |
| `GOOGLE_REDIRECT_URI` | Exact OAuth callback URL |
| `OPENAI_API_KEY` | OpenAI Platform API key |
| `OPENAI_MODEL` | Model ID; defaults to `gpt-6-luna` and can be changed after evaluation |
| `TIMEZONE` | IANA timezone; defaults to `Asia/Kolkata` |
| `INITIAL_SYNC_DAYS` | Initial lookback window; defaults to `90` |
| `MAX_EMAILS_TO_SYNC` | Upper bound on messages fetched in one worker execution |
| `MAX_AI_EMAILS_PER_RUN` | Upper bound on pending emails analysed in one run |
| `AI_EMAIL_CONCURRENCY` | Bounded AI request concurrency |
| `SENDING_POLICY` | Currently fixed to `review` |
| `SCHEDULED_JOB_ENABLED` | Dashboard attestation; defaults to `false` and should be `true` only after verifying the deployed cloud cron |
| `OPS_WEBHOOK_URL` | Optional trusted HTTPS JSON webhook for privacy-safe operational failure alerts |
| `TOKEN_ENCRYPTION_KEY_NEXT` | Temporary new key used only by the transactional key-rotation command; never leave it configured after rotation |

## Deploy to Render

The root [`render.yaml`](render.yaml) defines the cloud services. The web service runs versioned SQL migrations in Render's pre-deploy phase; the scheduled worker does not run schema migrations each morning:

- A Web Service for the dashboard and API.
- A Cron Job for the daily agent run.
- A managed PostgreSQL database shared by both services.

The blueprint creates the database and injects its connection string. Supply the Google OAuth credentials, OpenAI API key, dashboard password, app URL and encryption key as Render environment variables. Use the same `TOKEN_ENCRYPTION_KEY`, Google OAuth configuration and OpenAI key in the web and cron services. Do not commit secret values.

Before connecting a real mailbox, verify the OAuth publishing status and callback URL. After deployment, check the web service health endpoint and manually trigger the cron once to inspect the run logs before relying on the daily schedule.

## Security & privacy

Security notes and data-flow details are documented in [`docs/SECURITY.md`](docs/SECURITY.md). The deployed application also serves a public [privacy notice](/privacy.html) describing Gmail access, OpenAI processing, storage, consent, export, deletion, and retention. See the [operations runbook](docs/OPERATIONS.md) for backup/restore and key-rotation procedures.

- OAuth tokens, message content and analysis are encrypted before they are stored in PostgreSQL.
- The browser does not receive OAuth refresh tokens, Google client secrets, database credentials or the OpenAI API key.
- Dashboard sessions are server-side and backed by PostgreSQL.
- Login attempts are rate-limited; security headers are enabled; state-changing API requests use a same-origin check.
- Email content is treated as untrusted data. The model receives no tools and cannot execute mailbox operations.
- `store: false` is set for Responses API calls. This does not disable all abuse-monitoring retention; review your OpenAI data controls before using sensitive mail.
- The Gmail scopes are restricted scopes. Review Google verification and security-assessment requirements before any public distribution.
- A separate consent record is required before connecting Gmail and before each AI processing batch. Revoking consent blocks future analyses and draft approvals; use the Settings deletion control to remove stored application data.

**Data-flow choice:** message text and selected metadata are sent from your server to the OpenAI API for analysis. Only connect an account after reviewing this flow and the applicable provider retention policies.

## Quality checks

GitHub Actions runs TypeScript checks, unit tests, a strict dependency audit, production builds, and PostgreSQL migration integration checks. CodeQL and Dependabot add static analysis and dependency update proposals. CI does not mutate or commit dependency files. Run the application checks locally with `npm run check`.

## Current status and known limits

The repository's TypeScript checks, unit tests, dependency audit and production build pass in GitHub Actions. A live end-to-end production deployment is not yet verified: Google OAuth, PostgreSQL migrations against the Render database, real mailbox synchronization, OpenAI calls and the scheduled Render execution still need environment-backed validation.

Current limits:

- One Gmail account is supported.
- Attachment contents are not analysed.
- Scheduled processing is once daily, not real-time push processing.
- Bounce notices are flagged for review; alternate recipient discovery is not automated.
- Replies are suggestions. No message is automatically sent.
- A model response is a suggestion, not a source of truth; review dates, recipients and commitments before approving drafts.
- Data export and local deletion are implemented. Production database backups, retention, and restore drills remain dependent on the selected hosting plan and must be verified separately.
- Automated tests cover message parsing, RFC 822 draft construction, AI policy rules, and AES-256-GCM encryption behaviour; CI also applies migrations to disposable PostgreSQL. Mocked OAuth, real-provider and browser end-to-end suites remain future work.

## Design references

- [Skeleton React](https://www.skeleton.dev/docs/react/get-started/introduction) — design system and React components.
- [21st.dev](https://21st.dev/) — React/Tailwind component and interaction patterns.
- [Lucide](https://lucide.dev/) — icons.

## Technical references

The architecture follows the primary documentation for the dependencies and integrations used here:

- [Node.js release schedule](https://nodejs.org/en/about/previous-releases)
- [React versions](https://react.dev/versions)
- [Gmail API synchronization](https://developers.google.com/workspace/gmail/api/guides/sync)
- [Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Google OAuth 2.0](https://developers.google.com/identity/protocols/oauth2)
- [Render Cron Jobs](https://render.com/docs/cronjobs)
- [Render PostgreSQL](https://render.com/docs/postgresql-creating-connecting)
- [OpenAI model catalogue](https://developers.openai.com/api/docs/models)
- [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

For the reasoning behind the current stack and trade-offs, see [`docs/RESEARCH-DECISIONS.md`](docs/RESEARCH-DECISIONS.md).

---

<div align="center">
  <p><strong>NousDūta</strong> · Intelligence in motion.</p>
  <sub>Built for a quieter inbox and clearer next steps.</sub>
</div>

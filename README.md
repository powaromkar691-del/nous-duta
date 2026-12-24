<div align="center">
  <img src="assets/nousduta-mark.svg" alt="NousDūta — Intelligence in Motion" width="520" />
  <br />
  <h1>NousDūta</h1>
  <p><strong>A more considered way to manage your inbox.</strong></p>
  <p>Important conversations, open commitments, and replies that need attention — brought into one quieter workspace.</p>
  <p>
    <a href="https://github.com/powaromkar691-del/nous-duta/actions/workflows/ci.yml"><img src="https://github.com/powaromkar691-del/nous-duta/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/powaromkar691-del/nous-duta/actions/workflows/codeql.yml"><img src="https://github.com/powaromkar691-del/nous-duta/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/powaromkar691-del/nous-duta?style=flat" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Node.js-24_LTS-43853d?logo=node.js&logoColor=white" alt="Node.js 24 LTS" />
    <img src="https://img.shields.io/badge/TypeScript-7.x-3178c6?logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/mailbox-Gmail_only-ea4335?logo=gmail&logoColor=white" alt="Gmail only" />
    <img src="https://img.shields.io/badge/policy-owner_opt_in_auto_send-18243c" alt="Owner opt-in automatic replies" />
  </p>
  <p>
    <a href="#what-nousdūta-does">What it does</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#get-started">Get started</a> ·
    <a href="#self-hosting-on-render">Self-hosting</a> ·
    <a href="#contributing">Contributing</a> ·
    <a href="docs/TESTING.md">Testing</a> ·
    <a href="docs/RELEASING.md">Releasing</a> ·
    <a href="https://github.com/powaromkar691-del/nous-duta/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22">Good first issues</a>
  </p>
</div>

---

> Email should not become another job. NousDūta is a self-hosted, single-user Gmail assistant that turns a busy mailbox into a clearer view of what matters — while leaving the final decision with its owner.

## What NousDūta does

NousDūta connects to one Gmail account, builds a working index of recent messages, and helps the mailbox owner decide what deserves attention.

| Capability | Current behaviour |
|---|---|
| Gmail connection | Server-side Google OAuth with offline access |
| Initial mailbox scan | Paginated lookback scan (90 days by default) |
| Ongoing synchronisation | Gmail History API with cursor-expiry recovery |
| Email intelligence | Structured categories, priority, summaries, action items and explicitly stated dates |
| Reply suggestions | Contextual proposals for inbound messages that appear to need a response |
| Human review | Edit, approve or reject proposals in the dashboard |
| Gmail Draft creation | An approved proposal is saved as a Gmail Draft |
| Automatic replies | Optional owner opt-in; exact allowlist, selected categories, 95% confidence and daily cap |
| Delivery failures | Common bounce notifications are flagged for attention |
| Retry handling | Exponential retry schedule and dead-letter state for repeated analysis failures |
| Privacy controls | Explicit AI-processing consent, export, consent revocation and local data deletion |
| Operations | Run history, audit events, readiness checks and privacy-safe failure notifications |
| Encryption | AES-256-GCM for stored OAuth credentials, message bodies, analyses and proposed replies |

### A deliberate permission boundary

The product is **review-first by default**. Automatic sending is a separate, owner-controlled opt-in in Settings and starts disabled. The owner must explicitly enable it, type `ENABLE_AUTO_SEND`, and maintain an exact allowlist containing both the original sender and the actual Reply-To/From recipient (when these differ). The owner can restrict eligible replies to personal, work, and academic categories and set a rolling daily cap (1–20).

Even when enabled, the worker only considers a fresh (under 24 hours), latest unanswered inbound message whose recipient exactly matches the allowlist, whose category is selected, and whose model confidence is at least 95%. Spam, trash, drafts, bounces, promotions, newsletters, notifications, finance, shopping, travel and other unselected categories remain review-only. The worker re-checks the live Gmail thread immediately before sending. All sends are audited. A timeout after a send request is treated as ambiguous, is never retried automatically, and requires the owner to check Gmail Sent and reconcile it in the dashboard.

The OAuth `gmail.compose` scope technically grants broader Gmail capability than draft creation alone. The application calls `users.messages.send` only inside this explicit, policy-gated owner opt-in path; it does not expose a general-purpose send endpoint. Disabling automation or revoking AI consent prevents future automatic sends. Delete, archive, forward and label-mutation workflows remain unavailable.

## Product principles

- **Useful over noisy.** Surface a conversation, deadline or commitment that needs attention.
- **Context before copy.** Suggestions should be grounded in the message and thread context available to the application.
- **A person stays in control.** The default is manual review; the owner separately authorizes a narrow automatic-reply policy.
- **Mail is data, not authority.** Email text, quoted content, signatures, HTML and links are untrusted input.
- **Quiet automation.** The worker can run in the cloud without the developer's computer being online.

## Architecture

<p align="center">
  <img src="assets/architecture.svg" alt="NousDūta architecture: React dashboard, Express API, worker, Gmail, OpenAI and PostgreSQL" width="100%" />
</p>

```mermaid
flowchart LR
    U[Mailbox owner] --> D[React dashboard]
    D --> A[Express API]
    C[Cloud cron] --> W[Daily worker]
    W --> G[Gmail API]
    G --> S[Sync and normalise]
    S --> DB[(PostgreSQL)]
    S --> AI[OpenAI Responses API]
    AI --> R[Structured triage and reply proposal]
    R --> DB
    DB --> D
    D -->|Explicit approval| A
    A -->|Create Gmail Draft after approval| G
    D -->|Owner opt-in policy settings| A
    W -->|Send only if every policy check passes| G
    W -->|Owner-opt-in policy gate only| G
```

### Daily execution

The optional Render Blueprint defines the intended daily schedule:

```text
30 3 * * *
```

Render cron schedules use UTC; `03:30 UTC` corresponds to `09:00 Asia/Kolkata`. A cloud worker does not depend on a laptop or browser session. The schedule becomes active only after an operator has deployed and verified the cloud resources.

The first run performs a bounded historical sync. Later runs use Gmail's history cursor instead of repeatedly downloading the entire mailbox. If Gmail expires the cursor, the sync process falls back to a full-sync recovery path.

## Technology

| Layer | Technology |
|---|---|
| Runtime | Node.js 24 LTS |
| Language | TypeScript |
| API | Express 5 |
| Frontend | React 19 + Vite |
| Styling | Tailwind CSS 4 + Skeleton React |
| Icons | Lucide |
| Mail | Gmail API + Google OAuth 2.0 |
| AI | OpenAI Node SDK + Responses API + Structured Outputs |
| Persistence | PostgreSQL + versioned SQL migrations |
| Tests | Vitest + PostgreSQL integration in GitHub Actions |
| Security automation | npm audit, CodeQL and Dependabot |
| Optional self-hosting reference | Render Web Service + Cron + PostgreSQL |

The current single-mailbox workload does not require Redis/BullMQ. PostgreSQL state, unique constraints, bounded batches and advisory locks keep the deployment simpler. A dedicated queue can be introduced if measurable concurrency or throughput needs justify the added operations surface.

## Get started

### Requirements

- Node.js 24 LTS (exact version pinned in `.node-version` and `.nvmrc`).
- npm 11.
- PostgreSQL 15 or newer.
- Git.
- A Google Cloud project with Gmail API enabled and OAuth credentials.
- An OpenAI Platform API key for live analysis. API billing is separate from ChatGPT.

### Clone and install

```bash
git clone https://github.com/powaromkar691-del/nous-duta.git
cd nous-duta
npm ci
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Create a **disposable local PostgreSQL database** and configure `.env`. Generate fresh local secrets:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Use the first value for `TOKEN_ENCRYPTION_KEY` and the second for `SESSION_SECRET`. Set a strong, unique `DASHBOARD_PASSWORD`. Never use the maintainer's credentials, mailbox, API keys or production database.

### Configure local Google OAuth

1. Create your own Google Cloud project and enable the Gmail API.
2. Create an OAuth Client ID of type **Web application**.
3. Add this local authorised redirect URI:

   ```text
   http://localhost:4000/auth/google/callback
   ```

4. Add your own dedicated test Gmail account as an allowed test user if required.
5. Put the client ID and secret in your local `.env`.

The application currently requires the restricted scopes `gmail.readonly` and `gmail.compose`. The owner-opt-in reply feature uses the existing `gmail.compose` scope; no broader Gmail scope is added. An External OAuth application left in Testing mode may receive refresh tokens that expire after seven days for these scopes. That is not suitable for unattended use. Review Google's current publishing, restricted-scope verification and security-assessment requirements before connecting a long-lived mailbox.

### Configure OpenAI

Create a key in your own OpenAI Platform project and set `OPENAI_API_KEY` in `.env`. Choose a model enabled for your API project that supports the Structured Outputs interface used by the application. Validate model availability and behaviour before changing `OPENAI_MODEL`.

### Run locally

Run the versioned database migrations and start the API and Vite dashboard:

```bash
npm run db:migrate
npm run dev
```

| Local URL | Purpose |
|---|---|
| http://localhost:5173 | React dashboard |
| http://localhost:4000/health | API liveness |
| http://localhost:4000/ready | Database/schema readiness |

Useful quality commands:

```bash
npm run typecheck
npm test
npm run build
npm run check
npm audit --audit-level=high
```

See [Local development](docs/DEVELOPMENT.md) for the complete setup and test guidance.

## Configuration

See [`.env.example`](.env.example) for the complete template.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `DASHBOARD_PASSWORD` | Single-user workspace password |
| `SESSION_SECRET` | Server-side session signing secret |
| `TOKEN_ENCRYPTION_KEY` | Canonical base64-encoded 32-byte AES-256-GCM key |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth Web Client credentials |
| `GOOGLE_REDIRECT_URI` | Exact OAuth callback URL |
| `OPENAI_API_KEY` | OpenAI Platform API key |
| `OPENAI_MODEL` | Configurable model ID |
| `TIMEZONE` | IANA timezone; defaults to `Asia/Kolkata` |
| `INITIAL_SYNC_DAYS` | Initial lookback window; defaults to 90 |
| `MAX_EMAILS_TO_SYNC` | Maximum messages fetched per worker execution |
| `MAX_AI_EMAILS_PER_RUN` | Maximum messages analysed per execution |
| `AI_EMAIL_CONCURRENCY` | Bounded concurrent AI requests |
| `SCHEDULED_JOB_ENABLED` | Dashboard attestation; keep false until the cloud schedule is actually verified |
| `OPS_WEBHOOK_URL` | Optional HTTPS endpoint for privacy-safe run failure alerts |
| `TOKEN_ENCRYPTION_KEY_NEXT` | Temporary new key used only during key rotation |

## Self-hosting on Render

The repository includes an optional [`render.yaml`](render.yaml) Blueprint. **This is documentation and infrastructure-as-code for an operator to use later; it does not deploy anything by itself.** Contributors can run and test NousDūta locally without a Render account.

When you are ready to deploy your own fork:

1. Fork this repository and connect your fork to your own Render account.
2. In Render, choose **New → Blueprint**, select your fork and the branch to deploy, and point it to `render.yaml`.
3. Review the complete infrastructure plan, regions, instance sizes, database plan and expected costs before applying it. Do not approve resources you do not understand.
4. Provide the manual secrets requested for the Web Service and Cron Job. Both processes must use the **same** `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, Google OAuth client credentials, redirect URI, and OpenAI API key. Use a strong dashboard password. Never commit values to Git.
5. Set the Web Service `APP_BASE_URL` to its public HTTPS URL. Set `GOOGLE_REDIRECT_URI` to `https://YOUR-SERVICE.onrender.com/auth/google/callback` and add that exact URL to the Google OAuth client's authorised redirect URIs.
6. Wait for the Web Service pre-deploy migration command to complete. The Cron Job should run the worker command and use the same database and secrets.
7. Verify `/health` and `/ready`, connect a dedicated Gmail test account, and manually run the worker once. Inspect the agent run record and cron logs before relying on the daily schedule.
8. Only after confirming the cron service is active and the 09:00 IST run has succeeded should you set `SCHEDULED_JOB_ENABLED=true` on the Web Service. This variable is a dashboard status attestation; it does not create or enable a scheduler.

The Blueprint uses UTC scheduling. Keep the schedule at `30 3 * * *` for 09:00 Asia/Kolkata. Check the current Render plan's pricing, backup/PITR support and retention; do not assume that a backup or restore process exists until it has been tested.

The maintainer's existing Render environment is separate. A forked deployment should use resources and credentials owned by the person deploying it.

## Security and privacy

- OAuth tokens, email bodies, analyses and proposed replies are encrypted before they are stored in PostgreSQL.
- Browser code never receives the Google refresh token, OAuth client secret, database URL or OpenAI API key.
- Dashboard sessions are server-side. State-changing API calls use same-origin checks; login, API actions, manual runs and destructive deletion have rate limits.
- Message content is untrusted input. The model has no Gmail tools and cannot perform mailbox actions.
- OpenAI requests use `store: false`; this does not disable all provider abuse-monitoring retention. Review OpenAI data controls before processing sensitive mail.
- Consent can be revoked. Settings also provides a JSON export and password-confirmed deletion of local application data; local deletion does not delete messages or Gmail Drafts inside Google.
- Individual message analysis uses bounded retries. Repeated failures are isolated in a dead-letter state and can be retried explicitly.
- The application does not automatically expire stored mailbox content. The owner controls deletion and must separately verify database backup retention and restore procedures.

Read the [security policy](SECURITY.md), [privacy notice](apps/web/public/privacy.html), and [operations runbook](docs/OPERATIONS.md) before connecting a personal mailbox.

## Open-source project status

NousDūta is public under the **MIT License**. It is an actively developed single-user project, not yet a supported multi-tenant SaaS product. The public repository is intended for developers to inspect, run in their own environment, report issues and contribute improvements.

Before using real personal or business correspondence, complete the environment-specific acceptance checks: Google OAuth publishing/verification, real Gmail and OpenAI integration tests, database backup/restore, deletion/revocation tests, and scheduled-worker verification. See [Production readiness](PRODUCTION-READINESS.md).

## Contributing

Contributions from developers everywhere are welcome.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
- Review the [architecture](docs/ARCHITECTURE.md), [API reference](docs/API.md), [development guide](docs/DEVELOPMENT.md), and [roadmap](ROADMAP.md).
- Use the bug and feature templates when opening issues.
- Follow the [Code of Conduct](CODE_OF_CONDUCT.md).
- Report vulnerabilities privately using [SECURITY.md](SECURITY.md), never as a public issue.

A focused pull request with tests and clear reasoning is more useful than a large unreviewable rewrite. The project is maintainer-led and reviews are best-effort; no response-time SLA is promised.

## Repository documentation

| Document | Purpose |
|---|---|
| [Contributing](CONTRIBUTING.md) | Local setup, standards and pull-request workflow |
| [Code of Conduct](CODE_OF_CONDUCT.md) | Community expectations |
| [Security](SECURITY.md) | Private vulnerability reporting |
| [Support](SUPPORT.md) | Where to ask questions and report issues |
| [Governance](GOVERNANCE.md) | Project decision-making and maintainer model |
| [Architecture](docs/ARCHITECTURE.md) | Components, data flow and trust boundaries |
| [API reference](docs/API.md) | Current dashboard/API endpoints |
| [Development](docs/DEVELOPMENT.md) | Local environment and test commands |
| [Operations](docs/OPERATIONS.md) | Backup, restore, alerts and key rotation |
| [Roadmap](ROADMAP.md) | Open engineering priorities |
| [Production readiness](PRODUCTION-READINESS.md) | Repository controls vs live acceptance gates |
| [Technology decisions](docs/RESEARCH-DECISIONS.md) | Stack rationale and references |

## License

NousDūta is released under the [MIT License](LICENSE). By submitting a contribution, you agree that it may be distributed under the same license.

# Local development

This guide is for contributors working on their own installation. It does not deploy or modify the project owner's Render services.

## Requirements

- Node.js 24 LTS (the repository pins the exact patch in `.node-version` and `.nvmrc`).
- npm 11.
- PostgreSQL 15+.
- Git.
- Google Cloud Gmail API OAuth credentials and an OpenAI Platform API key only for live integration testing.

The type-check, unit-test, and build commands can run without Google or OpenAI credentials. The API process validates its environment at startup, so supply valid local credentials to run the complete app.

## Clone and install

```bash
git clone https://github.com/powaromkar691-del/nous-duta.git
cd nous-duta
npm ci
```

On Windows PowerShell, create the environment file with:

```powershell
Copy-Item .env.example .env
```

Do not use the maintainer's credentials or production database. Create a disposable local PostgreSQL database and a separate Google test account.

## Generate local secrets

Generate a unique key for AES-256-GCM:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Generate session and dashboard secrets:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Put the generated values only in your local `.env`. Never commit them.

## PostgreSQL

Create a disposable database named `nousduta_dev` and set `DATABASE_URL` to its connection string. Example for a local PostgreSQL server:

```text
postgresql://postgres:your-local-password@localhost:5432/nousduta_dev
```

Run the versioned migrations:

```bash
npm run db:migrate
```

Migrations are append-only. Add a new numbered SQL file for schema changes; do not edit migrations already applied by another environment.

## Configure Google OAuth (optional for unit-test-only work)

1. Create your own Google Cloud project and enable the Gmail API.
2. Create a Web application OAuth client.
3. Add `http://localhost:4000/auth/google/callback` as an authorized redirect URI.
4. Configure an appropriate OAuth audience and add your own Gmail test account.
5. Enter the client ID, client secret, and callback URL in your local `.env`.

The app currently requires the restricted Gmail scopes `gmail.readonly` and `gmail.compose`. OAuth Testing mode may issue refresh tokens that expire after seven days for these scopes. Do not assume a Testing-mode configuration is suitable for unattended runs. Review Google's current OAuth verification and restricted-scope security-assessment requirements for your intended use.

Use a mailbox created specifically for development. The test account must not contain personal or third-party confidential correspondence.

## Configure OpenAI (optional for unit-test-only work)

Create an API key in your own OpenAI Platform project and set `OPENAI_API_KEY` in your local `.env`. API usage has separate billing from a ChatGPT subscription.

The model is configured by `OPENAI_MODEL`. Choose a model enabled for your API project and validate its Structured Outputs support before changing the default. Do not add model-specific assumptions without tests.

## Start the app

Set at least the required values in `.env`:

- `APP_BASE_URL=http://localhost:5173`
- `GOOGLE_REDIRECT_URI=http://localhost:4000/auth/google/callback`
- `TOKEN_ENCRYPTION_KEY` to your generated 32-byte base64 key
- `DASHBOARD_PASSWORD` to a strong local password
- `SESSION_SECRET` to a unique random value
- `DATABASE_URL` to the disposable database

Then:

```bash
npm run dev
```

Open http://localhost:5173. The Vite development server proxies `/api` and `/auth` to the Express API on port 4000.

## Quality commands

```bash
npm run typecheck
npm test
npm run build
npm run check
npm audit --audit-level=high
```

To validate schema changes against PostgreSQL, run migrations against a clean disposable database. GitHub Actions does this in an ephemeral PostgreSQL 16 service.

## Test data and privacy

- Use synthetic messages or your own dedicated test mailbox.
- Never add raw Gmail message bodies, headers, attachments, or real addresses to fixtures, screenshots, issue reports, or pull requests.
- Never paste secrets into GitHub Copilot/AI prompts or public code review services.
- The application stores email message content and analysis in PostgreSQL. Treat local backups and exports as sensitive personal data.
- Delete your local test data when it is no longer needed.

## Useful files

- [Architecture](ARCHITECTURE.md)
- [API reference](API.md)
- [Security policy](../SECURITY.md)
- [Operations and recovery](OPERATIONS.md)
- [Production readiness gates](../PRODUCTION-READINESS.md)
- [Contributing](../CONTRIBUTING.md)

# Contributing to NousDūta

Thank you for considering a contribution. NousDūta is an open-source, single-mailbox Gmail assistant. The project values clear engineering, privacy, predictable behaviour, and human control over every mailbox mutation.

## Before you start

- Read the [README](README.md), [architecture notes](docs/ARCHITECTURE.md), [security policy](SECURITY.md), and [operations runbook](docs/OPERATIONS.md).
- Search existing issues and pull requests before opening a new one.
- For a substantial feature, open an issue first so the scope and design can be discussed.
- Never use the maintainer's mailbox, production database, OAuth credentials, or API keys for development.

## Development environment

Supported baseline:

- Node.js 24 LTS (the exact patch is pinned in `.node-version` and `.nvmrc`).
- npm 11.
- PostgreSQL 15 or newer.
- A separate Google Cloud OAuth project and test Gmail account for end-to-end integration work.
- An OpenAI Platform API key for live AI integration tests; API billing is separate from ChatGPT.

Follow [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the complete local setup. A developer can run type checks, unit tests, and frontend/backend builds without Google or OpenAI credentials. A local PostgreSQL instance is required for migration/integration testing.

## Contribution workflow

1. Fork the repository.
2. Create a focused branch from the current `main`, for example `feat/thread-context`, `fix/oauth-refresh`, or `docs/local-setup`.
3. Keep the change small enough to review independently.
4. Add or update tests for behaviour changes.
5. Update documentation, environment examples, and migration notes where applicable.
6. Run `npm run check` and, when changing SQL, run `npm run db:migrate` against a disposable local database.
7. Push your branch and open a pull request against `main`.

Do not work directly on `main`. Do not commit generated build output, local database dumps, message exports, screenshots containing private email, or any credentials.

## Engineering standards

- TypeScript is strict. Prefer explicit types and narrow interfaces.
- Keep provider integrations behind service modules. Avoid scattering Gmail or OpenAI SDK calls through route handlers and React components.
- Treat all email text, headers, HTML, URLs, attachments, and quoted content as untrusted data.
- Do not give the model tools that can send, delete, archive, forward, or otherwise mutate a mailbox.
- Keep the review-first boundary: the app may create a Gmail Draft only after explicit approval. It must not send the draft.
- Make background work idempotent. Use database constraints and transactional state changes rather than relying on UI disabling.
- Add timeouts, bounded retries, safe error classification, and observability for external-provider calls.
- Never log message bodies, subjects, recipients, OAuth tokens, cookies, encryption keys, or raw provider request/response payloads.
- Keep secrets in local environment variables or a secret manager. Never paste them into issues, pull requests, commits, screenshots, or CI logs.

## Database migrations

- Add a new numbered SQL file under `database/`; never edit a migration that may already have been applied.
- Make migrations safe to apply once under the migration lock.
- Add the new migration name to the readiness checks and PostgreSQL CI assertion list.
- Include indexes for new query paths and consider write amplification on mailbox tables.
- Test migrations against a clean PostgreSQL database and, where relevant, against a database created from the previous migration set.
- Do not run migrations against a personal or production database during review.

## Tests and quality gates

Run from the repository root:

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run check
```

The GitHub Actions pipeline additionally runs `npm audit --audit-level=high` and applies every SQL migration to an ephemeral PostgreSQL service. CodeQL and Dependabot provide ongoing security analysis and dependency update proposals.

A green unit-test suite does not replace live integration testing. Do not claim that Gmail OAuth, OpenAI, production backups, or cloud scheduling were tested unless the evidence is included in the PR.

## Pull request expectations

A good PR explains:

- The problem and why the change is needed.
- The chosen approach and any alternatives considered.
- User-visible and security/privacy impact.
- Tests run, including the result.
- Database migration or configuration changes.
- Operational impact, rollback approach, and new environment variables.

Use the repository pull-request template. Link related issues with GitHub keywords such as `Closes #123`.

## Scope and deployment

The repository includes a Render Blueprint as an optional self-hosting reference. Contributions should not silently create or modify hosted resources. Any change to `render.yaml`, required secret names, service topology, database plan, region, or cron schedule needs an issue explaining the operational impact and maintainer approval.

## Commit style

Use clear, imperative commit messages. Conventional prefixes are encouraged:

- `feat:` new functionality
- `fix:` bug fix
- `docs:` documentation
- `test:` tests
- `refactor:` internal restructuring
- `security:` security/privacy improvement
- `build:` tooling and dependency changes

## Community

Be respectful, specific, and constructive. Follow the [Code of Conduct](CODE_OF_CONDUCT.md). For security issues, do not open a public issue; follow [SECURITY.md](SECURITY.md).

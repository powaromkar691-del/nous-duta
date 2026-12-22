# Security policy

NousDūta handles private email content and OAuth credentials. Security reports are welcome and should be handled privately.

## Supported versions

| Version | Security updates |
|---|---|
| Latest `main` branch | Best effort |
| Older commits and forks | Not guaranteed |

Use the latest supported code before reporting a vulnerability. The project is currently a single-user, self-hosted application and is not a hosted multi-tenant service.

## Reporting a vulnerability

**Do not open a public GitHub issue, discussion, pull request, or commit containing an exploitable vulnerability or private data.**

1. Use GitHub's **Report a vulnerability** option in the repository Security tab / Advisories page if private vulnerability reporting is enabled.
2. If that option is unavailable, contact the maintainer privately through https://github.com/powaromkar691-del and ask for a secure disclosure channel. Do not publish exploit details while arranging contact.
3. Include affected commit or version, impact, reproduction steps, and a proposed mitigation if available.
4. Use synthetic examples. Never include a real email, OAuth token, API key, session cookie, database URL, or personal mailbox export.

Please allow maintainers reasonable time to investigate and prepare a fix before public disclosure. We will coordinate disclosure with the reporter where practical.

## In-scope areas

Examples include authentication/session handling, OAuth state/token storage, authorization bypass, exposure of mailbox data, unsafe database operations, prompt-injection paths that create unintended actions, cross-site scripting, request forgery, and dependency vulnerabilities that affect this application.

## Safe-harbour expectations

Security research must avoid accessing, modifying, or exfiltrating data that does not belong to you. Test only against your own local installation, test Gmail account, and test cloud resources. Do not conduct denial-of-service testing against shared infrastructure.

## Secrets accidentally committed

If a credential is committed, assume it is compromised. Revoke or rotate it with the provider immediately, then notify the maintainer privately. Removing the value in a later commit does not make the credential safe.

# Roadmap

This roadmap describes possible work, not a promise that every feature will ship. Please open an issue before starting a substantial item.

## Near-term priorities

- [x] Gmail sync fixtures for pagination, history cursor expiry and deletion recovery.
- [x] Mocked browser smoke tests for login, consent, draft approval, export, deletion safeguards and mobile navigation.
- [ ] Live Gmail OAuth lifecycle checks: refresh-token refresh, reconnect, revocation and provider errors.
- [x] Extend mocked browser coverage to workspace filters, pagination, activity retries, automatic-reply validation, consent revocation, accessibility and reduced-motion checks ([issue #14](https://github.com/powaromkar691-del/nous-duta/issues/14)).
- [x] Add an explicit opt-in live Gmail integration harness for a dedicated test mailbox and isolated PostgreSQL database; provider-backed execution remains an external acceptance gate ([issue #15](https://github.com/powaromkar691-del/nous-duta/issues/15)).
- [x] Add MIME fixtures for empty/missing multipart branches, malformed Base64URL, quoted-printable UTF-8, incomplete HTML and RFC 2231 attachment filenames ([good first issue #16](https://github.com/powaromkar691-del/nous-duta/issues/16)).
- [ ] Metrics for provider latency, quota errors, retry backlog, dead-letter count, and scheduled-run duration.
- [ ] Configurable mailbox data retention policy with explicit user control.
- [ ] Backup/restore automation selected by the deployment operator.
- [ ] Expand Gmail MIME parser edge-case fixtures for nested multipart and inline attachments ([good first issue #13](https://github.com/powaromkar691-del/nous-duta/issues/13)).

## Later exploration

- [ ] Gmail push notifications via Google Pub/Sub for lower-latency updates.
- [ ] Thread-level context windows for more consistent reply suggestions.
- [ ] Additional email providers behind a provider-neutral interface.
- [ ] Multi-account support with proper per-user identity, tenant isolation, and consent records.
- [ ] Optional local/private model processing for privacy-sensitive deployments.

## Non-goals for the current release

- General-purpose, unrestricted, or model-directed email sending. The current release includes only a separate owner-opt-in automatic-reply path with an exact recipient allowlist, selected categories, a confidence threshold, a freshness window, a daily cap, audit records, and no automatic retry after an ambiguous send.
- Unreviewed forwarding or other external communication outside the bounded owner-authorized reply policy.
- Deleting or modifying Gmail messages.
- Multi-tenant hosted SaaS operation without a separate security and tenancy redesign.

## Maintainer and release operations

- [ ] Publish the first stable tagged release after the external acceptance gates in [PRODUCTION-READINESS.md](PRODUCTION-READINESS.md) that apply to the release are reviewed.
- [x] Add a manually invoked release workflow that checks the package version, changelog entry, quality gates, and database migrations before publishing a GitHub Release.
- [ ] Keep release notes, migration requirements, OAuth scope changes, and known limitations current for every release.
- [ ] Review incoming issues and pull requests regularly; close or label stale reports with an explanation rather than leaving contributors without a response.

# Roadmap

This roadmap describes possible work, not a promise that every feature will ship. Please open an issue before starting a substantial item. Completed repository work is marked separately from provider-backed acceptance, which requires dedicated external accounts and evidence.

## Near-term priorities

- [x] Gmail sync fixtures for pagination, history cursor expiry and deletion recovery.
- [x] Mocked browser smoke tests for login, consent, draft approval, export, deletion safeguards and mobile navigation.
- [ ] Complete provider-backed Gmail OAuth lifecycle acceptance: refresh-token refresh, reconnect, revocation and provider errors using a dedicated test mailbox and OAuth project ([issue #15](https://github.com/powaromkar691-del/nous-duta/issues/15)).
- [x] Extend mocked browser coverage to workspace filters, pagination, activity retries, automatic-reply validation, consent revocation, accessibility and reduced-motion checks ([issue #14](https://github.com/powaromkar691-del/nous-duta/issues/14)).
- [x] Add an opt-in live Gmail integration harness and manual GitHub Actions workflow for a dedicated test mailbox and isolated PostgreSQL database. The provider-backed run remains an external acceptance gate ([issue #15](https://github.com/powaromkar691-del/nous-duta/issues/15)).
- [x] Add MIME fixtures for empty/missing multipart branches, malformed Base64URL, quoted-printable UTF-8, incomplete HTML and RFC 2231 attachment filenames ([issue #16](https://github.com/powaromkar691-del/nous-duta/issues/16)).
- [ ] Add operational metrics for provider latency, quota errors, retry backlog, dead-letter count and scheduled-run duration.
- [ ] Implement a configurable mailbox data-retention policy with explicit owner control.
- [ ] Add operator-selected backup/restore automation and verify it against the actual hosting plan.
- [ ] Keep release notes, migration requirements, OAuth scope changes and known limitations current for every release.

## Later exploration

- [ ] Gmail push notifications via Google Pub/Sub for lower-latency updates.
- [ ] Thread-level context windows for more consistent reply suggestions.
- [ ] Additional email providers behind a provider-neutral interface.
- [ ] Multi-account support with proper per-user identity, tenant isolation and consent records.
- [ ] Optional local/private model processing for privacy-sensitive deployments.

## Non-goals for the current release

- General-purpose, unrestricted, or model-directed email sending. The current release includes only a separate owner-opt-in automatic-reply path with an exact recipient allowlist, selected categories, a confidence threshold, a freshness window, a daily cap, audit records and no automatic retry after an ambiguous send.
- Unreviewed forwarding or other external communication outside the bounded owner-authorized reply policy.
- Deleting or modifying Gmail messages.
- Multi-tenant hosted SaaS operation without a separate security and tenancy redesign.

## Maintainer and release operations

- [x] Add a manually invoked release workflow that checks the package version, changelog entry, quality gates and database migrations before publishing a GitHub Release.
- [ ] Publish the first stable tagged release only after applicable external acceptance gates in [PRODUCTION-READINESS.md](PRODUCTION-READINESS.md) have evidence.
- [ ] Review incoming issues and pull requests regularly; close or label stale reports with an explanation rather than leaving contributors without a response.

# Roadmap

This roadmap describes possible work, not a promise that every feature will ship. Please open an issue before starting a substantial item.

## Near-term priorities

- [ ] Gmail end-to-end test harness with a dedicated test account and mocked provider boundaries.
- [ ] Browser-level tests for login, consent, draft approval, export, and deletion.
- [ ] OAuth lifecycle tests: refresh-token persistence, reconnect, revocation, and provider errors.
- [ ] Deterministic Gmail sync fixtures for pagination, cursor expiry, labels, message deletions, and same-timestamp thread ordering.
- [ ] Metrics for provider latency, quota errors, retry backlog, dead-letter count, and scheduled-run duration.
- [ ] Configurable mailbox data retention policy with explicit user control.
- [ ] Backup/restore automation selected by the deployment operator.
- [ ] Better accessibility and keyboard navigation across the dashboard.

## Later exploration

- [ ] Gmail push notifications via Google Pub/Sub for lower-latency updates.
- [ ] Thread-level context windows for more consistent reply suggestions.
- [ ] Additional email providers behind a provider-neutral interface.
- [ ] Multi-account support with proper per-user identity, tenant isolation, and consent records.
- [ ] Optional local/private model processing for privacy-sensitive deployments.

## Non-goals for the current release

- Automatic email sending.
- Unreviewed forwarding or external communication.
- Deleting or modifying Gmail messages.
- Multi-tenant hosted SaaS operation without a separate security and tenancy redesign.

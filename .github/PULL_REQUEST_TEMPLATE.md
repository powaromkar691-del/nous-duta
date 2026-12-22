## Summary

Describe what this pull request changes and why.

## Related issue

Closes #

## Change type

- [ ] Bug fix
- [ ] Feature
- [ ] Security/privacy improvement
- [ ] Documentation
- [ ] Refactor or maintenance

## Validation

- [ ] `npm ci`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run build`
- [ ] SQL migrations tested against a disposable PostgreSQL database (if applicable)
- [ ] Documentation and `.env.example` updated where needed

## Security and privacy review

- [ ] No secrets, credentials, real email content, addresses, or personal mailbox data are included.
- [ ] Email content remains untrusted input and cannot override agent policy.
- [ ] No automatic send, delete, archive, forward, or unreviewed mailbox mutation was introduced.
- [ ] Provider errors and logs do not expose sensitive message or credential data.
- [ ] Data-flow, OAuth scopes, and retention implications are documented.

## Database and operations

- [ ] New migration is additive and numbered; previously applied migrations were not edited.
- [ ] Readiness checks and PostgreSQL CI migration assertions were updated.
- [ ] Rollback/recovery considerations are documented.
- [ ] No Render resource or billing change is included without explicit maintainer approval.

## Screenshots / notes

Add screenshots only with synthetic test data. Do not include real Gmail messages.

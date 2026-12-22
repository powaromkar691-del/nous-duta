# Project governance

## Current model

NousDūta is currently a maintainer-led open-source project. The repository owner is the initial project lead and makes final decisions on scope, releases, security response, and changes to the supported deployment model.

Contributors are encouraged to propose designs, report bugs, review changes, and maintain integrations. A pull request is not accepted until a maintainer has reviewed and merged it.

## Decision process

- Small bug fixes and documentation changes can be proposed directly by pull request.
- New features should begin with an issue describing the problem, intended users, alternatives, security/privacy implications, and maintenance cost.
- Changes to Gmail permissions, AI data flows, automated actions, retention, authentication, schema design, or deployment topology require explicit design discussion before implementation.
- Maintainers may request revisions, additional tests, or a narrower scope.
- When a decision materially affects the project's direction, the rationale should be recorded in an issue or architecture decision record.

## Releases

Releases should be cut from reviewed commits on `main), tagged with a semantic version, and accompanied by a changelog entry. Security fixes may be released outside the normal cadence.

## Becoming a maintainer

Maintainer status is granted by the project lead based on sustained, high-quality contributions, sound security judgement, and reliable review participation. It is not automatically granted by contribution volume.

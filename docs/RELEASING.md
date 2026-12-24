# Releasing NousDūta

This guide defines the release process. A release is a maintainer action; CI automation does not replace review of security, privacy, OAuth, migration, or operational impact.

## Before creating a release

1. Merge the intended changes into `main` through reviewed pull requests.
2. Confirm the CI workflow is green on the exact commit to be released.
3. Review the external acceptance gates in [PRODUCTION-READINESS.md](../PRODUCTION-READINESS.md). Do not claim live-provider or hosted-service checks that were not run.
4. Update `CHANGELOG.md`: move shipped items from `Unreleased` into a dated heading using this exact format:

   ```markdown
   ## [1.0.0] - YYYY-MM-DD
   ```

5. Update the root `package.json` version to the same SemVer version and regenerate `package-lock.json` with npm so the package and lockfile versions remain aligned.
6. Open and merge a pull request containing the release metadata update.

## Create the release tag

From a clean checkout of the merged `main` commit:

```bash
git checkout main
git pull --ff-only
git tag -a v1.0.0 -m "Release v1.0.0"
git push origin v1.0.0
```

Replace `1.0.0` with the version in `package.json` and the changelog heading. Do not tag an unreviewed local commit.

## Automated release gate

After pushing the versioned tag, run [the Release workflow](../.github/workflows/release.yml) from the GitHub Actions tab and enter that existing tag. The workflow checks out the selected tag and:

- installs from the committed npm lockfile;
- runs the high-severity dependency audit;
- runs TypeScript checks, unit tests, and production builds;
- applies all SQL migrations to an ephemeral PostgreSQL instance and verifies the required schema;
- verifies the Git tag equals the root package version;
- verifies a dated changelog section exists for that version;
- creates a GitHub Release with generated release notes.

The workflow is deliberately manual: creating a tag alone does not publish a release. It does not deploy to Render, change secrets, migrate a production database, enable automatic sending, or publish npm packages.

## Versioning

Use Semantic Versioning:

- **Patch**: backward-compatible bug fixes and security fixes.
- **Minor**: backward-compatible features.
- **Major**: incompatible API, data, configuration, or migration changes.

Document required environment-variable, OAuth-scope, migration, data-retention, and operational changes in the changelog. For security releases, follow [SECURITY.md](../SECURITY.md) and avoid publishing exploit details before coordinated disclosure.

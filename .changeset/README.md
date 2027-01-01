# Changesets

Add a changeset for user-facing package changes with `npm run changeset`.
Use an empty changeset (`npx changeset add --empty`) to record repo-only
tooling or contributor documentation changes that do not change published
packages. Changesets versions `@darkly/core`, `@darkly/adapters`, and `@darkly/cli`
together as one fixed release group. The private root package provides the
GitHub-installable bundle and is not published or versioned by Changesets.
Private workspace packages are versioned but are not published until their
manifests are intentionally made publishable.

Run `npm run version-packages` to apply accumulated changesets. Publishing is
deliberate and is not run by Git hooks or CI.

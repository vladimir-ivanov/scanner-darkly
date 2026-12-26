# Changesets

Add a changeset for user-facing package changes with `npm run changeset`.
Changesets versions `@darkly/core`, `@darkly/adapters`, and `@darkly/cli`
together as one fixed release group. Private packages are versioned but are
not published until their manifests are intentionally made publishable.

Run `npm run version-packages` to apply accumulated changesets. Publishing is
deliberate and is not run by Git hooks or CI.

---
title: Core source layout
audience: contribute
---

# Core source layout

- `config/` parses TOML and validates the supported schema.
- `scan/` discovers local Markdown files and returns source-relative paths.
- `discovery.ts` parses generic catalogs and explicit workspace folders into
  reviewable `[[sources]]` candidates.
- `index.ts` exposes the public, viewer-neutral API.

## Contribution checklist

Keep modules independent from Rspress and CLI concerns. Add tests for changed
behavior, then run `npm run typecheck`, `npm run lint`, and `npm test` from the
repository root.

---
title: Core source layout
audience: contribute
---

# Core source layout

- `config/` parses TOML and validates the supported schema.
- `scan/` discovers local Markdown files, returns source-relative paths, and
  detects structural and contract artifacts (manifests, schemas, Compose,
  protobuf, Avro, GraphQL, AsyncAPI/Kafka, and OpenAPI files).
- `discovery.ts` parses generic catalogs and explicit workspace folders into
  reviewable `[[sources]]` candidates.
- `diagrams.ts` and `contracts.ts` build deterministic workspace, repository,
  entity-relationship, service, and contract topology graphs.
- `index.ts` exposes the public, viewer-neutral API.

## Contribution checklist

Keep modules independent from Rspress and CLI concerns. Add tests for changed
behavior, then run `npm run typecheck`, `npm run lint`, and `npm test` from the
repository root.

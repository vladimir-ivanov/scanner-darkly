---
title: Contributing to Scanner Darkly
audience: contribute
---

# Contributing to Scanner Darkly

The repository is an npm workspace coordinated by Turborepo. Use the root
scripts so each package is checked consistently:

```sh
npm ci
npm run typecheck
npm run lint
npm run format:check
npm test
npm run check:boundaries
npm run check:docs
```

Keep core logic viewer-neutral, keep generated output under `.darkly-cache/`, and
add focused Vitest coverage for behavior changes. Update affected Markdown,
examples, Mermaid diagrams, and code comments in the same change. Contributor
agent guidance lives in `AGENTS.md` and `.agents/skills/docs-sync/SKILL.md`;
`npm run check:docs` verifies CLI, configuration, and package documentation
coverage.

- [Core contribution notes](../../packages/core/src/README.md)
- [Rspress adapter contribution notes](../../packages/adapters/src/rspress/README.md)

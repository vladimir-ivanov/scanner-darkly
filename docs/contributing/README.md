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
```

Keep core logic viewer-neutral, keep generated output under `.darkly/`, and
add focused Vitest coverage for behavior changes.

- [Core contribution notes](../../packages/core/src/README.md)
- [Rspress adapter contribution notes](../../packages/adapters/src/rspress/README.md)

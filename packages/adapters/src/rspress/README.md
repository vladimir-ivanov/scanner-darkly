---
title: Rspress adapter
audience: contribute
---

# Rspress adapter

The adapter writes pages beneath `docs/`, creates a deterministic nested
sidebar, and starts the installed Rspress CLI. Source `README.md` files become
`index.md` pages.

## Contributing

Keep staging deterministic and idempotent. Only delete files recorded in the
Darkly manifest, and test that source additions, edits, and removals are
reflected without touching unrelated files in the cache.

See the [CLI serve command](../../../cli/README.md) for the watcher lifecycle.

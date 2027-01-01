---
title: Rspress adapter
audience: contribute
---

# Rspress adapter

The adapter writes pages beneath `docs/`, creates a deterministic nested
sidebar, and starts the installed Rspress CLI. Source `README.md` files become
`index.md` pages. Multi-source sites render each repository as a root-level
group in the left sidebar, linked from its root README when present; mounts
remain URL prefixes. Single-source sites keep mount-derived nested groups.

The generated theme also renders a per-page metadata dropdown for every scanned
Markdown document, using the page's source name, repository-relative path,
resolved Git commit, audience, and outbound assistant/editor actions. Remote
Git links use provider-specific blob URLs pinned to the resolved commit; local
pages expose `file://`, VS Code, and IntelliJ IDEA links, while local pages also
add an `opencode://new-session` deep link. Every page includes copyable OpenCode
and GitHub Copilot CLI commands whose local working directory is the scanned
repository root.

## Contributing

Keep staging deterministic and idempotent. Only delete files recorded in the
Darkly manifest, and test that source additions, edits, and removals are
reflected without touching unrelated files in the cache.

See the [CLI serve command](../../../cli/README.md) for the watcher lifecycle.

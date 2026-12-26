---
title: Workspace packages
audience: consume
---

# Workspace packages

Scanner Darkly keeps pure scanning and modelling logic separate from viewer
integration and command-line I/O:

- [Core](core/README.md) contains config and source discovery.
- [Adapters](adapters/README.md) turns a neutral site model into viewer output.
- [CLI](cli/README.md) resolves configuration and runs build or serve.

The [architecture overview](../docs/README.mdx) shows how the pieces connect.

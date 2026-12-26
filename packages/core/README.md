---
title: Core package
audience: consume
---

# Core package

`@darkly/core` owns viewer-neutral logic. It parses `darkly.toml`, validates
configuration, and discovers Markdown files in local source directories.

The core must not import either the CLI or viewer adapters. The
[package-boundary checker](../core/README.md#package-boundary) enforces that
rule.

## Package boundary

The core receives local paths and config values and returns plain data. It does
not start a viewer or write staged site files.

## Contributing

Add pure scanning and model functions here. Keep filesystem reads at clearly
defined edges, return deterministic results, and cover path handling with
temporary-directory tests.

See the [adapter package](../adapters/README.md) for viewer-specific work.

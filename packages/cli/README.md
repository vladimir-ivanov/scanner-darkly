---
title: Command-line package
audience: consume
---

# Command-line package

The CLI loads a config file, scans local or Git Markdown sources, stages the
Rspress project, and starts Rspress. Git checkouts are cached beneath
`cache_dir/sources/`; `serve` watches the checked-out Markdown and re-stages
additions, edits, and removals.

```sh
npm run darkly -- serve
npm run darkly -- serve --verbose
npm run darkly -- build --source https://github.com/biomejs/biome --ref main
npm run darkly -- build --source https://github.com/biomejs/biome --ref main --verbose
npm run darkly -- serve --source https://github.com/biomejs/biome --ref main
```

By default, `serve` prints the Scanner Darkly banner and local URL after the
viewer is ready. Add `--verbose` to include Rspress development output; Rspress
errors are shown in either mode. `build` prints the static output directory;
add `--verbose` to include Rspress build output.

The `--source` option overrides sources from the config for that command.
`--ref` accepts a branch, tag, or commit, and `--subdir` selects a directory
inside the checkout. The same fields can be set on a `[[sources]]` config entry
using `url`, `ref`, and `subdir`.

Git source scans skip link, anchor, and image validation by default because
repository-wide Markdown often includes fixtures. Pass `--validate-links` to
`build` or `serve` to enable those checks. Default source exclusions omit
`tests`, `benches`, and changelog files.

Use `--min-readme-words <count>` to omit short `README.md`/`README.mdx` pages
from a build or served site. It counts prose words only (frontmatter, code, HTML
tags, and link URLs are ignored), and leaves non-README Markdown untouched.
Omitted README pages' child pages remain in the navigation. The default
threshold is `0`, which keeps all README pages.

Biome example: its `crates/biome_yaml_syntax/README.md` is a short crate
description. Use the same threshold in both steps to build and then browse:

```sh
npm run darkly -- build --source https://github.com/biomejs/biome --ref main --min-readme-words 20
npm run darkly -- serve --source https://github.com/biomejs/biome --ref main --min-readme-words 20
```

## Contributing

Keep process and filesystem side effects in the CLI or adapter boundary. Report
source-specific errors with the source name and path.

---
title: Command-line package
audience: consume
---

# Command-line package

The CLI requires Node.js 22.12 or newer and exits with an actionable message on
older versions. It scans local or Git Markdown sources and stages a Rspress
project. `build` generates a static site with HTML pages and assets; `serve` starts the live
development server and watches Markdown sources for changes. Git checkouts are
cached in the per-user platform cache (for example
`~/.cache/scanner-darkly/sources` on Linux or
`~/Library/Caches/scanner-darkly/sources` on macOS) by default with shallow
depth-1 clones and selective sparse checkouts limited to Markdown includes,
local assets, and structural/contract files. Override the cache with
`source_cache_dir` in `darkly.toml` or `DARKLY_SOURCE_CACHE_DIR`, and remove it
with `darkly clean --sources`. Use the global `--no-cache` option for an
ephemeral checkout and `--no-refresh` to reuse cached branch checkouts without
fetching updates.

`darkly.toml` is optional for local and one-off use. If the configuration file
does not exist, `build`, `serve`, `scan`, `export`, `impact`, and `clean` use
default settings and scan the configuration directory (the current directory by
default) as a `local` source mounted at `/`. Commands using `--source` also work
without a configuration file. Create `darkly.toml` when you need persistent site
titles, mounts, navigation, exclusions, or diagram settings. `config check`
still requires an existing file.

```sh
npm run darkly -- serve
npm run darkly -- serve --verbose
npm run darkly -- build --source https://github.com/biomejs/biome --ref main
npm run darkly -- build --source https://github.com/biomejs/biome --ref main --verbose
# Optional: preview the remote source in the live development server
npm run darkly -- serve --source https://github.com/biomejs/biome --ref main
```

By default, `serve` prints the Scanner Darkly banner and local URL after the
viewer is ready. Pass `--port <port>` to override `viewer.rspress.port`. Add
`--verbose` to include Rspress development output; Rspress errors are shown in
either mode. `build` prints the static output directory, containing generated
HTML pages and assets. Interactive builds show numbered steps with elapsed
time. With `--source`, they start a Rspress production preview and open it in
the browser. The command stays open until the preview stops; press Ctrl+C or
close the terminal to stop it. Pass `--no-open` to skip the preview. Add
`--verbose` to include Rspress build output and `--timings` to print per-stage
scan, staging, and static-build durations.

The `--source` option overrides sources from the config for that command and is
repeatable. Pass multiple repositories with `--source <url> --source <url>` for
a one-off multi-repo site; persistent multi-repo sites should keep one
`[[sources]]` block per repository in `darkly.toml`. Multi-source Rspress sites
list each repository as a root-level sidebar group. A single `--source` uses
the configured mount for a one-off preview, while multiple `--source` values
mount each repository under its derived source name. `--ref` accepts a branch,
tag, or commit, and `--subdir` selects a directory inside the checkout; both
apply to every `--source` value. The same fields can be set on a `[[sources]]`
config entry using `url`, `ref`, and `subdir`.

Remote-source builds label the landing page with the scanned repository and
identify it as generated content. Local sources and Scanner Darkly documentation
keep the branded landing page.

Git sources refresh branch and `HEAD` refs to the latest remote commit on each
scan by default; full commit SHAs reuse the cached checkout without refetching.
Caching and refresh behavior are also configurable with `cache_sources` and
`refresh_sources` (both `true` by default). Missing caches are always cloned on
first use. Git checkouts use sparse checkout patterns covering the configured
Markdown includes, local assets, structural/contract files, and configured
exclusions. Concurrent processes coordinate through a per-entry lock, and
`cache_dir` (default `.darkly-cache`) remains the project-local location for
staged sites. Darkly writes a `.gitignore` inside that directory, so local
cache contents are ignored by Git; custom cache directories receive the same
generated ignore file. A project-local `source_cache_dir` receives an ignore
file too when it contains only Darkly-managed checkouts.

Git source scans skip link, anchor, and image validation by default because
repository-wide Markdown often includes fixtures. Pass `--validate-links` to
`build` or `serve` to enable those checks. Default source exclusions omit
`tests`, `benches`, and changelog files. Undefined components in `.mdx` pages
render as visible placeholders with their children preserved, and are reported
as `mdx/missing-component` warnings in `scan` and the generated Audit page.
Unresolved MDX imports are replaced with safe placeholders that render their
children or label as text. Fenced `mermaid` diagrams in `.md` and `.mdx` pages
render with Mermaid in Rspress. Configured diagram generators include
`prisma-erd` for Prisma/SQL/DBML schemas and `contract-topology` for protobuf,
Avro, GraphQL, AsyncAPI/Kafka, Kafka topic, and OpenAPI/Swagger contracts.
Rspress pages also include a metadata dropdown that links to the source path or
full remote URL at the resolved Git commit and offers assistant and editor
actions (Claude, ChatGPT, GitHub Copilot, OpenCode, VS Code, IntelliJ IDEA) and
copyable OpenCode and GitHub Copilot CLI commands. Local sources record
repository-relative paths, commit hashes when available, local editor links,
and an `opencode://new-session` deep link. Remote sources use provider blob URLs
pinned to the checkout commit.
Pages that fail MDX compilation or rendering for any other reason are retried
as plain Markdown instead of aborting `build`.
Pass `--exclude <directory-or-glob>` one or more times to add source-relative
exclusions to `scan`, `build`, or `serve`. A directory name matches that name
at any depth; a path containing slashes is relative to `--subdir`. Glob patterns
are passed through unchanged and should be quoted:

```sh
npm run darkly -- build --source https://github.com/microsoft/playwright --exclude packages/playwright/src/agents --exclude '**/examples/**'
```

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

## Discovering candidate sources

`darkly discover` derives reviewable `[[sources]]` candidates from explicit
catalog files or workspace folders:

```sh
npm run darkly -- discover --catalog catalog-info.yaml --mount-prefix /services
npm run darkly -- discover --workspace ../repos --mount-prefix /services --json
npm run darkly -- discover --workspace ../repos --mount-prefix /services --write
```

`--catalog` accepts generic YAML/JSON lists or maps (`services`, `sources`,
`repositories`, `repos`, `projects`, `components`, `packages`, or `entries`),
string locations, and Backstage `catalog-info.yaml` entities with source
location annotations. `--workspace` searches an explicit folder for Git
checkouts. Both options are repeatable. Provider tree/blob/src URLs are
normalized into `url`, `ref`, and `subdir` hints, and workspace folder names are
used only as naming hints for `name` and `label`.

Candidates print as TOML by default for review before saving. `--write` appends
them to the configured `darkly.toml`, preserves existing text, validates the
result, skips already-configured repository locations and refs, and suffixes
colliding names or suggested mounts. `--json` emits candidates for tooling and
cannot be combined with `--write`.

Discovery does not assume a language or stack, does not generate audience
metadata, and does not derive navigation from workspace layout. Reviewers can
edit `name`, `label`, `url`/`path`, `ref`, `subdir`, and `mount`; multi-source
sites list each source at the Rspress sidebar root using its `label` or derived
name while `mount` remains its URL prefix.

## Contributing

Keep process and filesystem side effects in the CLI or adapter boundary. Report
source-specific errors with the source name and path. Update CLI documentation,
examples, and comments with any command or option change, then run
`npm run check:docs` (see `AGENTS.md` and `.agents/skills/docs-sync/SKILL.md`).

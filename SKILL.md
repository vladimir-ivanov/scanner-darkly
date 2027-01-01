---
name: scanner-darkly
description: Inspect Markdown documentation across local or remote Git repositories, discover candidate sources, scaffold darkly.toml, audit links, assets, and MDX components, and export deterministic LLM context with Scanner Darkly. Use when exploring another repository's docs without polluting the workspace, configuring Scanner Darkly, or collecting documentation context for a task.
---

# Scanner Darkly

Scanner Darkly turns Markdown already living in a local folder or Git repository into a clean navigation tree. It can stage a browsable Rspress site, audit links, assets, and MDX components, generate deterministic architecture diagrams, and export deterministic LLM context. The core is deterministic and does not call an LLM or require API keys.

## Invocation

Use the `darkly` binary when it is already available. From a checkout of Scanner Darkly, use `npm run darkly --`. Otherwise invoke the GitHub package with `npx`:

```sh
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly --help
```

Node.js 22.12 or newer is required. Git sources also require the `git` executable.

For private Azure DevOps or other Git repositories, provide credentials through the environment instead of writing secrets into `darkly.toml`:

```sh
DARKLY_GIT_TOKEN="<personal-access-token>" darkly build --source https://dev.azure.com/<org>/<project>/_git/<repo> --ref main --non-interactive --no-open
```

## Workflow 1: Explore an external or internal repository

Do not clone or modify the target repository when you only need its documentation. Build or export directly from the Git URL with filters:

```sh
# Build a temporary static site, omitting tiny crate/package README stubs.
darkly build --source https://github.com/<org>/<repo> --ref main --min-readme-words 20 --no-open

# Exclude noisy directories or glob patterns (repeatable, source-relative).
darkly build --source https://github.com/<org>/<repo> --exclude tests --exclude '**/fixtures/**' --no-open

# Inspect validation findings without building a viewer.
darkly scan --source https://github.com/<org>/<repo> --json
```

For an Azure DevOps repository, use its standard Git URL:

```sh
darkly build --source https://dev.azure.com/<org>/<project>/_git/<repo> --ref main --min-readme-words 20 --no-open
```

To collect documentation context for reasoning or RAG, export deterministic `llms.txt` and `llms-full.txt` files. `llms.txt` is an ordered index of mounted paths, titles, and short summaries; `llms-full.txt` concatenates the ordered Markdown pages with source/path metadata.

```sh
darkly export --llm --source https://github.com/<org>/<repo> --ref main --min-readme-words 20 --output ./tmp/docs-context
```

Remote checkouts are cached in the per-user platform cache (for example `~/.cache/scanner-darkly/sources` on Linux or `~/Library/Caches/scanner-darkly/sources` on macOS) and fetched with shallow depth-1 selective sparse checkouts for Markdown, assets, and structural/contract files. Override the location with `source_cache_dir` in `darkly.toml` or `DARKLY_SOURCE_CACHE_DIR`. Caching is enabled by default (`cache_sources = true`); branch and `HEAD` refs refresh to the latest commit on each scan, while full commit SHAs reuse the cached checkout. Pass `--no-cache` for an ephemeral checkout or `--no-refresh` to reuse cached branches without network access. Use `--ref <branch-tag-or-sha>` and `--subdir <path>` to narrow a repository. Repeat `--source <url>` to preview several repositories together for one command; persistent multi-repo sites should use one `[[sources]]` entry per repository in `darkly.toml`. Project-local staging output defaults to `.darkly-cache/`; Darkly writes a `.gitignore` inside it so the cache is not committed. Use `--validate-links` if you want link, anchor, and image validation for Git sources too.

To see which packages, services, and documents are affected by changing a package or service, query the dependency graph:

```sh
darkly impact @acme/core
darkly impact payments --json
```

Package READMEs link automatically; tag other docs with frontmatter `packages: [...]` or `services: [...]`.

## Workflow 2: Scaffold or refine `darkly.toml`

`darkly.toml` is optional for quick local builds and one-off `--source` commands. When it is absent, `build`, `serve`, `scan`, `export`, `impact`, and `clean` use defaults and scan the current directory as a local source named `local` mounted at `/`. Create a config when the site needs persistent multi-source mounts, custom title/navigation, exclusions, or diagrams.

1. Inspect the repository layout for documentation roots (`docs/`, `packages/*`, `crates/*`, `src/`) and structural/contract files (`package.json` workspaces, `Cargo.toml`, `schema.prisma`, `*.sql`, `*.dbml`, `docker-compose.yml`, `*.proto`, Avro `.avdl`/`.avsc`, GraphQL, AsyncAPI/Kafka, OpenAPI/Swagger).
2. For a multi-repo site, run `darkly discover` with any existing catalog or an explicit workspace folder to generate reviewable `[[sources]]` candidates:
   ```sh
   darkly discover --catalog catalog-info.yaml --mount-prefix /services
   darkly discover --workspace ../repos --mount-prefix /services --write
   ```
   Review and edit `name`, `label`, `url`/`path`, `ref`, `subdir`, and `mount` before saving; omitting `--write` only prints candidates. Discovery is language-agnostic and never infers audience metadata or navigation from workspace layout.
3. Create a starter configuration with `darkly init` (use `--non-interactive` in CI), or write `darkly.toml` directly.
4. Validate with `darkly config check darkly.toml`, then preview with `darkly serve --config darkly.toml`.

A practical configuration template:

```toml
cache_dir = ".darkly-cache"
# source_cache_dir = "~/.cache/scanner-darkly/sources"
cache_sources = true
refresh_sources = true

[site]
title = "Project Docs"
base = "/"

[viewer]
target = "rspress"

[viewer.rspress]
port = 3000

[[sources]]
name = "project"
# Optional navigation display title; defaults to a label derived from name.
# label = "Project Docs"
path = "."
mount = "/"
include = ["**/*.md", "**/*.mdx"]
exclude = [
  "**/.git/**",
  "**/.darkly/**",
  "**/.darkly-cache/**",
  "**/node_modules/**",
  "**/dist/**",
  "**/target/**",
  "**/tests/**",
  "**/benches/**",
  "**/vendor/**",
  "**/CHANGELOG*.md",
]

# For a remote source, replace path with:
# url = "https://dev.azure.com/<org>/<project>/_git/<repo>"
# ref = "main"
# subdir = "docs"

[nav]
max_depth = 4
transparent = ["src", "lib"]
collapse_chains = true
order_by = "order-then-title"

[diagrams]
enabled = ["workspace-deps", "repo-map", "prisma-erd", "contract-topology", "service-topology"]
mount = "/architecture"

[audience]
required = true
fallback = "consume"
# Optionally map source-relative paths with audience_defaults on a [[sources]] entry:
# audience_defaults = [{ match = "contributing/**", audience = "contribute" }]
```

Configuration rules that matter:

- Configuration is optional: without `darkly.toml`, operational commands default to the current directory as source `local` mounted at `/`, and `--source` overrides still work. `darkly config check` still validates an existing file.
- Every `[[sources]]` entry needs exactly one of `path` or `url`, plus a unique `name`; `mount` sets its URL prefix and nested sidebar grouping, and optional `label` sets its navigation display title.
- Use `nav.transparent` to hide structural directory levels such as `src`, and `nav.collapse_chains = true` to fold single-child directories in navigation.
- Only list diagram generators that match detected files: `workspace-deps` for package/Cargo workspaces, `repo-map` for multiple sources, `prisma-erd` for Prisma/SQL/DBML schemas, `contract-topology` for protobuf, Avro, GraphQL, AsyncAPI/Kafka, Kafka topic, and OpenAPI/Swagger contracts, and `service-topology` for Docker Compose.
- Audience views use frontmatter `audience: consume|contribute|guideline`, then ordered `audience_defaults` globs, then `audience.fallback`. Missing or invalid metadata warns during `scan`/audit when `audience.required = true`. Rspress places the audience switcher in the top navigation and filters the sidebar with canonical URLs, hiding empty sections and showing "No pages in this view." when nothing matches; mdBook emits audience parts in `SUMMARY.md`.
- Undefined components in `.mdx` pages produce `mdx/missing-component` warnings during `scan`/audit. Rspress renders a visible placeholder around the component's children instead of failing the page. Unresolved MDX imports are replaced with safe placeholders that render their children or label as text. Fenced `mermaid` diagrams in `.md` and `.mdx` pages render with Mermaid in Rspress. Any other MDX compilation or rendering failure falls back to rendering as plain Markdown during `build`.
- In interactive terminals, `darkly init` and `darkly serve` can suggest diagram generators and save the choice to `darkly.toml`. In CI (`CI=true`) or with `--non-interactive`, no prompts are shown and the config is followed strictly.
- Keep secrets out of config. Use `DARKLY_GIT_TOKEN` or existing Git credential helpers.

## Useful commands

- `darkly init [--config <file>]` — create a starter `darkly.toml`.
- `darkly discover --catalog <file> --workspace <directory> [--mount-prefix <path>] [--write] [--json]` — generate reviewable `[[sources]]` candidates from catalogs or workspace repositories.
- `darkly config check [file]` — validate a configuration file.
- `darkly scan [--source <url>]... [--json]` — validate Markdown links without staging a viewer.
- `darkly serve [--source <url>]...` — stage and live-serve documentation.
- `darkly build [--source <url>]... [--output <dir>] [--no-open]` — build a static site.
- `darkly export --llm [--source <url>]... [--output <dir>]` — write `llms.txt` and `llms-full.txt`.
- `darkly skill install [--global] [--target <dir>]` — install this skill for supported agent directories.
- `darkly clean [--sources]` — remove generated project cache data, or cached Git source checkouts with `--sources`.

## Guardrails

- Prefer `--source` builds or `darkly export --llm` over cloning external repositories into the user's workspace.
- Use `darkly discover` output as editable candidates only; review names, labels, refs, subdirs, and mounts before `--write`, and do not infer audience metadata or navigation from workspace layout.
- Do not invent credentials or commit tokens into configuration files.
- Generated sites include the source documentation; respect its license before publishing or redistributing output.
- Keep `@darkly/core` deterministic and free of LLM/vendor SDK dependencies when extending the project.

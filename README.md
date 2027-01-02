# Scanner Darkly

Scanner Darkly turns Markdown documentation in local or Git sources into a
navigable docs site. It is built as an npm workspace with three packages:

- `@darkly/core` for viewer-neutral configuration and scanning logic
- `@darkly/adapters` for viewer integrations
- `@darkly/cli` for the `darkly` command

The project targets Node.js 22.12 or newer. Install dependencies with
`npm install`, then run `npm run darkly -- --help`.

## Why Scanner Darkly?

Scanner Darkly is for teams whose documentation already lives across one or
more Git repositories and needs to become browsable without first moving or
rewriting everything. It complements a docs generator or reader instead of
replacing it: Scanner Darkly ingests and cleans existing Markdown, then renders
the result through Rspress or mdBook.

Use Scanner Darkly when you want to:

- **Scan documentation where it lives:** read a local directory or a remote
  GitHub, GitLab, Azure DevOps, or generic Git repository directly, with cached
  checkouts and selective shallow/sparse fetching.
- **Combine repositories:** mount several `[[sources]]` into one documentation
  tree with deterministic navigation and ordering. Multi-source Rspress sites
  list each repository as a root-level group in the left sidebar while mounts
  keep their URL paths.
- **Reviewable source discovery:** run `darkly discover` against generic YAML or
  JSON catalogs (including Backstage catalog entities) or explicit workspace
  folders to generate editable `[[sources]]` candidates. Discovery suggests
  names, labels, mounts, and Git refs without assuming a language or stack; it
  never infers audience metadata or navigation from workspace layout.
- **Handle real repository Markdown:** repair provider-specific links, convert
  GitHub/ADO callouts, sanitize frontmatter, rewrite out-of-scope links, and
  audit broken links, anchors, missing assets, and missing MDX components.
- **Generate deterministic artifacts:** emit static sites, architecture
  diagrams, and `llms.txt` context exports in CI without LLM SDKs or API keys.

### How Scanner Darkly compares

| Need                                                | Scanner Darkly                                            | Docs site generators (Docusaurus, VitePress, MkDocs, mdBook) | Storybook                                        |
| --------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------ |
| Primary job                                         | Ingest and stage existing Markdown from one or more repos | Build a docs site from Markdown you own                      | Develop and document UI components interactively |
| Scan remote Git URLs directly with cached checkouts | Yes                                                       | Usually requires checkout/CI setup                           | No                                               |
| Aggregate multiple repos under mounts               | Yes (`[[sources]]`)                                       | Possible with manual setup or submodules                     | No                                               |
| Normalize GitHub/ADO Markdown quirks and links      | Built-in                                                  | Varies; often plugins or manual cleanup                      | Not applicable                                   |
| Deterministic architecture diagrams                 | Built-in                                                  | Not core; custom plugins/scripts                             | No                                               |
| `llms.txt` / `llms-full.txt` export                 | Built-in                                                  | Custom scripts usually needed                                | No                                               |
| Interactive component controls and story tests      | No                                                        | MDX demos possible, but not a workbench                      | Yes                                              |
| Hosted CMS and collaborative editing                | No                                                        | No / separate platform                                       | No                                               |

Scanner Darkly uses Rspress or mdBook as its viewer, so it is often a
preprocessing and aggregation layer in front of those tools rather than a
replacement for them. It is not a Storybook competitor or an authoring CMS.

### Who it is for

- Teams with existing Markdown spread across product, library, and internal
  repositories.
- Azure DevOps or multi-repo environments where links, callouts, and assets
  need normalization before publishing.
- CI pipelines that need reproducible documentation builds, architecture
  diagrams, or LLM-ready context exports.

### When to use something else

- You want a hosted docs platform with collaborative editing and permissions.
- You need a Storybook-style live component workshop with controls and
  interaction tests.
- Your documentation already lives cleanly in a single repository and your
  current static site build works without preprocessing.

## Features

- **Local and Git sources:** scan Markdown from a local directory or clone
  GitHub, GitLab, Azure DevOps, and generic Git URLs with `[[sources]]` or
  repeatable `--source`. Supports `--ref`, `--subdir`, repeatable `--exclude`,
  enabled-by-default per-repository caching in the platform user cache with
  collision-free URL/ref cache keys, shallow depth-1 selective sparse checkouts
  (Markdown includes, local assets, and structural/contract files only), branch
  refresh with immutable commit reuse, `--no-cache`/`--no-refresh` CLI
  overrides, environment-token passthrough, and `--non-interactive` CI mode.
- **Markdown resilience:** rewrites links to source files outside the scanned
  Markdown tree to provider-specific blob URLs, converts GitHub/ADO callouts to
  Rspress containers, strips Azure DevOps `[[_TOC_]]` markers, sanitizes
  frontmatter, and handles unresolved MDX imports, assets, and code-fence
  metadata. Undefined MDX components render inline placeholders and are reported
  in the Audit page instead of crashing the page. Unresolved imports are replaced
  with safe placeholder values that render their children or label as text.
  Fenced `mermaid` diagrams in `.md` and `.mdx` pages render with Mermaid in
  Rspress. If an MDX page fails compilation or
  rendering for any other reason, the build falls back to rendering it as plain
  Markdown instead of aborting.
- **Cross-source links:** link between mounted sources with
  `[label](source:<source-name>/<path>#anchor)`. Links resolve to viewer routes
  in Rspress or relative paths in mdBook, and `scan` validates the target source,
  file, and anchor.
- **Audience views:** classify pages with lightweight `audience` frontmatter or
  `source.audience_defaults` globs. Rspress adds an audience switcher in the top
  navigation that filters sidebar navigation without changing canonical page
  URLs, mdBook groups chapters into configured audience parts, and `scan`/audit
  reports missing or invalid audience metadata.
- **Per-page source metadata:** each Rspress Markdown page has a compact
  metadata dropdown with its source, repository-relative path, full remote URL
  when scanned from Git, resolved Git commit hash, and audience. Remote links
  pin to the resolved commit (falling back to the configured ref), while local
  pages link to the local file and add editor actions. Actions open the page in
  Claude, ChatGPT, GitHub Copilot, OpenCode (local deep link), VS Code, or
  IntelliJ IDEA when available, and copy ready-to-run OpenCode or GitHub
  Copilot CLI commands.
- **Deterministic architecture diagrams:** detects workspace manifests,
  `pnpm-workspace.yaml`, `Cargo.toml`, Prisma/SQL/DBML schemas,
  `docker-compose.yml`, and API/event contract files (`.proto`, Avro `.avdl`/
  `.avsc`/`.avpr`, GraphQL `.graphql`/`.gql`, AsyncAPI, OpenAPI/Swagger, and
  Kafka topic contracts) and generates workspace dependency graphs,
  multi-repository ecosystem maps, entity-relationship diagrams, contract
  topology maps, and service topology maps. Diagrams are opt-in through
  `[diagrams]` in `darkly.toml`, rendered as linked React SVG in Rspress, and
  available as Mermaid Markdown or a viewer-neutral JSON graph IR.
- **Change impact queries:** `darkly impact <package-or-service>` traverses reverse
  workspace package and Docker Compose dependencies, maps READMEs and tagged docs
  to affected nodes, and reports direct dependents, indirect dependents, and the
  documentation to review. Supports `--json`, source-scoped names, and path queries.
- **Deterministic LLM context export:** `darkly export --llm` writes an ordered
  `llms.txt` index (mounted paths, titles, and summaries) and a concatenated
  `llms-full.txt` Markdown bundle for RAG or agent context, with no LLM or API
  dependencies.
- **Installable agent skill:** ships a standard `SKILL.md` for Claude Code,
  Cursor, GitHub Copilot, and Gemini CLI; `darkly skill install` installs it
  into `.agents/skills/` or global agent skill directories.
- **Guided setup and CI safety:** `darkly init` creates a starter
  `darkly.toml`; interactive `init` and `serve` runs can suggest diagram
  generators based on detected project files and save the choice to config,
  while CI/non-interactive runs never prompt.
- **Read-only checks and audit:** `darkly scan` reports link, anchor, image,
  MDX component, and audience metadata findings with `--json` and optional
  short-README filtering; generated sites include an **Audit** page with broken
  links, anchors, missing assets, missing MDX components, and audience warnings.
- **Navigation and build controls:** UI/CLI controls for maximum depth,
  transparent directories, collapsed directory chains, `--min-readme-words`,
  custom source labels, root-level repository groups in multi-source sidebars,
  mount-derived nested groups for single-source sites, static builds, `--output`,
  local serve with live reload, and static preview.

The default `darkly.toml` scans this repository's own Markdown, so the docs
site is also the first real example of Scanner Darkly. GitHub repositories can
be scanned using a `[[sources]]` `url`, or directly for a one-off build.

`darkly.toml` is optional for local and one-off runs. When no configuration
file exists, `build`, `serve`, `scan`, `export`, `impact`, and `clean` use
default settings and scan the configuration directory (the current directory by
default) as a local source named `local` mounted at `/`. This also lets wrapper
scripts run `darkly build`, `darkly serve`, or `darkly export --llm` in a
Markdown checkout or with `--source` without first creating a config file.
`darkly config check` still requires an existing file.

Use one `darkly.toml` with a `[[sources]]` entry per repository for a persistent
multi-repo site. For one-off runs, `--source` is repeatable and overrides the
configured sources (and also works with no config file):

```sh
npm run darkly -- build \
  --source https://github.com/acme/orders-service \
  --source https://github.com/acme/payments-service
```

A single `--source` keeps the configured mount (or `/`); multiple `--source`
values mount each repository under its derived source name, with unique names
when repository names collide. `--ref` and `--subdir` apply to every `--source`
value in that command.

Validate a configuration file with:

```sh
npm run darkly -- config check darkly.toml
```

Start the self-hosted documentation site:

```sh
npm run serve
```

The CLI prints the Scanner Darkly banner and local URL when the viewer is ready,
and watches the repository's Markdown sources for changes. Pass `--port <port>`
to override `viewer.rspress.port`, and add `--verbose` to show Rspress
development logs:

```sh
npm run darkly -- serve --port 4000 --verbose
```

Darkly stages Markdown before starting Rspress. Editing, adding, or removing
source Markdown updates the staged site while its server is running. Build it
with `npm run build`.

### Documentation source discovery

Generate reviewable `[[sources]]` candidates from an existing service catalog or
a workspace containing Git checkouts instead of writing multi-repo
configuration by hand:

```sh
# Preview candidates from a YAML/JSON catalog (Backstage catalogs work too).
npm run darkly -- discover --catalog catalog-info.yaml --mount-prefix /services

# Discover local Git repositories in a workspace folder.
npm run darkly -- discover --workspace ../repos --mount-prefix /services

# Append reviewed candidates to darkly.toml after editing or accepting them.
npm run darkly -- discover --catalog catalog-info.yaml --mount-prefix /services --write
```

By default, `discover` prints TOML candidate blocks to stdout so you can review
and edit `name`, `label`, `url`/`path`, `ref`, `subdir`, and `mount` before
saving. Use `--json` for tooling or `--write` to append the candidates to the
configured `darkly.toml`; `--write` validates the result and preserves existing
configuration text. `--catalog` and `--workspace` are repeatable.

Catalogs can be YAML or JSON, including simple top-level `services`, `sources`,
`repositories`, `repos`, `projects`, `components`, `packages`, or `entries`
lists/maps, string location entries, and Backstage `catalog-info.yaml` entities
with `backstage.io/source-location` or `backstage.io/managed-by-location`
annotations. Provider URLs on GitHub, GitLab, Bitbucket, and Azure DevOps are
unwrapped into repository URL, `ref`, and documentation `subdir` candidates.
Workspace discovery treats the folder itself or nested Git checkouts as
candidate sources and uses folder names only as naming hints.

Discovery is deliberately configuration ingestion rather than framework
detection:

- Inputs are explicit, and the generated TOML is a reviewable draft—not a
  committed decision. Reviewers remain in control of display labels, mounts,
  refs, and subdirectories.
- It is language- and stack-agnostic. Catalogs and workspace folders do not need
  Java, Python, JavaScript, or any other language manifest.
- It never invents `audience_defaults`, audience tabs, or page metadata, and it
  never derives narration or navigation from an IDE workspace layout.
- Navigation follows the reviewed configuration. Multi-source Rspress sites
  list each repository at the sidebar root (`/services/orders` keeps that URL
  while appearing as **Orders**) and use each source's optional `label` as its
  editable display title. Existing source locations are skipped, and colliding
  names or suggested mounts are suffixed deterministically.

### Architecture diagrams

Diagrams are opt-in and reproducible through `darkly.toml`:

```toml
[diagrams]
enabled = ["workspace-deps", "repo-map", "prisma-erd", "contract-topology", "service-topology"]
mount = "/architecture"
```

The available generators are `workspace-deps` (internal package dependencies
from `package.json` workspaces, `pnpm-workspace.yaml`, and `Cargo.toml`),
`repo-map` (all configured `[[sources]]` and their mounts), `prisma-erd`
(Prisma models, SQL `CREATE TABLE`/`REFERENCES` relationships, and DBML tables
and refs), `contract-topology` (services, messages/types, channels/topics,
servers, and endpoints from protobuf, Avro IDL/JSON schemas, GraphQL SDL,
AsyncAPI/Kafka, Kafka topic metadata, and OpenAPI/Swagger contracts), and
`service-topology` (Docker Compose services, `depends_on` edges, and ports).
Generated pages include clickable links to package READMEs and source mounts.
In Rspress they render as inline React SVG components; Markdown export/viewer
targets use Mermaid diagrams, and `@darkly/core` also returns the same graph as
viewer-neutral `{ nodes, edges, links }` JSON.

Create a starter config with `npm run darkly -- init`. In an interactive
terminal, `init` and `serve` detect structural files and offer to save the
matching generators to `darkly.toml`; in CI (`CI=true`) or with
`--non-interactive`, they skip prompts and follow the config strictly.

### Change impact queries

Use `darkly impact` to see what is affected by a package or service change without
building a viewer:

```sh
npm run darkly -- impact @acme/core
npm run darkly -- impact payments --json
```

The command traverses the same workspace dependency and Docker Compose service
graphs used by architecture diagrams. Package READMEs are linked automatically;
additional docs can declare affected nodes in frontmatter:

```md
---
packages: ["@acme/core"]
services: ["payments", "api"]
---

# Architecture decisions
```

Targets can be a package name, service name, `source:name`, or a source-relative
path such as `packages/core/src/client.ts`. Output lists direct and indirect
dependents plus every linked document to review.

### Audience views

Classify documentation for different readers with a lightweight frontmatter
field:

```md
---
title: Contributing
audience: contribute
---
```

Valid values are `consume`, `contribute`, and `guideline`. Frontmatter takes
precedence; pages without it can match ordered source defaults, and remaining
pages fall back to the configured audience:

```toml
[[sources]]
name = "docs"
path = "."
mount = "/"
audience_defaults = [
  { match = "contributing/**", audience = "contribute" },
  { match = "adr/**", audience = "guideline" },
  { match = "**/*.md", audience = "consume" },
]

[audience]
required = true
fallback = "consume"
tabs = [
  { id = "consume", label = "Consume" },
  { id = "contribute", label = "Contribute" },
  { id = "guideline", label = "Guidelines" },
]
```

When `required = true`, missing or invalid audience metadata produces an
`audience/missing` or `audience/invalid` warning in `darkly scan` and the
Rspress **Audit** page while rendering continues with the fallback. In Rspress,
an audience switcher in the top navigation filters sidebar navigation while
every page keeps its canonical URL. Sidebar sections with no matching pages are
hidden, and an empty sidebar shows "No pages in this view." With the mdBook target,
`viewer.mdbook.audience_as = "parts"`
(the default) groups `SUMMARY.md` chapters into parts in the configured tab
order and labels.

### LLM context exports and agent skill

Export scanned documentation as deterministic files suitable for LLM context
windows or RAG ingestion:

```sh
npm run darkly -- export --llm --source https://github.com/biomejs/biome --ref main --min-readme-words 20 --output ./llm-context
```

This writes `llms.txt` (an ordered index of mounted paths, titles, and short
summaries) and `llms-full.txt` (all selected Markdown concatenated with page
metadata) to the output directory. The command respects `[[sources]]`,
`--exclude`, `--min-readme-words`, and cached Git checkouts just like `build`
and `serve`, and does not require any AI SDK or API key.

Scanner Darkly also ships a standard `SKILL.md` agent skill describing
cross-repository exploration and `darkly.toml` scaffolding workflows. Install
it for the current project or globally:

```sh
npm run darkly -- skill install
npm run darkly -- skill install --global
npm run darkly -- skill install --target ./my-skills
```

The project default writes `.agents/skills/scanner-darkly/SKILL.md`. `--global`
installs into the `.agents`, `.claude`, `.cursor`, `.gemini`, and `.copilot`
skill directories under your home directory.

To build documentation directly from Biome's GitHub repository:

```sh
npm run darkly -- build --source https://github.com/biomejs/biome --ref main
```

Once this repository is public, you can run the CLI directly from GitHub
without publishing it to npm:

```sh
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly --help
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/biomejs/biome --ref main
```

`build` generates a static site (HTML pages and their assets) and prints its
output directory. Add `--verbose` to include Rspress build logs and `--timings`
to print per-stage scan, staging, and build durations. When run
interactively, the build shows numbered steps with elapsed time. With `--source`,
it starts a production preview and opens the site in your browser; the command
stays open until the preview stops. Press Ctrl+C to stop it; closing the
terminal or sending an interrupt also stops the preview. Use `--no-open` to
skip the preview. Use
`--output <directory>` to choose the static output location. Remote-source
builds otherwise put the generated site in a unique directory under the OS temp
directory; local builds keep using the configured cache directory. Use `serve`
for the live development server, including for a Git source. Generated sites
include an **Audit** page in the top navigation with broken links, anchors,
missing local assets, and missing MDX components. Missing images remain visibly
broken and are reported as warnings without aborting the build. Undefined MDX
components render visible placeholders around their children and are reported
as audit warnings without aborting page rendering. If a page still fails MDX
compilation or React rendering, the build retries it as a plain Markdown page
instead of failing. Site-root-relative links that cannot be
mapped to scanned source files are left unverified because their route mapping
belongs to the source site's own build configuration.

This installs the repository's root `darkly` binary and builds its bundled
entry point during package preparation. Use a version tag instead of `main`
when you need a reproducible CLI version.

Use `serve` instead of `build` to browse the generated documentation locally.
`--ref` accepts a branch, tag, or commit; `--subdir` selects a directory within
the repository. Git sources skip link, anchor, and image validation by default because
repository-wide Markdown often includes fixtures; add `--validate-links` to
enable those checks. Default source exclusions omit `test`/`tests`, `benches`,
and changelog files. Git source checkouts are cached in the per-user source
cache by default. Set `cache_sources = false` (or pass `--no-cache`) to use an
ephemeral checkout instead, and set `refresh_sources = false` (or pass
`--no-refresh`) to reuse a cached branch checkout without network access.
Branch and `HEAD` refs refresh to the latest remote commit on each scan; full
commit SHAs reuse the cached checkout without refetching. Missing caches are
always cloned on first use. Git checkouts use a shallow depth-1 clone with a
sparse checkout limited to configured Markdown includes, local assets,
structural/contract files, and their exclusions. Source caches are stored per
user outside the project: `~/Library/Caches/scanner-darkly/sources` on macOS,
`${XDG_CACHE_HOME:-~/.cache}/scanner-darkly/sources` on Linux, and
`%LOCALAPPDATA%\scanner-darkly\Cache\sources` on Windows. Override the
location with `source_cache_dir` in `darkly.toml` (relative paths resolve from
the config file) or `DARKLY_SOURCE_CACHE_DIR`, and remove it with
`darkly clean --sources`. A project-local `source_cache_dir` also receives a
generated `.gitignore` when it contains only Darkly cache entries.
Project-local staging output uses `cache_dir` (default `.darkly-cache`).
Darkly writes a `.gitignore` inside that directory so the local cache is
ignored automatically; custom `cache_dir` paths are ignored the same way unless
the directory contains the config or a source root, in which case only
Darkly-managed subdirectories are ignored.
Use repeatable `--exclude <directory-or-glob>` with `scan`, `build`, or `serve`
to add exclusions for configured or Git sources. A directory name matches that
directory anywhere in the source; a path with slashes is relative to `--subdir`.
Glob patterns are passed through as-is and should be quoted in shells:

```sh
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/microsoft/playwright --exclude packages/playwright/src/agents --exclude '**/examples/**'
```

### Public repositories to try

Try scanning these repositories:

```sh
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/reactjs/react.dev
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/angular/angular
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/spring-projects/spring-boot
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/vuejs/docs
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/sveltejs/svelte
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/vitejs/vite
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/vercel/next.js
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/tailwindlabs/tailwindcss.com
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/microsoft/playwright
npx --yes --package=github:vladimir-ivanov/scanner-darkly#main darkly build --source https://github.com/biomejs/biome
```

Spring Boot's reference documentation is mostly AsciiDoc, so Darkly will only
scan its Markdown files.

You can scan public repositories for local exploration. Generated sites contain
the source documentation, so check its license and applicable terms before
publishing or redistributing the output; Darkly does not grant those rights.

### Hide short README pages

Use `--min-readme-words <count>` with `build` or `serve` to omit README pages
whose prose contains fewer than the given number of words. The check applies
only to `README.md` and `README.mdx` files (case-insensitive); regular Markdown
pages are unaffected. Frontmatter, fenced and inline code, HTML tags, and link
URLs do not count. The default is `0`, which keeps every README. When a short
README is omitted, its child pages remain available and are promoted in the
navigation.

For example, Biome's
`crates/biome_yaml_syntax/README.md` contains only a brief crate description:

> SyntaxKind and common rowan definitions for biome_yaml_parser. Follow the documentation.

Build the Biome docs while omitting README pages with fewer than 20 prose words:

```sh
npm run darkly -- build --source https://github.com/biomejs/biome --ref main --min-readme-words 20
```

To preview the filtered navigation in the live local viewer, use the same threshold:

```sh
npm run darkly -- serve --source https://github.com/biomejs/biome --ref main --min-readme-words 20
```

The option is applied each time you build or serve, so pass it to both commands
when you want the same result.

Config-based sources use `url`, `ref`, and `subdir`, for example:

```toml
[[sources]]
name = "biome"
url = "https://github.com/biomejs/biome"
ref = "main"
subdir = "."
mount = "/"
```

Git sources require the `git` executable. Azure DevOps and SSH repositories use
the same source syntax:

```sh
npm run darkly -- build \
  --source https://dev.azure.com/<org>/<project>/_git/<repository> \
  --ref main

npm run darkly -- build \
  --source git@ssh.dev.azure.com:v3/<org>/<project>/<repository>
```

For private HTTPS repositories, provide credentials through Git's normal
credential helper or `DARKLY_GIT_TOKEN`; never embed tokens in `darkly.toml`.

The self-hosted site includes package READMEs at several levels, a
contribution guide, and an MDX architecture page with a Mermaid diagram.

Navigation depth is configurable with `nav.max_depth`. Set
`nav.transparent = ["src", "lib"]` to elide those directory levels while
keeping their URLs unchanged; a transparent directory's README is shown under
its own title as a navigation group, with sibling pages beneath it. Even a
single sibling file remains nested under that group. Collapsed directory
chains use the README title when present and do not add directory-name
prefixes. Set an optional `label = "Orders"` on any `[[sources]]` entry to
override its navigation display title. Multi-source sites show each repository
as a root-level group in the sidebar in config order; `mount` still controls its
URL path, so `/services/orders` stays at that route while appearing as
**Orders** at the sidebar root. Single-source sites keep mount-derived nested
groups.
`nav.collapse_chains = true` folds single-child directories without a README
into one navigation group. The repository config uses a depth limit of three
and enables both options.

Copy `darkly.example.toml` to a new config and adjust the local source path to
use a different repository. AI functionality and AI configuration are
intentionally excluded.

Run the scaffold checks with `npm run typecheck`, `npm run lint`, `npm test`,
`npm run check:boundaries`, and `npm run check:docs`. The npm workspace uses
Turborepo to coordinate package tasks, Oxlint for linting, and Oxfmt for
formatting (`npm run format` applies formatting; `npm run format:check` verifies
it). Contributor guidance for keeping Markdown, examples, and comments in sync
with code changes lives in `AGENTS.md` and
`.agents/skills/docs-sync/SKILL.md`.

### Package releases

The three workspace packages use Changesets as one fixed version group. Add a
release note with `npm run changeset`, then apply accumulated version bumps
with `npm run version-packages`. Publishing remains a deliberate manual step;
the workspace packages are currently private.

Lefthook installs language-agnostic Git hooks during dependency installation.
Pre-commit formats and lints staged files, and pre-push runs typecheck, lint,
tests, the package-boundary check, and the documentation-sync check. Git hooks
and CI enforce deterministic checks; they do not launch an AI agent. Agents
follow `AGENTS.md` and the contributor `docs-sync` skill to update prose and
comments, while `npm run check:docs` catches missing CLI, configuration, and
package documentation coverage.

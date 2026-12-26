# Scanner Darkly

Scanner Darkly turns Markdown documentation in local or Git sources into a
navigable docs site. The initial scaffold uses an npm workspace with three
packages:

- `@darkly/core` for viewer-neutral configuration and scanning logic
- `@darkly/adapters` for viewer integrations
- `@darkly/cli` for the `darkly` command

The project targets Node.js 22.12 or newer. Install dependencies with
`npm install`, then run `npm run darkly -- --help`.

The default `darkly.toml` scans this repository's own Markdown, so the docs
site is also the first real example of Scanner Darkly. GitHub repositories can
be scanned using a `[[sources]]` `url`, or directly for a one-off build.

Validate a configuration file with:

```sh
npm run darkly -- config check darkly.toml
```

Start the self-hosted documentation site:

```sh
npm run serve
```

The CLI prints the Scanner Darkly banner and local URL when the viewer is ready,
and watches the repository's Markdown sources for changes. Add `--verbose` to
show Rspress development logs:

```sh
npm run darkly -- serve --verbose
```

Darkly stages Markdown before starting Rspress. Editing, adding, or removing
source Markdown updates the staged site while its server is running. Build it
with `npm run build`.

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
output directory. Add `--verbose` to include Rspress build logs. When run
interactively, the build shows numbered steps with elapsed time. With `--source`,
it starts a production preview and opens the site in your browser; the command
stays open until the preview stops. Press Ctrl+C to stop it; closing the
terminal or sending an interrupt also stops the preview. Use `--no-open` to
skip the preview. Use
`--output <directory>` to choose the static output location. Remote-source
builds otherwise put the generated site in a unique directory under the OS temp
directory; local builds keep using the configured cache directory. Use `serve`
for the live development server, including for a Git source. Generated sites
include an **Audit** page in the top navigation with broken links, anchors, and
missing local assets. Missing images remain visibly broken and are reported as
warnings without aborting the build. Site-root-relative links that cannot be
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
and changelog files. Git checkouts are cached under the configured `cache_dir`.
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

Git sources require the `git` executable. Audience tabs are not implemented
yet.

The self-hosted site includes package READMEs at several levels, a
contribution guide, and an MDX architecture page rendered with an inline React
SVG component (not Mermaid).

Navigation depth is configurable with `nav.max_depth`. Set
`nav.transparent = ["src", "lib"]` to elide those directory levels while
keeping their URLs unchanged; a transparent directory's README is shown under
its own title as a navigation group, with sibling pages beneath it. Even a
single sibling file remains nested under that group. Collapsed directory
chains use the README title when present and do not add directory-name
prefixes.
`nav.collapse_chains = true` folds single-child directories without a README
into one navigation group. The repository config uses a depth limit of three
and enables both options.

Copy `darkly.example.toml` to a new config and adjust the local source path to
use a different repository. AI functionality and AI configuration are
intentionally excluded.

Run the scaffold checks with `npm run typecheck`, `npm run lint`, `npm test`,
and `npm run check:boundaries`. The npm workspace uses Turborepo to coordinate
package tasks, Oxlint for linting, and Oxfmt for formatting (`npm run format`
applies formatting; `npm run format:check` verifies it).

### Package releases

The three workspace packages use Changesets as one fixed version group. Add a
release note with `npm run changeset`, then apply accumulated version bumps
with `npm run version-packages`. Publishing remains a deliberate manual step;
the workspace packages are currently private.

Lefthook installs language-agnostic Git hooks during dependency installation.
Pre-commit formats and lints staged files, and pre-push runs typecheck, lint,
tests, and the package-boundary check.

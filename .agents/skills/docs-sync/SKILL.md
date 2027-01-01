---
name: docs-sync
description: Keep Scanner Darkly documentation, examples, diagrams, and code comments synchronized when changing source code, CLI options, configuration, adapters, or package boundaries. Use whenever modifying files under packages/, scripts/, or docs/ in this repository.
---

# Documentation Sync

Use this contributor checklist whenever a change affects behavior, public
surfaces, or explanations in this repository. This is separate from the
product skill in the repository root (`SKILL.md`), which is installed for users
by `darkly skill install`.

## Workflow

1. Inspect the diff and list the user-visible behavior that changed.
2. Map each change to documentation and comments:
   - **CLI commands, flags, defaults, or output:** update
     `packages/cli/README.md` and `README.md`; update `SKILL.md` when the agent
     workflow or recommended commands change. Refresh examples in `docs/` when
     they show the affected command.
   - **Configuration schema:** update `darkly.example.toml` and every relevant
     example or description in `README.md`, `SKILL.md`, and package READMEs.
     Check enum values, defaults, and commented-out examples.
   - **Viewer/adapter behavior:** update `README.md`,
     `packages/adapters/README.md`, `packages/adapters/src/rspress/README.md`,
     and affected pages under `docs/`, including Mermaid diagrams.
   - **Package boundaries or exports:** update `packages/README.md`, package
     READMEs, and `docs/architecture.mdx` when the architecture diagram or
     responsibilities change.
   - **User-visible package behavior:** add or update a Changeset with
     `npm run changeset`.
3. Update comments next to changed code. Keep comments about invariants,
   non-obvious edge cases, and decisions; remove stale or redundant comments.
4. Check Markdown examples, links, filenames, diagram labels, and frontmatter
   that mention the changed behavior.
5. Run `npm run check:docs` plus the normal repository checks.

## Guardrails

- Make documentation and comment updates in the same change as the code.
- Do not edit generated output under `.darkly-cache/` or `dist/`.
- Do not treat `npm run check:docs` as proof that prose is accurate; it checks
  coverage only.
- Do not confuse this contributor skill with the product `SKILL.md`.

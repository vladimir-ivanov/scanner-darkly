# Contributor Agent Guide

This repository ships two different agent skills. Keep them separate:

- `SKILL.md` is the user-facing product skill installed by `darkly skill install`.
- `.agents/skills/docs-sync/SKILL.md` is contributor guidance for keeping this
  repository's docs, examples, and comments synchronized with code changes.

## Keep docs and comments in sync

When code changes behavior, update the affected documentation and comments in
the same change. Do not leave stale examples, option lists, defaults, or
comments for a later cleanup.

Use this map to find the files that usually need updates:

| Change                                      | Update in the same change                                                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI command, option, default, or output     | `packages/cli/README.md`, `README.md`, and `SKILL.md` when the agent workflow changes; update command examples in `docs/` as needed                     |
| `darkly.toml` schema, key, enum, or default | `packages/core/src/config/schema.ts` docs and examples: `darkly.example.toml`, `README.md`, `SKILL.md`, and relevant package READMEs                    |
| Rspress or mdBook rendering behavior        | `README.md`, `packages/adapters/README.md`, `packages/adapters/src/rspress/README.md`, and affected `docs/` pages                                       |
| Package boundary, exports, or dependencies  | `packages/README.md`, package READMEs, and `docs/architecture.mdx` when the architecture changes                                                        |
| User-visible package behavior               | Add a Changeset with `npm run changeset` and update the relevant Markdown pages                                                                         |
| Function or module behavior                 | Update or remove nearby comments that describe invariants, edge cases, or non-obvious decisions; add comments only where the code cannot explain itself |

Also check code blocks, filenames, Mermaid diagrams, and links that mention the
changed behavior. If a comment contradicts the new code, fix it rather than
adding a second comment.

## Verification

Run the focused documentation check after editing:

```sh
npm run check:docs
```

It verifies that every CLI command and long option from
`packages/cli/src/main.ts`, every configuration key from
`packages/core/src/config/schema.ts`, and every workspace package README are
represented in the user-facing docs. It does not judge whether prose or
comments are semantically accurate, so review your diff for those too.

Before finishing a task, run the normal checks:

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npm run check:boundaries
npm run check:docs
```

Lefthook runs formatting and linting on staged files and runs these checks on
push. Hooks and CI cannot run an LLM agent; they enforce deterministic coverage
and leave semantic doc/comment updates to the contributor and agent following
this guide and `.agents/skills/docs-sync/SKILL.md`.

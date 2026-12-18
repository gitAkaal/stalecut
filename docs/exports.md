# Use the Stalecut rules without installing the skill

Two files in `exports/` carry the rules from `skills/stalecut/references/core.md` into tools that read a plain instruction file. Copy one in, commit it, done.

| File | Copy to | Read by |
|---|---|---|
| `exports/REVIEW.md` | `REVIEW.md` in the repo root, on the default branch | Claude Code `/code-review`, 2.1.333 or later ([changelog](https://claude.com/changelog/code-review-follows-review-md)) |
| `exports/AGENTS.md` | `AGENTS.md` in the repo root (append if you have one) | Codex, Cursor, Copilot and other agents that read AGENTS.md |

Recent Cursor versions read a root `AGENTS.md` (check Cursor's rules docs for your version), so it should need no `.cursor/rules/*.mdc` file. If yours does not, or you prefer one, copy the same text into `.cursor/rules/stalecut.mdc` under a frontmatter block with `alwaysApply: true`.

## How they stay current

`exports/generate.mjs` builds both files from `core.md`. Edit the rules there, run `node exports/generate.mjs`, and commit. CI runs it with `--check` and fails when a file is stale, so there is no second copy to keep by hand.

## What they do not do

Compared with the full skill, these are rules only:

- No language profiles (Kotlin, Go and the rest), so the language-specific hidden references and security notes are missing.
- No reference map: no list of unused symbols, no callers, no twin detection, so confidence levels come from the model's own search.
- No safe batched deletion: no baseline, no sweep queue, no revert-on-failure loop.
- No review report in `docs/reviews/` and no REVIEW PASS / FAIL verdict.

`snippets/instructions-snippet.md` stays: it tells an agent to run the installed skill, which these files do not replace.

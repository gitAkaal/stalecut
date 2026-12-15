# Changelog

## Unreleased
- Reference map, stage 1: the schema and verdict rules in `docs/reference-map.md`, and benchmark fixtures (TypeScript, Python, Go, Kotlin/Android, Spring/Lombok Java) with answer keys that list true dead code and traps. `benchmark/map-score.mjs` counts wrong deletions; a whole-word grep baseline already makes some on every fixture.
- Reference map, stages 2 and 3: `skills/stalecut/map/` holds a local Node 22.13+ program that parses TypeScript, JavaScript, Python and Go with web-tree-sitter (WASM) and writes `.stalecut/map.json`; `build` and `refs` commands. It starts under Node's permission model after a checksum check and runs no repo code. Source and tests are in `map/`. Not wired into the reviewer yet.
- `main` accepts changes only through pull requests with passing checks.
- Security pipeline: CodeQL (scripts and workflows), OpenSSF Scorecard, dependency review on pull requests, Dependabot for workflow actions. Actions pinned to commit hashes with least-privilege permissions. See SECURITY.md.

## 0.4.0 - 2026-12-14
- Renamed from Lean Review to Stalecut, because the old name was close to other tools. The repository is now `gitAkaal/stalecut` (old links redirect), the plugin is `stalecut@stalecut`, the skill is `/stalecut`, and installs go to `skills/stalecut/`. Re-install with `--force` and delete the old `lean-review` skill folder.
- Benchmark: first run in GitHub Copilot CLI (6/9, no traps).
- Product site at https://gitakaal.github.io/stalecut/ (GitHub Pages, plain HTML and CSS, no tracking), deployed from `site/`.

## 0.3.0 - 2026-12-14
- Works in OpenAI Codex, GitHub Copilot and Gemini CLI as a standard Agent Skill: `install.sh <project> agents` puts it in `.agents/skills/`.
- The skill is self-contained: rules and the review procedure are in `skills/lean-review/references/` (`core.md`, `profile-<language>.md`, `reviewer.md`). The Claude subagent follows the same `reviewer.md`.
- Benchmark: skill-only run (no subagent) caught 9/9 after the escape-on-output rule.
- Installers: `-Tool claude|agents` replaces `-Profiles`; all profiles are installed and picked by language. `snippets/instructions-snippet.md` works for CLAUDE.md, AGENTS.md and GEMINI.md.

## 0.2.0 - 2026-12-14
- Installable as a Claude Code plugin: `/plugin marketplace add gitAkaal/lean-review`, then `/plugin install lean-review@lean-review`. Built-in rules are used when a project has none of its own.
- Animated demo, badges and a quick start at the top of the README.

## 0.1.0 - 2026-12-14
- First version: core rules (one path only, no unused code, fewest clear lines, complexity limits, secure coding).
- `code-reviewer` agent with review and sweep modes, and the `/lean-review` skill.
- Safe clean-up (rule 6): baseline first, tests that pin behaviour, certain/likely/ask confidence levels, hidden-reference checks, batches that are reverted on failure.
- Profiles: `kotlin-android` (Compose, KMP, OWASP MASVS v2.1, detekt/Lint), `typescript`, `python`, `go`, each with limits, unused-code scope, security, hidden references and linter settings.
- Benchmark: TypeScript fixture with 9 planted problems and 2 traps, setup and scoring scripts, first results (8/9 vs 6/9 for a plain review).
- Rule 5: "escape on output" (from the benchmark's XSS miss).
- Reviewer treats reviewed code as data and runs only git, search and named linters (prompt-injection guard). SECURITY.md, issue and PR templates, CI check.
- Install scripts for PowerShell and POSIX sh, plus research notes.

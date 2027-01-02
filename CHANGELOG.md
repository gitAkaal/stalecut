# Changelog

## Unreleased
- GitHub Action: show root license declarations in the PR report and JSON output, explain common SPDX licenses, and recommend human review for copyleft, unknown, missing or ambiguous declarations. Informational only; no compatibility or legal conclusions.
- GitHub Action: upload a versioned JSON report for workflow and AI-agent consumers, with stable summary and finding-count outputs. Findings include deterministic IDs, confidence, evidence and a safe next step; the existing PR comment and least-privilege behavior remain.
- Map: `fast-xml-parser` 5.12.2, with the bundled map rebuilt. Dependabot now sends map updates as one pull request, and a bump of a test tool no longer changes the bundle. When a bump does change it, the new `rebuild-map` workflow rebuilds it on the pull request.

## 0.6.1 - 2026-12-23
- Map development: `npm-check-updates`, which the Kotlin parser package lists as a dependency, is overridden to 23.1.1 (GHSA-xm8c-hvjf-c5q9, moderate). The installed skill has never contained the package; the bundle changes only because it embeds `map/package.json`.
- Map: property tests (fast-check, a development dependency only) for paths, stored columns, card text and the shape checks. They found three bugs, now fixed: a card's code fence could be too short when control characters sat between backticks, the Arabic letter mark (U+061C) reached the terminal, and a name such as `./C:` on Windows, or one that climbs out with `\` on Linux and macOS, was accepted as inside the project.
- Releases: publishing a release now adds `stalecut-<tag>.tar.gz` and its signed build provenance, starting with this one.
- `CONTRIBUTING.md` says where to report bugs, how to run the tests, and that a change to the map comes with a test.

## 0.6.0 - 2026-12-18
- GitHub Action: `action.yml` builds the map on a pull request and posts one comment with the certain, likely and ask findings in the changed code. Free, no API key. Fork pull requests get the report in the job summary instead. Setup and an optional full AI review workflow: `docs/github-action.md`.
- Exports: `exports/REVIEW.md` for Claude Code's built-in `/code-review`, and `exports/AGENTS.md` for Codex, Cursor and other agents, generated from `core.md`; CI fails if they go stale. See `docs/exports.md`.
- Map: far less noise on Spring, JPA and Thymeleaf apps. On spring-petclinic the "ask" list went from 289 symbols to 22, with none marked certain. Framework handlers, entity fields and accessors, Jackson and validation members, template properties and same-class calls are now read as uses, with the reason named. A call is bound to its own class only when no other symbol of that name is in the file, so a Kotlin overload or outer function never loses its protection. `@Disabled` on a class covers its tests.
- README and site lead with what Stalecut does in one sentence, show a before and after, list the three ways to use it, and state the token cost and the safety record up front.

## 0.5.1 - 2026-12-18
- Fix: a config file the parser refuses (an XML file with an external entity, for example) now makes the symbols of the languages that read it "ask" (every symbol if that is unknown), and the reason names every refused file. Before, its mentions were dropped without a word, and a symbol it named could be called certain.
- Fix: `cards` always sends at least one card, so a card longer than the budget can no longer keep `cards --resume` looping.
- Fix: card text strips the C1 control characters (U+0080 to U+009F) as well as the C0 ones, and the bidi controls (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F).
- Clean-up of the map's own code from the 0.5.0 sweep: `makeBinder` and `extract` split, one shared `plain` and `MAX_LINE`, exports nobody imports dropped, two unused test helpers deleted, long lines wrapped.
- Docs: the reviewer's prompt, SECURITY.md and `reviewer.md` now say plainly that it runs the local map program, which writes only to `.stalecut/`. Java in the README profile list, a working README anchor, all CodeQL exclusions listed, and the new-profile template has the sections the docs test needs.
- Site: Java in the install list, a link card for sharing, a "How it compares" paragraph, and a link to report a wrong deletion (new issue template).

## 0.5.0 - 2026-12-18
- Reference map: `skills/stalecut/map/` is a local program (Node 22.22+, no network, runs no project code) that parses TypeScript/JavaScript, Python, Go, Kotlin and Java with WASM parsers and records symbols, references, hidden references (manifests, Spring/JPA/Jackson/Lombok, keep rules, templates, routes, strings) and modules. Every unused-looking symbol gets a verdict, certain, likely or ask. Commands: `build`, `update`, `refs`, `unused`, `modules --mermaid`, `cards --budget --resume`, `baseline write|check`. Design and numbers: `docs/reference-map.md`.
- The reviewer and the sweep use it: map facts first, the model judges only the cards of likely and ask items and candidate twins. Without Node 22.22+ or with the map left out, they search as before and say so in the report. `SKILL.md`, `reviewer.md`, `core.md` rule 6 and every profile say how; new `profile-java.md`.
- Sweep options: "report only" (change nothing) and a folder scope. `cards --resume` continues a sweep from `.stalecut/sweep-state.json`.
- Optional inputs, read never run: Graphify `graph.json` (checked against Graphify's own source), and reports of knip, deadcode, vulture, PMD, CPD, SpotBugs, Error Prone, jdeps and JaCoCo.
- Baseline mode for legacy code: fail only on new or worse findings, and counts per module may only go down.
- Cache, update of changed files, worker threads and sharded output for big projects (1.27 million lines of Java: cold build 20-24 s, warm 7-10 s; see the doc).
- Installers: `--no-map` (`-NoMap`) leaves the map out (about 8 MB). CI checks the installed copy, the committed bundle against a fresh build, and Node 22.22.
- Benchmark fixtures with answer keys for all five languages, and a scorer that counts wrong deletions; the map makes none on them, a whole-word grep makes 1 to 4 per fixture. SECURITY.md describes the new program.
- `main` accepts changes only through pull requests with passing checks.
- Security pipeline: CodeQL (scripts and workflows), OpenSSF Scorecard, dependency review on pull requests, Dependabot for workflow actions. Actions pinned to commit hashes with least-privilege permissions. See SECURITY.md.
- Reference map: `update` is incremental. Resolution and hidden references are done per file with recorded dependency keys, verdicts run on a compact graph, the result of the last run is kept in `.stalecut/state/` (sealed like the map), and a sharded map is rewritten only where it differs. Only changed files, files that depend on what changed and changed config files are done again; the map equals a fresh `build` byte for byte (a fuzz test checks it with random edits). Measured on 10000 Java files: updating 20 files takes 1.8-2.7 s, it took 5.4-6.1 s before. Renaming one method that most classes have a namesake of takes 6-8 s, about a warm build. Peak memory of an update is 0.82 GB. `map/perf.mjs` has three update variants.
- Reference map: `refs` takes 0.22-0.32 s, of which 0.12-0.17 s is the launcher and Node starting. The 200 ms goal is missed. The card of a symbol that is not used takes 1.0-1.6 s because it re-checks every file of a sharded map. The real path of a folder is checked again on every use. SECURITY.md words the seal plainly. The map is schema 2 (it lists config files with their hashes); a schema 1 map is refused with "Run build again".
- Reference map: the map lists its config files (`configs`, with SHA-256) and every command that reads the map refuses when one changed since the build, like a source file; `update` compares config content, not changed time. The saved state is JSON and raw ref columns, shape-checked on read (no `v8.deserialize`). A state that does not fit the project is dropped and the update redoes the run.
- Reference map review fixes: public and exported symbols are never certain; names bind only within one language family; one definition of certain; links are refused and never followed; `.stalecut/`, baselines and graphs are not trusted (baseline and Graphify graph only when named); every sweep item gets a card; Node 22.22, 24.13 or 25.3+ required (CVE-2025-55130); no quadratic regular expressions; SECURITY.md states only what the code guarantees.
- First runs of an agent with and without the map are in `docs/reference-map.md`. On the small Kotlin fixture the map avoided the one wrong certain and used 10-18% more tokens. On spring-petclinic it flagged 294 symbols "ask" that it should understand better.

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

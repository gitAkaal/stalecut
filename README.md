# Stalecut

Website: https://gitakaal.github.io/stalecut/

[![check](https://github.com/gitAkaal/stalecut/actions/workflows/check.yml/badge.svg)](https://github.com/gitAkaal/stalecut/actions/workflows/check.yml)
[![release](https://img.shields.io/github/v/release/gitAkaal/stalecut)](https://github.com/gitAkaal/stalecut/releases)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/gitAkaal/stalecut/badge)](https://scorecard.dev/viewer/?uri=github.com/gitAkaal/stalecut)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)](#quick-start)

**Your AI agent added new code and left the old code behind. Stalecut finds it and removes it safely.**

It works in [Claude Code](https://claude.com/claude-code), and as a standard [Agent Skill](https://agentskills.io) in Codex, GitHub Copilot and Gemini CLI. No server, no account, MIT licensed.

**Who it is for:** anyone who lets an AI agent write code and has to keep the project safe to change, whether alone, in a small team or as an open-source maintainer.

An example, simplified. You ask an agent for a new money format. It adds `formatMoney`, moves every caller over, and leaves `formatPrice` in the file:

```ts
// src/money.ts   (new)
export function formatMoney(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

// src/price.ts   (old, no longer called from anywhere)
function formatPrice(paise: number): string {
  return "₹" + (paise / 100).toFixed(2);
}
```

Stalecut's finding: `formatPrice` is private to its file and nothing refers to it, by import, string or config, so it is marked **certain**. The build and tests run, then it is deleted in its own commit:

```diff
- function formatPrice(paise: number): string {
-   return "₹" + (paise / 100).toFixed(2);
- }
```

If the old function still had callers, or something could reach it by reflection or a config file, the finding would be "keep one" or "ask", and nothing is deleted without your yes. Besides leftover code it also catches unused code, copy-pasted blocks, deep nesting and common security slips in generated code.

**Cost and safety.** A full review costs roughly 30,000 to 80,000 tokens on a small project. Stalecut does not save tokens today. The [reference map](#reference-map-needs-node-2222-2413-253-or-newer) makes deletions safer, not cheaper: in 22 scored runs there were no wrong "certain" deletions with the map, and 1 of 5 Kotlin runs without it had one. Found a wrong deletion? [Report it](https://github.com/gitAkaal/stalecut/issues/new?template=wrong-deletion.md).

## Ways to use it

From least effort to most:

1. **GitHub Action.** One workflow file, free, no API key. See [docs/github-action.md](docs/github-action.md).
2. **A `REVIEW.md` or `AGENTS.md`.** `REVIEW.md` is for Claude Code's built-in `/code-review`, and `AGENTS.md` is for Codex and Cursor. Both come from [exports/](exports/). See [docs/exports.md](docs/exports.md).
3. **The full Claude Code plugin.** The reviewer, the sweep and the map. See [Quick start](#quick-start).

## Why use it day to day

Stalecut gives AI agents a repeatable, repository-aware review instead of relying on a one-off prompt, and gives developers a consistent report to check before accepting changes. The same skill works across Claude Code, Codex, GitHub Copilot and Gemini CLI; the GitHub Action adds an automatic, read-only check on pull requests.

1. **After an agent change:** run the skill before tests. It checks the diff against the surrounding project for leftover implementations, unused code, duplication, complexity and common security mistakes, then gives the agent specific findings to address.
2. **Before accepting a fix:** use the certainty and evidence to decide what is safe to change. Only private code with no detected references can qualify as "certain" for automatic cleanup; likely or unclear findings wait for your approval.
3. **On every pull request:** the Action reports unused and orphaned symbols, publishes a structured JSON artifact for people or follow-on agents, and explains detected license declarations with human-review flags where warranted. It reads the code; it does not edit it, require a model API key, or replace your tests and scanners.

That makes Stalecut useful as a daily quality check, not just a one-time cleanup: agents get the same team rules each run, and human reviewers can spend more time on design and behavior than on finding obvious leftovers.

The Action's license context covers repository license files and supported root manifests. It explains common identifiers and flags missing, unknown, ambiguous, differing or copyleft declarations for attention rather than guessing. It is not a dependency-license audit or legal advice. [See a sample PR report](https://gitakaal.github.io/stalecut/#license-awareness) and the [full Action report details](docs/github-action.md#structured-report-for-workflows-and-agents).

![Stalecut reviewing an agent's change: it flags a second money formatter, a copied user fetch, an unused translation key, an unused dependency, a copied address block, deep nesting, SQL injection and a key in client code, and checks that a string-routed page is not dead](site/demo.svg)

<sub>A replay of a real run on the [benchmark](benchmark/), output shortened.</sub>

## What it is

A set of plain-text rules, one read-only subagent and one command. It looks for new code written beside the old code it replaces, plus unused code, copy-pasted blocks, functions that grew too deep and security slips. The rules, profiles and map are described further down.

## Quick start

In Claude Code, add the plugin (two commands, once):

```
/plugin marketplace add gitAkaal/stalecut
/plugin install stalecut@stalecut
```

Restart Claude Code, open your project (it should be a git repository), and type:

```
/stalecut:stalecut          review this branch against the default branch
/stalecut:stalecut sweep    clean up the whole project in safe, tested batches
```

You can also just ask: "run stalecut on my last change". Rules for TypeScript, Python, Go, Java and Kotlin/Android come with it and are picked from the languages in your change.

Using Codex, GitHub Copilot or Gemini CLI? Stalecut is a standard [Agent Skill](https://agentskills.io), so it works there too: see [Install with the script](#install-with-the-script). The same goes for tuning the limits for one project.

## Why I built it

The problem isn't just a feeling. A study of agent-written pull requests found agents skip reuse far more often than people do, and reviewers mostly don't notice ([Huang et al., MSR 2026](https://arxiv.org/abs/2601.21276)). GitClear's numbers point the same way, with copy-pasted lines up and moved (refactored) lines down ([GitClear 2025](https://www.gitclear.com/ai_assistant_code_quality_2025_research)). On security, one study found known weaknesses in about 40% of Copilot's programs ([Pearce et al.](https://arxiv.org/abs/2108.09293)), and another found that people using an assistant felt surer their code was safe when it wasn't ([Perry et al.](https://arxiv.org/abs/2211.03622)). Dead code itself makes programs harder to understand ([Romano et al., TSE 2020](https://doi.org/10.1109/TSE.2018.2842781)), which is why Google deletes it automatically ([Sensenmann](https://testing.googleblog.com/2023/04/)).

Each rule points back to its source in [docs/research.md](docs/research.md).

## The rules

| # | Rule | A change fails when |
|---|---|---|
| 1 | One path only | new code sits beside the old code it replaces, names like `V2` or `Legacy` appear, or a flag or staged migration has no issue for removing the old path |
| 2 | No unused code | imports, functions, strings, assets or dependencies are unused, or code is kept "just in case" |
| 3 | Fewest clear lines | a block of 6+ lines is duplicated, or a wrapper is used once |
| 4 | Low complexity | cognitive complexity is over 15, a function is over 40 lines, nesting is deeper than 3, or the diff is over ~400 lines |
| 5 | Secure coding | secrets are in code, input isn't validated, output isn't escaped, TLS checks are switched off, personal data is logged, and so on |
| 6 | Safe clean-up | old code is deleted without a passing baseline, tests, a confidence level and small batches that can be reverted |

The general rules live in [core.md](skills/stalecut/references/core.md). A profile per language (`profile-<language>.md` in [the same folder](skills/stalecut/references/)) adds what's specific to each stack, and [reviewer.md](skills/stalecut/references/reviewer.md) is the procedure the reviewer follows. There's also [a sample report](examples/review-report-example.md).

## How it runs

```
coding agent makes a change
  -> code-reviewer reads the diff (it never edits anything)
  -> writes docs/reviews/<change>.md, ending in REVIEW PASS or REVIEW FAIL
  -> on a fail, the coding agent fixes it and the reviewer looks once more
  -> then your tests

once a month: /stalecut sweep
  -> build, tests and smoke run must pass before anything is touched
  -> list of things to delete, each marked certain / likely / ask
  -> tests added around code that has none
  -> deletions in small batches, build and test after each, revert on failure
  -> a cleanup/<month> branch for you to merge
```

What it reads, what it writes and what leaves your computer: [data flow diagrams](docs/data-flow.md).

The writer and the reviewer are kept apart on purpose. An agent checking its own work tends to agree with itself.

Found a wrong deletion? [Report it](https://github.com/gitAkaal/stalecut/issues/new?template=wrong-deletion.md).

About the clean-up. Searching for callers misses code that's reached indirectly: reflection, serialization, manifests and config files, routes built from strings, DI, keep rules. So the sweep only deletes items it's certain about: private code that nothing refers to by any means, in a file that parsed cleanly (public or exported code is never certain; see `core.md` rule 6). Everything else waits for you to say yes. Each batch is a separate commit, a failing batch gets reverted, and nothing is merged or pushed for you. It's still only as safe as your tests. A project with no smoke run gets a weaker check.

## Install with the script

The script copies the skill into your project, so you can edit the rules for that project and commit them for the whole team. It's also how you install Stalecut for tools other than Claude Code. Pick the tool with `-Tool` (Windows) or the second argument (macOS/Linux):

| Tool | Option | Installs to | How to run it |
|---|---|---|---|
| Claude Code (default) | `claude` | `.claude/skills/stalecut/` and the `code-reviewer` subagent | `/stalecut` |
| OpenAI Codex | `agents` | `.agents/skills/stalecut/` | `$stalecut`, or ask |
| GitHub Copilot | `agents` (or `claude`; it reads both) | same | ask, or `/stalecut` |
| Gemini CLI | `agents` | same | ask; Gemini offers to activate the skill |

On Windows:

```powershell
git clone https://github.com/gitAkaal/stalecut
powershell -ExecutionPolicy Bypass -File .\stalecut\install.ps1 -Target C:\path\to\your\project -Tool agents
```

Windows blocks scripts by default; `-ExecutionPolicy Bypass` only applies to that one run.

On macOS or Linux:

```sh
git clone https://github.com/gitAkaal/stalecut
./stalecut/install.sh /path/to/your/project agents
```

Then copy the lines from [snippets/instructions-snippet.md](snippets/instructions-snippet.md) into your project's `CLAUDE.md`, `AGENTS.md` or `GEMINI.md`, and restart the agent. Add `--no-map` (`-NoMap` on Windows) to leave out the [reference map](#reference-map-needs-node-2222-2413-253-or-newer). Running the installer again needs `-Force` / `--force`, which replaces the installed copy including any rule edits.

Only Claude Code gets a separate reviewer subagent. In the other tools the same agent writes and reviews, following the same procedure, so the separation between writer and checker is weaker there. Cursor isn't covered yet: I couldn't confirm in its docs where it loads skills from.

## Using it

With the plugin the command is `/stalecut:stalecut`; with the script in Claude Code it's `/stalecut`. Add `sweep` to go over the whole project. Asking in plain words ("review my last change") works in every tool. If you run a pipeline of agents in Claude Code, put the reviewer (`stalecut:code-reviewer` with the plugin, `code-reviewer` with the script) after the coding agent and before the tests; the snippet shows how.

To change a limit, install with the script and edit `skills/stalecut/references/core.md` in your project. To add a language, start from [docs/new-profile-template.md](docs/new-profile-template.md). The reviewer runs on Sonnet; change `model:` in the agent file if you want something else.

## Reference map (needs Node 22.22, 24.13, 25.3 or newer)

Searching for callers misses code that is reached through config files, framework annotations, reflection or strings, and it costs a lot of tokens on a big project. So Stalecut ships a small local program, `skills/stalecut/map/`, that parses TypeScript/JavaScript, Python, Go, Kotlin and Java, and records every symbol, every reference and every hidden reference (manifests, Spring and JPA config, keep rules, templates, routes, strings). From that it gives each unused-looking symbol a verdict: **certain**, **likely** and **ask** as `core.md` rule 6 defines them. The reviewer asks the map first and the model only judges the short cards of what is left, so a sweep reads far less and wrong deletions are rarer. It can also read a Graphify `graph.json` and the reports of knip, PMD, SpotBugs, JaCoCo and others, and it has a baseline mode for legacy code and a `modules --mermaid` graph. The map is optional: with no Node 22.22+, or with `--no-map`, Stalecut reviews as before and says so in the report.

The program runs under Node's permission model, runs nothing from your project, and uses no network; see [SECURITY.md](SECURITY.md). Details: [docs/reference-map.md](docs/reference-map.md). On 10000 Java files an update of 20 changed files takes 1.8-2.7 s (5.4-6.1 s before), `refs` takes 0.22-0.32 s (the 200 ms goal is missed, mostly Node starting) and the card of an unused symbol 1.0-1.6 s. Install without it (saves about 8 MB) with `--no-map` (`-NoMap` on Windows).

## Profiles

| Profile | Covers |
|---|---|
| `kotlin-android` | Kotlin, Jetpack Compose, Kotlin Multiplatform; OWASP MASVS; detekt and Lint settings |
| `typescript` | TypeScript and JavaScript, React, Next.js, Node; knip, ESLint with sonarjs, `tsc` |
| `python` | Python, Django, FastAPI, Flask; vulture, ruff, complexipy, mypy or pyright |
| `go` | Go; deadcode, golangci-lint (gocognit, gocyclo, funlen, gosec), govulncheck |
| `java` | Java, Spring, JPA, Lombok, legacy JSP apps; Error Prone, PMD, SpotBugs, JaCoCo |

All profiles are installed; the reviewer reads the ones for the languages in each change, so mixed projects work as they are.

## Does it work?

There's a small [benchmark](benchmark/): a TypeScript app and an agent-style change with 9 planted problems and 2 traps. Stalecut caught 8. A plain "review this diff" prompt on the same model caught 6, and the three it missed were the leftover and copied code, which is the whole reason this exists. After a rule fix for the one Stalecut missed, a run of the skill on its own (no subagent, as it runs in Codex, Copilot and Gemini) caught all 9. In GitHub Copilot CLI, on its default GPT model, the same skill caught 6, missing two of the copies and a hard-coded key, so results depend on the model reading the rules. None of the runs fell for the traps. It's single runs on one small fixture, written by the same person who wrote the rules, so read it as a smoke test and not a measurement.

## What it won't do well

It's an LLM reading code, so it misses things (it missed an XSS in the benchmark) and two runs won't always agree. Keep your linters, tests and security scanners; this sits alongside them.

Deciding that two functions do "the same job" is a judgement call. Sometimes they look alike on purpose, with a different format or a different caller, so read the reason before deleting.

Code reached through string routes, reflection, config or DI can look unused. The profiles list the usual places, the reference map looks in them for you, and the sweep only deletes what it's certain about, but a pattern unique to your project can still slip past. The map reads syntax, not types, so a name it cannot bind (an overload, an extension function, a wildcard import) is marked "ask" and never "certain". Its "no wrong deletions" result is on the fixtures in the repository, not on your code. In five runs per mode with Claude Sonnet subagents, one run without the map marked a stored-data key certain on the Kotlin fixture and none did with it, but the map used 10-18% more tokens on these small projects. On spring-petclinic it flagged 294 symbols "ask" because it doesn't understand Spring, JPA and Thymeleaf wiring yet. A fix is planned.

The limits are defaults, and a 40-line function cap won't suit every codebase. Change them.

Each review is an extra Sonnet pass over the diff plus a search across the project, which costs tokens.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) before reviewing code you don't trust. A new rule needs a source behind it: a paper, a book or a well-known incident.

## License

[MIT](LICENSE)

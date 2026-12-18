---
name: stalecut
description: Review the current change, or the whole project with "sweep", for code AI agents tend to leave behind - new code added beside the old code it replaces, unused code, duplication, deep complexity and security slips - then fix the findings. A sweep cleans up dead code in safe, tested batches. Use when the user asks for stalecut, or to review or clean up AI-written code.
license: MIT
---
Everything this skill needs is in its `references/` folder: [reviewer.md](references/reviewer.md) (how to review), [core.md](references/core.md) (the rules) and `profile-<language>.md` (TypeScript/JavaScript, Python, Go, Kotlin, Java).

Reference map (optional, needs Node 22.22, 24.13, 25.3 or newer): `map/` next to this file holds a local program that parses the project and records every symbol, who references it, and which configs, manifests and strings name it. It gives each unused-looking symbol a verdict (certain, likely, ask) from those facts, so the AI reads short cards and judges only what the map cannot settle. Commands and how to use it: [reviewer.md](references/reviewer.md). Start with `node --version`. If Node is not 22.22+, 24.13+ or 25.3+ (older ones have a permission-model bypass, and the launcher refuses them), `map/` is missing (installed with `--no-map`) or a map command fails, write "Reference map not used: <reason>" in the report and use the search procedure below, as before. The program is part of Stalecut, not project code: it reads the project and writes only `.stalecut/`.

Who reviews: if a Stalecut reviewer subagent is available (`code-reviewer`, or `stalecut:code-reviewer` in the Claude Code plugin), hand the review to it so the writer and the checker stay separate. Otherwise do the review yourself by following `references/reviewer.md`, and change nothing until the report is written.

Review (no "sweep" in the request):
1. Review the change against the base branch (default: the repository's default branch).
2. Show the verdict, net lines, and blocker and major findings, with a link to the report in `docs/reviews/`.
3. On REVIEW FAIL, ask whether to fix the findings. On yes, fix them, then review once more.

Sweep ("sweep" in the request). Follow rule 6 in `references/core.md`. First ask two things in one message: the scope (the whole project, the default, or one folder) and the mode ("clean up", the default, or "report only": write the sweep report and change nothing, so no branch, no build or test run, and steps 1, 3, 4 and 5 are skipped). Then:
1. Baseline: sweep only a project the user trusts, because the build and tests run its code. Show the user the exact build, test and smoke commands (from the project's agent instructions) and get a yes before the first run. Then, on a new `cleanup/<yyyy-mm>` branch, run them. If anything fails, report it and stop.
2. Run the review in sweep mode (with the map: `build`, then `cards --budget 40000` and `--dir <folder>` for a folder scope, in rounds; see reviewer.md). Show the counts per confidence level and the module graph (`modules --mermaid`), and list every **likely** and **ask** item for the user to approve or keep.
3. Safety net: for certain items with no test covering them, add tests that pin current behaviour, and commit them.
4. For each batch (certain items plus the ones the user approved): delete the items, then build, test and smoke run. If all pass, commit "cleanup: <batch>". If anything fails, revert the batch, mark it "keep" in the sweep report, and go on. With the map, run `update --files <changed files>` after each batch, and `baseline write` if the project has a `.stalecut/baseline.json`, so the batch's items leave the baseline in the same commit.
5. Finish with a full device or emulator run, or the full test suite, then report: batches done, batches reverted, net lines removed, and the branch to merge. Never merge or push without the user.

---
name: lean-review
description: Review the current change, or the whole project with "sweep", using the Lean Review code-reviewer agent (leftover old code paths, unused code, duplication, complexity, security), then fix the findings. A sweep cleans up in safe, tested batches. Use when the user types /lean-review or asks to review or clean up AI-written code.
---
The reviewer agent is `code-reviewer`, or `lean-review:code-reviewer` when Lean Review is installed as a plugin. Rules are in the project's `.claude/lean-review/rules/`, or else `${CLAUDE_PLUGIN_ROOT}/rules/`.

Review (no "sweep" in the arguments):
1. Run the reviewer agent. The brief is the base branch (default: the repository's default branch) and the change name.
2. Show the verdict, net lines, and blocker and major findings, with a link to the report in `docs/reviews/`.
3. On REVIEW FAIL, ask whether to fix the findings. On yes, fix them (or hand them to the project's coding agent), then run the reviewer once more.

Sweep ("sweep" in the arguments). Follow rule 6 in the core rules:
1. Baseline: on a new `cleanup/<yyyy-mm>` branch, run the build, the tests and the smoke run from CLAUDE.md. If anything fails, report it and stop.
2. Run the reviewer with "sweep". Show the counts per confidence level, and list every **likely** and **ask** item for the user to approve or keep.
3. Safety net: for certain items with no test covering them, add tests that pin current behaviour (or hand this to the project's test agent), and commit them.
4. For each batch (certain items plus the ones the user approved): delete the items, then build, test and smoke run. If all pass, commit "cleanup: <batch>". If anything fails, revert the batch, mark it "keep" in the sweep report, and go on.
5. Finish with a full device or emulator run, or the full test suite, then report: batches done, batches reverted, net lines removed, and the branch to merge. Never merge or push without the user.

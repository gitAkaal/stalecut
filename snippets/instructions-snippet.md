<!-- Paste into your project's agent instructions: CLAUDE.md (Claude Code), AGENTS.md (Codex, Copilot) or GEMINI.md (Gemini CLI). -->
## Code quality (Lean Review)
- All code follows the Lean Review rules in the `lean-review` skill (`references/core.md` and the profile for each language). New code replaces old code in the same change, never beside it. Before writing anything new, search for existing code that does the job and reuse or change it.
- After every code change, run lean review before the tests. On REVIEW FAIL, fix the findings and review once more.
- Monthly: run a lean review sweep for dead and duplicate code across the whole project.

<!-- Paste into your project's agent instructions: CLAUDE.md (Claude Code), AGENTS.md (Codex, Copilot) or GEMINI.md (Gemini CLI). -->
## Code quality (Stalecut)
- All code follows the Stalecut rules in the `stalecut` skill (`references/core.md` and the profile for each language). New code replaces old code in the same change, never beside it. Before writing anything new, search for existing code that does the job and reuse or change it.
- After every code change, run stalecut before the tests. On REVIEW FAIL, fix the findings and review once more.
- Monthly: run a stalecut sweep for dead and duplicate code across the whole project.

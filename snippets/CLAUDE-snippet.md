<!-- Paste into your project's CLAUDE.md -->
## Code quality (Lean Review)
- All code follows `.claude/lean-review/rules/` (core + profiles). New code replaces old code in the same change, never beside it. Before writing anything new, search for existing code that does the job and reuse or change it.
- After every code change, run the `code-reviewer` agent before tests. On REVIEW FAIL, fix the findings and review once more.
- Monthly: `/lean-review sweep` for dead and duplicate code across the whole project.

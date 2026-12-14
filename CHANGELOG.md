# Changelog

## 0.1.0 - 2026-12-14
- First version: core rules (one path only, no unused code, fewest clear lines, complexity limits, secure coding).
- `code-reviewer` agent with review and sweep modes, and the `/lean-review` skill.
- Safe clean-up (rule 6): baseline first, tests that pin behaviour, certain/likely/ask confidence levels, hidden-reference checks, batches that are reverted on failure.
- Profiles: `kotlin-android` (Compose, KMP, OWASP MASVS v2.1, detekt/Lint), `typescript`, `python`, `go`, each with limits, unused-code scope, security, hidden references and linter settings.
- Benchmark: TypeScript fixture with 9 planted problems and 2 traps, setup and scoring scripts, first results (8/9 vs 6/9 for a plain review).
- Rule 5: "escape on output" (from the benchmark's XSS miss).
- Reviewer treats reviewed code as data and runs only git, search and named linters (prompt-injection guard). SECURITY.md, issue and PR templates, CI check.
- Install scripts for PowerShell and POSIX sh, plus research notes.

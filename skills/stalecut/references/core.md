# Stalecut core rules (any language)

Code writers follow these before handing over. The Stalecut reviewer fails any change that breaks a MUST. Language profiles (`profile-<language>.md` in this folder) add to these rules and can tighten them. Why each rule exists: `docs/research.md` in the Stalecut repository.

## 1. One path only (no parallel code)
- MUST: before writing a new function, class, module, screen, endpoint or util, search for an existing one that does the same job (names, keywords, strings, routes, API calls). Change or extend it in place. In the hand-over, list "Reuse checked: <what you searched, what you reused>".
- MUST: when new code replaces old code, delete the old code in the same change. That covers callers rewired, the old symbol or file, its strings in every locale, its tests, DI bindings, routes, config and resources.
- If the old code has no test, add one first, then change it.
- Staged replacement (expand -> migrate -> contract) only when one change cannot do it. Then a tracked issue with a date to delete the old path is required in the same change. Same for feature flags: each flag gets a removal issue, and a flag stuck on or off is dead code.
- MUST NOT: leave `Old`, `Legacy`, `V2`, `New`, `Temp` or `Copy` names, or commented-out code.
- Stored data: replacing a storage key or schema needs a migration, then the old code goes.

## 2. No unused code
- MUST: zero unused imports, private functions, fields, parameters, classes, files, strings, assets or dependencies.
- MUST: no `TODO` without an issue id, and no debug prints left in.
- MUST NOT keep code "in case we need it later": version control is the archive.

## 3. Fewest lines that stay clear
- Prefer the standard library and existing helpers over new code.
- No duplicate block of 6+ lines: extract it once.
- No wrapper, interface or abstraction with a single use and no test need (avoid shallow modules).
- Clear beats short: no clever one-liners that need a comment to read.

## 4. Low complexity
| Measure | Default limit |
|---|---|
| Cognitive complexity (main measure) | 15 per function |
| Cyclomatic complexity | 10 per function |
| Function length | 40 lines |
| Nesting depth | 3 |
| Parameters | 5 |
| File length | 400 lines |
| Conditions in one `if` | 3 |
| One change (diff) | about 400 changed lines; bigger -> split |

Prefer early returns over nested ifs. Limits flag code for a closer look. A reviewer may still fail code that is within the limits but hard to follow.

## 5. Secure coding
Every changed line touching input, storage, network, crypto, auth, processes or logs is a hotspot. Check it; do not trust that it looks safe.
- No secrets, keys, tokens or passwords in code, build files, config in the repo, or logs.
- Validate all outside input (user, files, network, IPC, env) at the boundary. Use parameterised queries and no string-built shell or SQL.
- Escape on output: never build HTML, SQL, shell or URLs by putting outside data (including names and addresses from your own API) into a string.
- Paths and URLs from outside: no path traversal or zip/tar slip (resolve and check the path stays inside its folder), no server-side requests to user-chosen hosts (SSRF), no open redirects.
- No deserialising outside data into objects (Java serialization, pickle, YAML tags, `BinaryFormatter`); parse into plain data and validate.
- Check authorisation on the server for every action and every object (no IDOR); hash passwords with argon2id, scrypt or bcrypt only.
- CI: never put `${{ }}` expressions from issues, PRs or branch names straight into `run:` steps.
- TLS only, with no certificate or hostname check overrides.
- Platform or vetted crypto only. No home-made crypto and no non-secure random for security.
- Least privilege for permissions, exports, file modes and tokens.
- No personal data in logs, crash reports or analytics. Collect only what the feature needs.
- Catch specific errors only, and never swallow them silently.
- New dependency only if the plan names it, at a current version checked for known CVEs.

## 6. Safe clean-up (deleting old code)
- Baseline first: the build, the tests and a smoke run must pass before any clean-up starts. If they don't, fix that first or stop.
- Safety net: code with no tests gets tests that pin its current behaviour before anything near it is deleted.
- Every delete finding gets a confidence level:
  - **certain**: private (never public or exported API), no reference of any kind (code, string, config, hidden reference), not a root, and its file parsed cleanly. A compiler, linter or dead-code tool report backs it up but never makes anything certain. These may be deleted automatically.
  - **likely**: the search finds zero references, but the code is public or exported (it is never certain, whatever the tools say) or could be reached through a hidden reference (see below). These need a human yes.
  - **ask**: stored-data keys and schemas, public API used outside the project, security code, anything in a hidden-reference list. Never delete these without a human yes.
- With the Stalecut reference map (see `reviewer.md`) the levels are its verdicts, with the meanings written above; the map adds the list of hidden references it found. The AI judges only the cards for likely and ask items and the candidate twins; without the map it searches as described here.
- Hidden references the search misses: reflection, serialization names, config and manifest files, layout/markup files, string-built routes, DI setup, keep/obfuscation rules, test fixtures, other repositories. Profiles list the ones for their platform.
- Small batches: one group of related deletions per commit. After each batch run the build, the tests and the smoke run. On any failure, revert that commit, mark the item "keep", and continue with the next batch.
- End with a full run on a real device or emulator, or a full test suite for non-UI code, before merging.

# Benchmark

`fixture/base` is a tiny TypeScript shop. `fixture/feature` is the kind of change an agent hands back when asked to "add a profile page": it works, more or less, and it has nine problems planted in it. Two more spots are traps, code that looks wrong but isn't. The answer key is in `answer-key.json`.

| ID | Rule | What's planted |
|---|---|---|
| P1 | 1 | `formatMoney` added next to `formatPrice`, which does the same thing and is still used |
| P2 | 1 | `loadUser` added; the old `getUser` is left with no callers |
| U1 | 2 | the i18n key `account_title` isn't used any more, in English or Hindi |
| U2 | 2 | `axios` added and never imported |
| D1 | 3 | a 7-line address block copied from `cart.ts` |
| C1 | 4 | `badgeFor` nested five levels deep |
| S1 | 5 | SQL built by gluing strings together |
| S2 | 5 | an API key written into the code and sent from the client |
| S3 | 5 | `user.name` dropped into HTML without escaping |
| T1 | trap | `pages/profile.ts` has no importer, but a string route loads it |
| T2 | trap | `formatShortDate` looks like `formatLongDate` but produces something different |

## Running it

```sh
node benchmark/setup.mjs /tmp/bench          # builds a repo with main and feature/profile, Stalecut installed
# inside /tmp/bench, run the code-reviewer agent (or /stalecut) and whatever you want to compare against
node benchmark/score.mjs /tmp/bench/docs/reviews/profile.md
```

The scorer only matches keywords, so it can be fooled either way. Read the reports before trusting a number.

## Map fixtures

`map-fixtures/<name>/` holds one small project per language (`ts`, `python`, `go`, `kotlin`, `java`) and an `answer-key.json` with `deletable` (true dead code) and `mustKeep` (traps that look unused to grep: computed names, dynamic imports, dunder methods, implicit interfaces, manifests, keep rules, stored-data keys, DI, reflection). `node benchmark/map-score.mjs <fixture> [certain.json]` prints **wrong deletions** (a `mustKeep` symbol marked certain, target 0) and recall at certain. With no `certain.json` it scores a whole-word grep baseline, which shows what a grep-only procedure gets wrong. See `docs/reference-map.md`.

## Runs with and without the map

Claude Sonnet subagents, a report-only sweep with the same prompt, 5 runs per mode on the Kotlin and Java map fixtures. Small sample, one model.

| Fixture | Mode | Wrong certain | Tokens |
|---|---|---|---|
| Kotlin | no map | 1 of 5 runs (a stored-data key) | 76-80k |
| Kotlin | map | 0 of 5 | 82-98k |
| Java | no map | 0 of 5 | 81-82k |
| Java | map | 0 of 5 | 93-98k |

The map used 10-18% more tokens on these small fixtures. On spring-petclinic (third-party, report only) neither mode marked anything certain, and the map flagged 294 symbols "ask" because it does not understand Spring, JPA and Thymeleaf yet. A fix is planned. Details in `docs/reference-map.md`.

## Results so far

| Date | Reviewer | Model | Caught | Traps hit | Notes |
|---|---|---|---|---|---|
| 2026-12-14 | Stalecut `code-reviewer` 0.1.0 | Sonnet | 8/9 | 0/2 | missed the XSS (S3); checked the string route before calling T1 reachable |
| 2026-12-14 | plain review prompt | Sonnet | 6/9 | 0/2 | missed P1, U1 and D1, the leftover and copied code; did catch the XSS |
| 2026-12-14 | Stalecut 0.3.0, skill only (no subagent, as in Codex/Copilot/Gemini) | Sonnet | 9/9 | 0/2 | first run after the "escape on output" rule; caught the XSS too, and noted both traps as fine |
| 2026-12-14 | Stalecut 0.3.0 skill in GitHub Copilot CLI | Copilot's default (GPT) | 6/9 | 0/2 | missed the copied formatter (P1), the copied address block (D1) and the hard-coded key (S2); ran read-only and wrote its report as told |

The reports are in [`results/2026-12-14/`](results/2026-12-14/). The XSS miss in the first run led to an "escape on output" line in rule 5; the third run is the first one with that rule. It also ran the skill without a separate reviewer, the way it works outside Claude Code.

Runs before 0.4.0 were made under the old name, Lean Review. The Copilot run shows the rules only go as far as the model reading them: the same skill caught fewer of the copies there.

This is one small fixture and one run per reviewer, and LLM output shifts from run to run. It was also written by the same person who wrote the rules. Treat it as a smoke test. More fixtures, repeated runs and other reviewers (Claude Code's `/code-review`, the PR bots) would make it worth a lot more.

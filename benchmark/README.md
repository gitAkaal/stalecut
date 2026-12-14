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
node benchmark/setup.mjs /tmp/bench          # builds a repo with main and feature/profile, Lean Review installed
# inside /tmp/bench, run the code-reviewer agent (or /lean-review) and whatever you want to compare against
node benchmark/score.mjs /tmp/bench/docs/reviews/profile.md
```

The scorer only matches keywords, so it can be fooled either way. Read the reports before trusting a number.

## Results so far

| Date | Reviewer | Model | Caught | Traps hit | Notes |
|---|---|---|---|---|---|
| 2026-12-14 | Lean Review `code-reviewer` 0.1.0 | Sonnet | 8/9 | 0/2 | missed the XSS (S3); checked the string route before calling T1 reachable |
| 2026-12-14 | plain review prompt | Sonnet | 6/9 | 0/2 | missed P1, U1 and D1, the leftover and copied code; did catch the XSS |

Both reports are in [`results/2026-12-14/`](results/2026-12-14/). The XSS miss led to an "escape on output" line in rule 5, and there hasn't been a re-run since.

This is one small fixture and one run per reviewer, and LLM output shifts from run to run. It was also written by the same person who wrote the rules. Treat it as a smoke test. More fixtures, repeated runs and other reviewers (Claude Code's `/code-review`, the PR bots) would make it worth a lot more.

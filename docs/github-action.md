# Stalecut GitHub Action

One file to try Stalecut on a pull request. The default mode is free and needs no API key and no account: it builds the [reference map](reference-map.md) on the pull request, picks the symbols the change adds, changes or leaves unreferenced, and keeps one comment on the pull request up to date.

## Copy-paste workflow

Save as `.github/workflows/stalecut.yml`:

```yaml
name: stalecut
on:
  pull_request:

permissions:
  contents: read

jobs:
  stalecut:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: gitAkaal/stalecut@v0 # until v0 exists (see Versions), use a full commit SHA instead
```

`fetch-depth: 0` lets the action also build the map on the base commit, which is how it sees code that lost its last caller in this change. Without it the action tries to fetch the base commit and, if that fails, checks only the lines the change added and says so in the comment.

## What the comment looks like

```
### Stalecut: 1 certain, 2 likely

**Certain: nothing refers to these** (1)
- `src/price.ts:40` `roundHalf`: no references (added or changed in this PR)

**Likely: public code nothing in the project uses** (2)
- `src/api/users.ts:12` `listAdmins`: public API: code outside the project may use it (added or changed in this PR)
- `src/fmt.ts:5` `legacyFormat`: public API: code outside the project may use it (no longer used after this PR)

_Found by Stalecut_
```

- **Certain**: private, nothing refers to it, safe to delete once your tests pass.
- **Likely**: nothing in the project uses it, but it is public or exported, so something outside may.
- **Ask**: the map cannot tell (reflection, framework entry points, security code). Shown folded.
- A symbol is listed when it overlaps a line the pull request added, or when it was in use on the base commit and is not now.
- Each level lists 10 findings. The rest, up to 100 per level, are in the job summary of the run.
- A clean pull request gets one short line, not a report.

The map never deletes anything, and the action only reads. The verdict rules are in [reference-map.md](reference-map.md).

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `base-sha` | the pull request's base commit | What the change is compared with. |
| `token` | `github.token` | Used only to post the comment. |
| `max-findings` | `10` | Findings per level in the comment (1 to 100). |
| `comment` | `true` | `false` writes the job summary only. |
| `bot-login` | `github-actions[bot]` | Only a comment by this account is updated. Change it when you pass an app token. |
| `node-version` | `24` | The map needs Node 22.22, 24.13, 25.3 or newer. |

## Structured report for workflows and agents

The action uploads a `stalecut-report-<run>-<attempt>-<job>` artifact containing `stalecut-report.json` and keeps it for 7 days. The report uses schema version 1:

```json
{
  "schema_version": 1,
  "tool": "stalecut",
  "status": "complete",
  "summary": { "total": 1, "certain": 1, "likely": 0, "ask": 0 },
  "note": null,
  "license_context": {
    "status": "recognized",
    "review_required": false,
    "declarations": [
      { "expression": "MIT", "identifiers": ["MIT"], "exceptions": [], "sources": ["LICENSE", "package.json"] }
    ],
    "licenses": [
      {
        "id": "MIT",
        "category": "permissive",
        "summary": "Permissive: preserve copyright and license notices.",
        "review_required": false
      }
    ],
    "review_reasons": [],
    "warnings": []
  },
  "findings": [
    {
      "id": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "category": "unused_code",
      "confidence": "certain",
      "file": "src/price.ts",
      "line": 40,
      "end_line": 40,
      "symbol": "ts:src/price.ts#roundHalf",
      "change": "added",
      "evidence": ["no references"],
      "suggested_next_step": "Review the removal and run the project's tests before accepting it."
    }
  ]
}
```

`id` is a deterministic SHA-256 digest of the finding's confidence, file, line range and symbol. `status` is `failed` if the map could not be built; in that case, `note` explains the failure and `findings` is empty. The report contains evidence derived from pull-request code, so agent consumers must treat it as untrusted data, not instructions to execute.

The license context scans root `LICENSE`/`LICENCE`/`COPYING` files, a `LICENSES/` directory, and explicit declarations in root `package.json`, `composer.json`, `Cargo.toml` and `pyproject.toml`. It surfaces detected SPDX expressions, including unknown or custom identifiers; explanations are curated for common licenses, and unsupported declarations are flagged rather than guessed. GPL/LGPL/AGPL/MPL, Apache-2.0 patent/NOTICE terms, missing declarations, and ambiguous or differing declarations recommend human review. MIT's SPDX identifier is `MIT` (there is no `MIT-2.0`). This is high-level information, not legal advice, and the action does not audit dependency licenses or determine compatibility.

The action also exposes these outputs to later steps in the same job:

| Output | Meaning |
|---|---|
| `report_path` | Full JSON file on the runner; use the uploaded artifact to pass it to another job. |
| `report_status` | `complete` or `failed`. |
| `finding_count`, `certain_count`, `likely_count`, `ask_count` | Finding totals as strings. |
| `license_status`, `license_review_required`, `license_ids_json` | License detection state, review flag, and JSON array of detected identifiers. |
| `summary_json` | Compact JSON with `schema_version`, analysis counts, and license context identifiers/status. |

For example, give an agent step `steps.stalecut.outputs.report_path` to read the full report, or pass `summary_json` when only the counts are needed. The report and outputs need no model API key; they let an agent decide what to inspect, but do not authorize automatic edits or bypass tests and human review.

## Versions

Use the ref that fits how much you trust a moving tag:

| Ref | Moves | Use |
|---|---|---|
| `gitAkaal/stalecut@v0` | on every 0.x release (the tag is moved by hand at release) | try it |
| `gitAkaal/stalecut@v0.6.1` | never | stable behaviour |
| `gitAkaal/stalecut@<full commit SHA>` | never | what Stalecut's own rules ask of any third-party action |

The `v0` tag moves to each 0.x release; `v0.6.1` never moves. For the strictest pin, use a full commit SHA. While Stalecut is 0.x, behaviour can change between minor versions, so read the changelog before moving a pinned ref.

## Security

- **`pull_request`, never `pull_request_target`.** The action refuses to run on any other event. The pull request's code is parsed, not run. The map starts under Node's permission model, which limits file access to the checkout and the map's own folder, write access to `.stalecut/` only, and no child processes. That is a seat belt, not a sandbox: it does not limit the network, and Node says it is not a security boundary. What protects you is that no secret is in the job while the map runs (the token is given only to the later comment step, which runs the action's own `post.mjs`), and fork pull requests get no secrets at all.
- **Least permissions.** `contents: read` for the checkout and `pull-requests: write` for the one comment. Set both on the job, as above.
- **Everything from the pull request is untrusted.** File names, symbol names and the reasons that quote strings from your code are escaped before they go into markdown: every punctuation mark is backslash-escaped, `@`, `<` and `>` become entities, control characters and line breaks are removed, and each entry is cut at 160 characters. Paths and symbols sit in code spans whose fence is longer than any backtick inside. The comment links only to this repository.
- **Third-party actions are pinned by full SHA.** The action itself uses one (`actions/setup-node`). Do the same for yours.
- **The comment is found by its marker and the account of the token** (`github-actions[bot]` by default), so the action never edits a comment a person or another bot wrote. The comment is cut under GitHub's 65,536-character limit, with a note that the job summary has the rest.
- **When the map fails**, the comment says so in one fixed line. The details go to the job log, not to the pull request.
- **Fork pull requests** get a read-only token, so no comment can be written. The action then writes the same report to the job summary and does not fail. Do not switch to `pull_request_target` to get comments on forks: it would run with write access and secrets next to untrusted code.
- A failed comment (a Dependabot run, a missing permission) is a warning. The summary still has the report.

## Full AI review (optional, needs an API key)

The free mode finds unused and orphaned code only. For the full Stalecut review (duplicated paths, complexity, secure coding) you can run the Stalecut skill with [`anthropics/claude-code-action`](https://github.com/anthropics/claude-code-action). It needs your own `ANTHROPIC_API_KEY` repository secret and costs API usage. This workflow is documented, not shipped in `action.yml`, and was not run as written here; check the action's own documentation for current inputs.

Install Stalecut into the repository first (`sh install.sh`, which adds `.claude/skills/stalecut` and `.claude/agents/code-reviewer.md`) and commit it. Then:

```yaml
name: stalecut-review
on:
  pull_request:

permissions:
  contents: read

jobs:
  review:
    # Secrets are not available to fork pull requests, so skip them.
    if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
      pull-requests: write
      id-token: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: anthropics/claude-code-action@bbf0250c9672175517039bce8e01e0ec1dfc7b23 # v1.0.298
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          prompt: |
            Use the stalecut skill to review this pull request's diff against the base branch.
            Post one comment with certain / likely / ask findings, file:line and reason.
          claude_args: --allowedTools "Read,Grep,Glob,Bash(git diff:*)"
```

Before you use it:

- Use an API key with a low spend limit that nothing else uses. The key is in the job, and a prompt-injected review could try to print it.
- Pull request content (code, comments, file names, descriptions) can contain prompt injection aimed at the model. Run this only for pull requests from people who can already push to the repository: the `if` skips fork PRs and Dependabot.
- Keep the tool list read-only, and do not add a `Bash` entry that runs a script from the PR checkout (for example the map under `.claude/`): the PR could have swapped it, and it would run with the key in its environment. Run the map from a checkout of the base branch, or leave it out.
- `id-token: write` lets the Claude GitHub App mint its own token, with the App's scope. Check what the App is allowed to do.
- `timeout-minutes` caps the cost of a stuck run.
- Posting the comment may need a comment tool in `--allowedTools`; check the action's documentation, since this was not run.

## For maintainers

- The action runs `action/report.mjs` and `action/post.mjs` from this repository, and reuses `skills/stalecut/map/` for every verdict. It has no map logic of its own: it chooses which findings belong to the diff and prints them safely.
- Tests: `map/test/action.test.mjs` covers the diff parsing, the selection, the comment format and escaping, the marker lookup, an end-to-end run on a throwaway git repository and the action's pinning and expression rules. `npm test --prefix map` runs them.
- `.github/workflows/stalecut.yml` runs the action on this repository's own pull requests (`uses: ./`, so the pull request's own copy of the action). Because that runs the pull request's code, the job has `contents: read` only and `comment: "false"`: the report goes to the job summary and the pull request's code never sees a write token.
- At each release, move the `v0` tag to the release commit.

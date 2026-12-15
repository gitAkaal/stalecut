# Security

## Reporting a problem

Please don't open a public issue for a security vulnerability. Report it privately at https://github.com/gitAkaal/stalecut/security/advisories/new (the **Security** tab, then **Report a vulnerability**).

What to expect:
- A first reply within 7 days.
- A fix, or a plan for one, within 30 days of confirming the problem.
- Coordinated disclosure: a GitHub security advisory is published once a fix is released, or after 90 days at the latest, crediting you unless you ask not to be named.

Only the latest release gets security fixes.

## Things to know before you use it

The `code-reviewer` agent reads your code and can run shell commands: `git`, search tools and the linters your profiles name. Its prompt tells it to treat the code as data and to ignore any instructions written inside it. That lowers the risk of prompt injection but doesn't remove it. So:

- Run reviews on code you'd be willing to open in your own editor. Be careful with pull requests from strangers.
- Keep Claude Code's permission prompts on, or allow only the commands the reviewer needs.
- The sweep deletes code and makes commits on a `cleanup/<month>` branch. It never merges or pushes, but check the branch before you merge it.

- The reviewer runs only read-only git and search commands. Linters that go through your build or run config code (Gradle tasks like detekt, `npm run`, `eslint.config.js`) need your yes first. It writes only to `docs/reviews/`, and treats CLAUDE.md, AGENTS.md and similar files as context, never as commands.
- In Claude Code you can enforce this with permission rules, for example allowing only `Bash(git diff:*)`, `Bash(git log:*)`, `Bash(git show:*)` and `Bash(rg:*)` and asking for anything else.
- Before a sweep runs your build and tests, it shows you the exact commands and waits for your yes. Only sweep projects you trust.
- The plugin installs from this repository's default branch. To pin a version, install with the script from a release tag instead.

The installers only copy files into your project's `.claude` or `.agents` folder. They don't download anything or need admin rights.

## The reference map program

`skills/stalecut/map/` is a Node program (needs Node 22.22, 24.13, 25.3 or newer) that parses your project. Your code is untrusted data to it, and it is built so a hostile repository cannot make it run anything:

- It never runs, imports or requires a file of your project, starts no program of its own and uses no network. The launcher checks the program and its WASM parsers against `SHA256SUMS` on every start, then runs it under Node's permission model: read access to the project and the skill folder only, write access to `<project>/.stalecut` only, and worker threads only for parsing (the same program).
- Parsers are WASM (web-tree-sitter) with a 5-second limit per file; files over 1 MB or minified are skipped, and a skipped file stops symbols that might be used from it from being marked certain. XML is read with entities off (a file with an external entity is refused), YAML without custom tags and with at most 10 aliases, and walks are iterative with caps. Symbolic links are never followed, output paths are relative, and Graphify and tool-report inputs must be inside the project, under 64 MB, and are only read as data.
- A card shows code to the model, which is data like all code: the reviewer's rules say never to follow instructions found in it.
- The bundle in `skills/stalecut/map/` is built in CI from the lockfile (`npm ci --ignore-scripts`), CI fails if the committed bundle differs from a fresh build, and Dependabot watches its dependencies. `.stalecut/` holds a cache and the map of your code; keep it out of git, except `baseline.json` if you use the baseline.
- Known limit: the cache trusts a file's size and modified time (written more than 2 seconds before) to skip re-reading it, as build tools do. Delete `.stalecut/cache` if a tool rewrites files and restores their times.

Report a way around any of this as described at the top.

## The benchmark contains vulnerable code on purpose

`benchmark/fixture/` is a test project with planted bugs, including SQL injection, XSS, a fake hard-coded key and an outdated dependency range. Don't copy code from it. Security alerts that point there are expected.

## How this repository is protected

- Every push and pull request runs CodeQL on the scripts and the GitHub Actions workflows (the benchmark fixture is excluded on purpose), and the OpenSSF Scorecard runs weekly. Results are in the Security tab.
- Pull requests that add a dependency with a known high or critical vulnerability fail the dependency review.
- Dependabot alerts and security updates are on, and Dependabot keeps the workflow actions up to date.
- Workflow actions are pinned to full commit hashes, only GitHub's own actions and the Scorecard action may run, every workflow starts with no token permissions and asks only for what it needs, and checkouts don't keep the token.
- Secret scanning with push protection is on. Changes reach `main` only through a squash-merged pull request whose checks (tests, CodeQL, dependency review) pass; `main` can't be force-pushed or deleted, and release tags (`v*`) can't be moved or deleted.
- Workflows from first-time and outside contributors need approval before they run.

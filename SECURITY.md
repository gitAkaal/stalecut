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

- The reviewer runs only read-only git and search commands and the Stalecut map program. The map program is a local Node program that makes no network calls and writes only to `.stalecut/` in your project. Linters that go through your build or run config code (Gradle tasks like detekt, `npm run`, `eslint.config.js`) need your yes first. The reviewer writes only to `docs/reviews/` and `.stalecut/`, and treats CLAUDE.md, AGENTS.md and similar files as context, never as commands.
- In Claude Code you can enforce this with permission rules, for example allowing only `Bash(git diff:*)`, `Bash(git log:*)`, `Bash(git show:*)` and `Bash(rg:*)` and asking for anything else.
- Before a sweep runs your build and tests, it shows you the exact commands and waits for your yes. Only sweep projects you trust.
- The plugin installs from this repository's default branch. To pin a version, install with the script from a release tag instead.

The installers only copy files into your project's `.claude` or `.agents` folder. They don't download anything or need admin rights.

## The reference map program

`skills/stalecut/map/` is a Node program (needs Node 22.22, 24.13, 25.3 or newer) that parses your project. Your code is untrusted data to it. What the code does, and what it does not, in plain terms:

- It never runs, imports or requires a file of your project and starts no program of its own. The launcher refuses Node versions with the permission-model symlink bypass (CVE-2025-55130), then runs the program under Node's permission model: read access to the project and the skill folder, write access to `<project>/.stalecut`, worker threads only for parsing (the same program), no child processes.
- Links: the launcher refuses a `.stalecut` that is a link or not a directory, refuses a root that is a filesystem root or your home folder, and passes only real paths to the permission model. The program reads only regular files whose real path is inside the real root (no links, pipes or devices), never follows a link when listing, reading, writing or deleting, and refuses a report or graph path that resolves outside the project. This is checked by tests with a junction on Windows and a symlink elsewhere; it is not a proof against a race (a link swapped in while it runs) by someone who already has write access to your project. A folder's real path is remembered with its inode and changed time and looked at again on every use, so a folder swapped for a link during a run is refused at its next read.
- Network: the program contains no network code, but Node's permission model does not block the network, so this is a property of the code and its dependency list (pinned, from a lockfile, built with `npm ci --ignore-scripts`, audited in CI), not something Node enforces.
- Parsers are WASM (web-tree-sitter) with a 5-second limit per file; files over 1 MB or minified are skipped (a file is size-checked before it is read), and a skipped file stops symbols that might be used from it from being marked certain. XML is read with entities off, YAML without custom tags and with at most 10 aliases, walks are iterative with caps, and the regular expressions are linear (a test runs a file of 900,000 blank lines). Report and graph files are read as data and are capped at 64 MB.
- `.stalecut/` is not trusted. A repository or archive can ship a cache, an index, a map, a baseline or a sweep state. Cache and index entries are shape-checked and keyed by the file's inode and changed time (which an archive cannot know or preset), and decompressing is capped at 64 MB. The map is read only if this checkout's own build wrote it: `build` records the inode and changed time of every map file in `.stalecut/seal.json`, and a map without a matching seal (copied, archived, shipped in a repository or edited) is refused with "was not written by a build in this checkout", so no verdict from a foreign map is ever shown. A map whose source or config files (manifests, XML, properties, keep rules) have changed is refused too. A file added after the build is not seen by the read commands (`unused`, `refs`, cards) until `update` or `build` runs, so run one of them after adding files (a `refs` card of a symbol already marked used, on a sharded map, checks only the files it shows: a used symbol cannot become a wrong deletion). The seal stops anything that arrives from outside; it does not stop someone who can already write to your working copy (stated below). The inode and changed time are hard to guess, not secret: on a filesystem whose changed time has 1 or 2 second steps (FAT, some network mounts) a seal shipped in a repository could in principle be guessed, so treat a `.stalecut/` that came from someone else as untrusted and run `build --fresh`. A baseline and a Graphify graph are read only when you name the file, and a graph can only add caution. A report can add caution or order but never replaces the code on a card. `.stalecut/state/` (what `update` starts from: symbols, refs and hidden references per file) is covered by the same seal and is read only after it matches. It is plain JSON and raw number columns, shape-checked and range-checked on read (nothing is deserialised into objects), and it carries the program's hash, so any other build ignores it. Config files (manifests, XML, properties, keep rules) that a rule pack reads are not taken on trust from `update --files`: their content is compared on every update, and every command that reads the map checks their recorded hash like a source file's, because a missed change could drop a hidden reference and make a symbol look unused. A sharded save writes each shard file next to its place and renames it over; the single `map.json`, the four state files and `seal.json` are rewritten in place (removed, then written new). The seal is written last, so a crash at any point leaves a file the seal refuses, and the next run rewrites everything. The seal stamps the files as they are on disk when the save ends: a writer that changes `.stalecut/` or the project while a build or update runs (minutes on a large project) can get its file sealed. Defending against a concurrent writer to your checkout is out of scope. `.stalecut/.gitignore` keeps the store out of commits except `baseline.json`.
- A card shows code to the model, which is data like all code: the reviewer's rules say never to follow instructions found in it. Fences are longer than any backtick run in the code and control characters are stripped from the text output.
- Integrity of the install: `SHA256SUMS` sits next to the program, so the launcher's check finds a damaged or edited copy by accident, not a hostile one: a repository that ships its own `skills/` folder ships matching sums. For a project you do not trust, install from a release tag into your user-level `~/.claude/skills`, outside the reviewed repository. The bundle is built in CI from the lockfile and CI fails if the committed bundle differs from a fresh build.
- Known limit: the cache trusts a file's size and changed time (more than 2 seconds old) and inode to skip re-reading it, as build tools do. Delete `.stalecut/cache` (or use `build --fresh`) if a tool rewrites files and restores their times.

Report a way around any of this as described at the top.

## The benchmark contains vulnerable code on purpose

`benchmark/fixture/` is a test project with planted bugs, including SQL injection, XSS, a fake hard-coded key and an outdated dependency range. Don't copy code from it. Security alerts that point there are expected.

## How this repository is protected

- Every push and pull request runs CodeQL on the scripts and the GitHub Actions workflows (the benchmark fixture, the map fixtures, the map's test fixtures and the generated map bundle are excluded on purpose), and the OpenSSF Scorecard runs weekly. Results are in the Security tab.
- Pull requests that add a dependency with a known high or critical vulnerability fail the dependency review.
- Dependabot alerts and security updates are on, and Dependabot keeps the workflow actions up to date.
- Workflow actions are pinned to full commit hashes, only GitHub's own actions and the Scorecard action may run, every workflow starts with no token permissions and asks only for what it needs, and checkouts don't keep the token.
- Secret scanning with push protection is on. Changes reach `main` only through a squash-merged pull request whose checks (tests, CodeQL, dependency review) pass; `main` can't be force-pushed or deleted, and release tags (`v*`) can't be moved or deleted.
- From the first release after 0.6.0, each release has `stalecut-<tag>.tar.gz` and its signed build provenance (`.intoto.jsonl`). Check a download with `gh attestation verify stalecut-<tag>.tar.gz --repo gitAkaal/stalecut`.
- Workflows from first-time and outside contributors need approval before they run.

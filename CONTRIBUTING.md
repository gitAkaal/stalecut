# Contributing

Thanks for looking. The project tries to follow its own rules, so please keep files short and change things where they are instead of adding a new file next to an old one.

Found a bug, or want something it doesn't do? Open an issue. For a security problem, use the private route in `SECURITY.md` instead.

If you want to add or change a rule or a limit, open an issue first and link whatever backs it up: a paper, a book, a well-known incident. The rule then gets a row in `docs/research.md`.

New language profiles are very welcome. Copy `docs/new-profile-template.md` to `skills/stalecut/references/profile-<name>.md`, write only what differs from `core.md`, and include linter settings that match the core limits.

If you change the agent or the skill, try it on a real repository first and paste the review it produced into the pull request. Try to keep the agent prompt around 30 lines, since every line is paid for on every review.

Code follows `skills/stalecut/references/core.md`, the same rules the tool checks. If you change what the reference map does, add or update a test in the same pull request. With Node 22.22 or 24.13 and up:

```sh
npm ci --ignore-scripts --prefix map
npm run bundle --prefix map    # after any change in map/
npm test --prefix map
node exports/generate.mjs --check
```

New benchmark fixtures, or runs against other reviewers, are some of the most useful things you can send. See `benchmark/README.md`.

Please add a line to `CHANGELOG.md` with your change.

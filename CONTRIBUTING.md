# Contributing

Thanks for looking. The project tries to follow its own rules, so please keep files short and change things where they are instead of adding a new file next to an old one.

If you want to add or change a rule or a limit, open an issue first and link whatever backs it up: a paper, a book, a well-known incident. The rule then gets a row in `docs/research.md`.

New language profiles are very welcome. Copy `docs/new-profile-template.md` to `skills/lean-review/references/profile-<name>.md`, write only what differs from `core.md`, and include linter settings that match the core limits.

If you change the agent or the skill, try it on a real repository first and paste the review it produced into the pull request. Try to keep the agent prompt around 30 lines, since every line is paid for on every review.

New benchmark fixtures, or runs against other reviewers, are some of the most useful things you can send. See `benchmark/README.md`.

Please add a line to `CHANGELOG.md` with your change.

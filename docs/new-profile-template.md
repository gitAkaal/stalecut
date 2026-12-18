# Profile: <language / platform>

Copy this file to `skills/stalecut/references/profile-<name>.md` to add a language. Only write what differs from or adds to `core.md`.

## Limits
- <limits that differ from core, e.g. JSX components up to 60 lines>

## Unused code also means
- <language-specific leftovers: unused exports, CSS classes, migrations...>

## Security
- <platform hotspots, mapped to a known standard: OWASP ASVS (web), MASVS (mobile), CWE Top 25>

## Hidden references (clean-up)
- <where code is reached without a visible call on this platform: reflection, config and manifest files, string routes, DI, keep rules>

## Tools (reviewer uses their output when the project has them)
- <linters / dead-code finders and the settings that match the core limits, e.g. ESLint + knip, ruff + vulture>

## If the reference map is available
- <which of the hidden references above the map's rule pack for this language already finds, and which make a symbol "ask">

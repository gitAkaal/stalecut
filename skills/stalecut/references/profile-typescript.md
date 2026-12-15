# Profile: TypeScript / JavaScript (Node, React, Next.js)

Adds to `core.md`.

## Limits
- React components: up to 60 lines. Past 5 props, pass a props object type; no prop drilling deeper than 3 levels.
- No `any`, no `@ts-ignore` without a comment naming the issue, no non-null `!` on values from outside. `strict: true` in `tsconfig.json`.
- One data-fetching path per resource (one hook, query or client function). No second fetch helper beside the first.

## Unused code also means
Unused exports, files, `package.json` dependencies and scripts, CSS classes and modules, env variables, feature-flag keys, i18n keys in every locale, and barrel (`index.ts`) re-exports nobody imports.

## Security (OWASP ASVS / Top 10)
- No `dangerouslySetInnerHTML`, `innerHTML`, `eval` or `new Function` on outside data, and no HTML built with template literals (`` `<h1>${name}</h1>` ``) unless every value is escaped.
- Validate request bodies, query strings and env at the boundary with a schema (for example zod).
- Parameterised SQL or an ORM; no string-built queries or shell commands (`child_process` with user input).
- Secrets only server-side; nothing secret in `NEXT_PUBLIC_*` or the client bundle.
- Cookies `HttpOnly`, `Secure`, `SameSite`; CSRF protection on state-changing routes; check auth on the server for every route, not in the UI.
- Lockfile committed; `npm audit` (or the package manager's equivalent) clean for high/critical.

## Hidden references (clean-up)
Framework file-based routing (`app/`, `pages/`, `routes/`), dynamic `import()` with string paths, `package.json` `main`/`exports`/`bin`, config files (`next.config`, `vite.config`, `jest.config`), decorators and DI containers, Storybook stories, test mocks that name modules, string-keyed lookups (`obj[name]`), public npm API used by other packages.

## Tools (reviewer uses their output when the project has them)
- knip for unused files, exports and dependencies (its findings feed the **certain** level).
- ESLint with `complexity` 10, `max-depth` 3, `max-lines-per-function` 40, `max-params` 5, `max-lines` 400, and `eslint-plugin-sonarjs` `cognitive-complexity` 15. Look up current versions; ESLint uses flat config.
- `tsc --noEmit` with `noUnusedLocals` and `noUnusedParameters`.

## If the reference map is available
The map's TypeScript rules cover file-based routes, `import()` and `require` with a string, `package.json` `main`/`exports`/`bin`/scripts, framework and tooling configs, decorators and decorated models, string routes and i18n JSON keys. A name it cannot bind (`obj[name]`, a namespace used as a value, barrel re-exports) makes the symbol **ask**. Pass knip's JSON with `--reports` to corroborate **certain**.

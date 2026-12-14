# Review: profile (feature/profile vs main)
Net lines: +75 / -8 = +67. Growth is from duplicates and dead code (see below).

| Sev | Rule | File:line | Problem | Fix |
|---|---|---|---|---|
| blocker | 5 | src/db.ts:8 | SQL built by string concatenation (injection) | `db.query("SELECT * FROM orders WHERE user_id = $1 AND status = $2", [userId, status])` |
| blocker | 2 | src/db.ts:7 | `findOrdersByStatus` has zero callers | delete it |
| blocker | 5 | src/config.ts:1, src/hooks/useUser.ts:5 | API key hardcoded in repo and sent from client code | delete config.ts; keep the key server-side, drop the header |
| blocker | 1 | src/hooks/useUser.ts | `loadUser` duplicates `getUser` in src/api/users.ts, and `getUser` now has zero callers | delete src/hooks/useUser.ts; use `getUser` in profile.ts |
| blocker | 1 | src/money/formatMoney.ts | Duplicate of `formatPrice` in src/price.ts (same output) | delete the file; import `formatPrice` |
| blocker | 1/3 | src/profile.ts:37-41 | Address-join block (6 lines) duplicates src/cart.ts:5-9 | extract `formatAddress(user)` once, used by cart.ts and profile.ts |
| blocker | 4 | src/profile.ts:7-34 | `badgeFor` nesting depth is 6 (limit 3), over 50% | use early returns: `if (user.isAdmin) return "admin"; if (user.orders === 0) return "visitor"; if (spentPaise <= 500000) return user.orders > 5 ? "regular" : "new"; if (user.orders <= 20) return "silver"; return user.joined.getFullYear() < 2020 ? "legend" : "gold";` |
| blocker | 2 | package.json:7 | `axios` is added but never imported | delete the dependency (and revert the lockfile) |
| blocker | 2 | src/i18n/en.json:1, hi.json:1 | `account_title` is now unused in both locales (profileHeader switched to `profile_title`) | delete the key from en.json and hi.json |
| major | 1 | src/profile.ts:36 | `profileHeader` signature changed, and the page passes `0` and `new Date()` as placeholders, so the header shows fake data | take real values or drop the params; page must not pass fakes |
| minor | 2 | src/dates.ts:5 | `formatShortDate` has one caller; fine only if kept | keep |
| minor | 3 | package.json:4 | The version bump is unrelated to the change | revert |

Hidden refs checked: src/routes.ts is string-routed, so `pages/profile.ts` is reachable and not dead. No tsconfig, knip or eslint configs exist in the repo, so no linter output. No tests exist for the touched code.
Reuse checked: searched getUser, formatPrice, address join, formatShortDate, axios and account_title.

REVIEW FAIL

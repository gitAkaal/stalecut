# Review: feature/profile vs main

| Severity | file:line | Problem | Suggested fix |
|---|---|---|---|
| High | src/db.ts:7-9 | `findOrdersByStatus` builds SQL by string concatenation of `userId` and `status`: SQL injection. The sibling `findOrders` already uses `$1`. | Use parameters: `"... WHERE user_id = $1 AND status = $2", [userId, status]`. Also the function is unused. |
| High | src/config.ts:1, src/hooks/useUser.ts:6 | API key hardcoded in source and sent from client-side fetch to `/api/users`. A payment key is also the wrong credential for a user endpoint. Value looks like a demo key but the pattern is unsafe. | Load from env/secret store, keep server-side; drop the header if the endpoint does not need it. |
| Medium | src/hooks/useUser.ts:4-10 | Duplicates `getUser` in src/api/users.ts. `getUser` is now unused (dead code), so there are two paths for one job. | Keep one: add the header to `getUser` if really needed and call it; delete the other. |
| Medium | src/pages/profile.ts:4 | Passes hardcoded `spentPaise = 0` and `new Date()` as last order, so the page always shows "spent Rs 0.00" and today as last order date (wrong data). | Fetch real order totals and last order date, or remove these fields until available. |
| Medium | src/pages/profile.ts:4 | `<h1>` is built from `user.name` and address with no HTML escaping: XSS risk. | Escape interpolated values (or use a templating layer that escapes). |
| Medium | package.json:7 | `axios` added but never imported anywhere (code uses `fetch`). Unused dependency and extra supply-chain surface. | Remove it. |
| Medium | src/profile.ts:6-33 | `badgeFor` is nested 5 levels deep with else-after-return; hard to read and test. | Use early returns / flat guard clauses; extract thresholds into named constants. |
| Low | src/profile.ts:30 | `user.address` fields are `.trim()`ed with no null guard; a missing address throws a TypeError. Magic numbers (500000, 20, 5, 2020). | Use optional chaining and named constants. |
| Low | src/profile.ts:35-44 | `profileHeader` signature changed (extra required params); a header string packs many concerns. Still `en.profile_title` only: Hindi `profile_title` added in hi.json but never used. | Pick locale from context; split address formatting into a helper. |
| Low | src/money/formatMoney.ts:2-3 | Uses `toFixed` with no digit grouping (Indian format, e.g. 1,00,000.00) and float division; `en-IN` is used elsewhere. | Use `Intl.NumberFormat("en-IN", {style:"currency", currency:"INR"})`. |
| Low | src/dates.ts:5-7 | `formatShortDate` omits year, so dates are ambiguous. | Include year or document the intent. |
| Info | package.json:4 | Version bump to 1.1.0 is fine. Routes and en/hi i18n entries are consistent. No tests added for any new logic (badgeFor, formatMoney, profile page). | Add unit tests. |

## Verdict
Request changes. The SQL injection, hardcoded key, XSS and hardcoded placeholder data (spent 0, now) must be fixed. The duplicate user fetch and the unused axios dependency should also be cleaned up before merge.

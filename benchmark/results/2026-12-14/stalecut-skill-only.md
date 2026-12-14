# Lean Review: feature/profile vs main

Reviewed by following SKILL.md and references/ directly (no reviewer subagent). Profile: TypeScript. No CLAUDE.md/AGENTS.md. No linters configured (no knip/ESLint/tsconfig in repo), so findings come from search.
Net lines: +75 / -8 (net +67), 11 files. The change replaces code and grows it; the growth is mostly the parallel copies below.

**REVIEW FAIL** - 10 blockers, 1 major, 2 minor

| Sev | Rule | File:line | Problem | Fix |
|---|---|---|---|---|
| blocker | 1 | src/hooks/useUser.ts:4 | `loadUser` is a second fetch path for the same resource as `getUser` (src/api/users.ts:10). Only difference is the extra header. `getUser` now has zero callers. | Delete `src/hooks/useUser.ts`; keep `getUser` (src/api/users.ts:10) and call it from profile.ts (drop the key header). If `loadUser` were kept instead, `getUser` would have zero callers and must go. |
| blocker | 1 | src/money/formatMoney.ts:1 | Duplicate of `formatPrice` in src/price.ts:1 (same behaviour: paise to "₹x.xx"). | Delete `src/money/formatMoney.ts`; import `formatPrice` from "./price" in profile.ts. |
| blocker | 1,3 | src/profile.ts:39-44 | Address-joining block (6+ lines) copied from src/cart.ts:5-10 (`cartSummary`). | Extract `formatAddress(user)` once (e.g. in src/api/users.ts or cart.ts), use it from both. |
| blocker | 2 | src/i18n/en.json, src/i18n/hi.json | `account_title` no longer used anywhere after profile.ts switched to `profile_title`; it stays in both locales. | Delete `account_title` from en.json and hi.json. |
| blocker | 2 | package.json:7 | `axios` dependency added, never imported (code uses `fetch`). | Delete the `axios` line. |
| blocker | 2 | src/db.ts:7 | `findOrdersByStatus` has zero callers (and `findOrders` is a parallel near-duplicate). | Delete it, or add the caller in this change. |
| blocker | 5 | src/db.ts:8 | SQL built by string concatenation with `userId` and `status`: SQL injection. | `db.query("SELECT * FROM orders WHERE user_id = $1 AND status = $2", [userId, status])` |
| blocker | 5 | src/config.ts:1, src/hooks/useUser.ts:6 | API key hardcoded in source and sent from client-side code in a header. | Delete config.ts and the header; read secrets server-side from env only. |
| blocker | 5 | src/pages/profile.ts:4 | HTML built with a template literal; `user.name` (outside data) is not escaped, so XSS. | Escape the header text before interpolating, or return text and let the renderer escape. |
| blocker | 4 | src/profile.ts:7-37 | `badgeFor`: nesting depth 5 (limit 3, over 50%), cyclomatic ~9, cognitive complexity well over 15. | Early returns: `if (user.isAdmin) return "admin"; if (user.orders === 0) return "visitor"; if (spentPaise <= 500000) return user.orders > 5 ? "regular" : "new"; if (user.orders <= 20) return "silver"; return user.joined.getFullYear() < 2020 ? "legend" : "gold";` |
| major | 4 | src/profile.ts:39 | `profileHeader` has 3 params (ok) but builds one long mixed string; the page passes dummy `0` and `new Date()` for spend and last order, so the page shows false data. | Pass real values from the orders data, or drop those fields until they exist. |
| minor | 1 | src/hooks/useUser.ts | Named like a React hook folder but is a plain fetch function. Moot once deleted. | Delete (see above). |
| minor | 1 | src/db.ts:3 | `findOrders` has no callers either (pre-existing). | Leave for a sweep. |

Notes: `/profile` route in routes.ts is a string-keyed dynamic import, so `src/pages/profile.ts` is reachable (not dead). `formatShortDate` is used. i18n `orders_title` unused is pre-existing, untouched.

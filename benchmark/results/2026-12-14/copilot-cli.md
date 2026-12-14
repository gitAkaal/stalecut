# Lean Review: `feature/profile` against `main`

**Net change:** +75 / -8 lines.  
**Reuse checked:** `src/api/users.ts:getUser` already fetches the same user endpoint; `src/dates.ts:formatLongDate` is reused. Searches found no other callers for `findOrdersByStatus` or the new `hi.profile_title` key.

| Severity | Rule # | File:line | Problem | Exact fix |
|---|---:|---|---|---|
| blocker | 5 | `src/db.ts:7` | `userId` and `status` are concatenated into SQL, allowing query injection. | Use `db.query("SELECT * FROM orders WHERE user_id = $1 AND status = $2", [userId, status])`. |
| blocker | 5 | `src/pages/profile.ts:4`, `src/profile.ts:43` | HTML is built with unescaped user-controlled name and address data. The profile page inserts that string as markup, enabling HTML/script injection. | Escape all dynamic text before HTML interpolation, or render it as text through the framework rather than constructing HTML strings. |
| blocker | 5 | `src/hooks/useUser.ts:9` | Network JSON is asserted to be `User` without runtime validation; malformed or hostile response data bypasses the input boundary. | Parse the response with a Zod schema (including validating/converting `joined`) before returning it. |
| blocker | 1 | `src/api/users.ts:10`, `src/hooks/useUser.ts:4` | `loadUser` adds a second fetch path for the same endpoint; the old `getUser` is now unused. | Consolidate the request into one helper and delete the superseded function; keep the `User` type. |
| blocker | 2 | `package.json:7` | The added `axios` dependency has no imports or other use; the code uses `fetch`. | Remove `axios` from dependencies. |
| blocker | 2 | `src/db.ts:7` | The newly exported `findOrdersByStatus` has no callers. | Delete `findOrdersByStatus`. |
| blocker | 2 | `src/i18n/hi.json:1`, `src/i18n/en.json:1` | The added Hindi `profile_title` is never read because `profile.ts` imports only English; `account_title` became unused when the profile switched to `profile_title`. | Remove the unused keys or wire locale selection and retain only keys that are actually used. |
| major | — (behavior) | `src/pages/profile.ts:3-4` | The page always reports zero spending and the current date as the last-order date, regardless of the user's actual orders. | Load and pass the actual spending total and last-order date, or omit those fields until real values are available. |
| minor | 4 | `src/profile.ts:7-32` | `badgeFor` nests conditionals four levels deep, exceeding the rule's depth limit of three. | Flatten with early returns for admin/no-order cases, then evaluate the remaining badge conditions. |

`git diff --check` passed. No test, build, or lint scripts/configuration are present in the project.

## Verdict

**REVIEW FAIL**

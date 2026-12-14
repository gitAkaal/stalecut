# Review: feature/dark-mode (example)

Base: `main`. Net lines: +142 / -18.

| Severity | Rule | File:line | Problem | Fix |
|---|---|---|---|---|
| blocker | 1 | `ui/ThemeV2.kt:1` | New `ThemeV2` added; old `Theme.kt` still exists and has 0 callers | Delete `Theme.kt`, rename `ThemeV2` to `Theme` |
| blocker | 2 | `res/values-hi/strings.xml:41` | `old_theme_title` unused in every locale | Delete it in all `values-*` |
| major | 4 | `settings/SettingsScreen.kt:88` | `applyTheme()` has cognitive complexity 22 (limit 15) | Replace the nested ifs with `when (mode)` and an early return |
| major | 5 | `settings/ThemePrefs.kt:12` | Logs the user's e-mail with the chosen theme | Remove the e-mail from the log |
| minor | 3 | `util/ColorHelper.kt:5` | Single-use wrapper around `Color.copy()` | Inline it and delete the file |

REVIEW FAIL

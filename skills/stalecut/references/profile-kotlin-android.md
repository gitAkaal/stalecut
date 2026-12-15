# Profile: Kotlin, Android, Kotlin Multiplatform

Adds to `core.md`.

## Limits
- `@Composable` functions: up to 60 lines. No parameter limit, but past 8 parameters pass a state class.
- No `!!`. Use `when` over `if/else` chains, and data classes and default arguments over overloads.
- KMP: logic in `commonMain` with no platform imports. Only `expect`/`actual` pieces live in `androidMain`/`iosMain`. Never fork shared logic into Swift.

## Unused code also means
Unused `strings.xml` entries (in every `values-*` locale), drawables, Gradle dependencies, Koin/Hilt bindings and nav routes.

## Security (OWASP MASVS v2.1 groups)
- STORAGE: app-private storage only; DataStore with Keystore-backed AEAD (for example Tink) for anything sensitive (`androidx.security:security-crypto` / EncryptedSharedPreferences is deprecated); no `MODE_WORLD_*`; backup rules exclude secrets.
- CRYPTO: Android Keystore / iOS Keychain; no keys in `BuildConfig` or Gradle files.
- AUTH: no client-only auth decisions; tokens only in encrypted storage.
- NETWORK: `usesCleartextTraffic=false`, no cleartext traffic, no `TrustManager` or `HostnameVerifier` overrides.
- PLATFORM: `exported=false` unless needed; `PendingIntent.FLAG_IMMUTABLE`; validate intents and deep links; WebView JavaScript off unless needed; never `addJavascriptInterface` on outside content; WebView file access off; FileProvider paths as narrow as possible; no intent redirection (never launch an Intent taken from another Intent's extras unchecked).
- CODE: R8 on for release; not debuggable.
- PRIVACY: no personal data in Logcat; ads use test IDs until release.

## Tools (reviewer uses their output when the project has them)
- detekt with the core limits. Look up the current version: rule names changed in 2.x. Set `CognitiveComplexMethod` to 15, `CyclomaticComplexMethod` to 10, `LongMethod` to 40, `NestedBlockDepth` to 3, `LongParameterList` to 5 (ignore `Composable`), `LargeClass`/file length to 400, `ComplexCondition` to 3, and turn on the unused-code rules.
- Android Lint with `UnusedResources` turned on.
- Kotlin `allWarningsAsErrors = true`.

## Hidden references (clean-up)
`AndroidManifest.xml` (activities, services, receivers, providers), XML layouts and `res/xml`, `proguard-rules.pro` keep rules, `@Serializable`/`@SerialName` and JSON field names, Room entities and DAOs, Koin/Hilt modules, navigation routes built from strings, `@Preview` functions, `expect`/`actual` pairs (deleting one side breaks the other platform), Gradle `buildConfigField`, iOS Swift code calling shared Kotlin, DataStore/SharedPreferences keys (stored data: always **ask**).

## If the reference map is available
The map's Kotlin/Android rules cover the manifest's components, layouts and `res/xml`, data-binding and `onClick`, R8/ProGuard keep rules, `@Serializable` names, Room, Koin/Hilt, string navigation routes, `@Preview`, `expect`/`actual`, `BuildConfig` fields and stored-data keys (**ask**). Kotlin extension functions and operators bind by name only, and a file the grammar cannot parse cleanly is never **certain**.

# Profile: Go

Adds to `core.md`.

## Limits
- Errors are wrapped with context (`fmt.Errorf("...: %w", err)`) and never dropped with `_` unless a comment says why.
- Accept interfaces, return structs; no interface with one implementation and no test fake.
- No `panic` in library code; no `init()` with side effects beyond registration.

## Unused code also means
Unused packages, exported identifiers nobody imports, `go.mod` requirements (`go mod tidy` clean), build-tagged files for platforms you no longer ship, and generated code whose generator is gone.

## Security (OWASP ASVS / Top 10)
- `database/sql` with placeholders; no `fmt.Sprintf` queries.
- `os/exec` with separate arguments; no `sh -c` with outside input.
- `html/template` for HTML, never `text/template`.
- `crypto/rand` for tokens, never `math/rand`.
- `http.Server` with `ReadHeaderTimeout`, read, write and idle timeouts; `tls.Config` without `InsecureSkipVerify`.
- Limit request body size (`http.MaxBytesReader`); check file paths against traversal (`filepath.Clean` and a root check).
- `govulncheck` clean.

## Hidden references (clean-up)
Reflection (`reflect`, `encoding/json` struct tags), interfaces satisfied implicitly (a method can look unused but implement an interface), `//go:generate`, `//go:linkname`, `//export` for cgo, build tags, `init()` registration (`database/sql` drivers, `image` formats), template method calls (`{{.Method}}`), plugin loading, exported API used by other modules.

## Tools (reviewer uses their output when the project has them)
- `deadcode` (golang.org/x/tools/cmd/deadcode) for unreachable functions, and golangci-lint `unused`. Their findings feed the **certain** level.
- golangci-lint v2 with `gocognit` 15, `gocyclo` 10, `funlen` 40 lines, `nestif`, `dupl`, `gosec`. Look up the current version.
- `go vet` and `staticcheck`.

## If the reference map is available
The map's Go rules cover `main`, `init` and `Test*`, `//go:generate` and `//go:linkname`, implicit interface methods (a method set that covers an interface in the project or a known standard one is a root), template `{{.Method}}` and reflection by name. Pass `deadcode -json` with `--reports`.

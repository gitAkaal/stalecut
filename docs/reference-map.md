# Reference map

A local, deterministic map of a project's symbols, code references, hidden references and modules. The reviewer and the sweep query it instead of grepping whole files. It is optional: without Node 22.22, 24.13, 25.3 or newer, Stalecut keeps its grep procedure and says so in the report.

The JSON Schema is [`reference-map.schema.json`](reference-map.schema.json). The file is `.stalecut/map.json`, written by `stalecut-map build`. Both carry `schema: 2`; a change that breaks readers bumps it.

## Verdict rules

The map never deletes anything. It gives each symbol one verdict, and `core.md` rule 6 says what each verdict allows.

| Verdict | Needs |
|---|---|
| **certain** | private, 0 code refs (resolved or same-name, inside one language family), 0 hidden refs, not a root, and the file parsed without errors |
| **likely** | 0 code refs, but the symbol is public or exported (always capped here), or a string or config value equals the name or path |
| **ask** | anything unresolved: a same-name ref that could not be bound, an `inferred` or `ambiguous` edge, reflection with a computed name, a root, a skipped or unparsed file in scope, a stored-data key, security code |
| **used** | at least one resolved code ref from live code, or proof that a framework or template uses it (see Proof of use) |

- A **root** is a symbol something outside the code calls: entry point, framework-called, override or interface implementation, `expect`/`actual`, stored-data key. Roots are never certain. Public and exported symbols (`visibility: public`) are capped at likely, because callers outside the project cannot be seen.
- A deterministic tool hit (knip, deadcode, vulture, PMD, Error Prone, SpotBugs) corroborates a certain. It never upgrades likely or ask.
- **Dead code does not keep code alive.** A ref counts only when it comes from live code: file-level code, or a symbol that stays (any symbol that is not certain on its own: a root, a hidden ref, security code, a file with errors) or is reached from one. A symbol referenced only from dead code, or only from a dead cycle, is certain, with the reason "referenced only from dead code". Such a batch has to be deleted together; the sweep puts it in one commit. An `import` counts only when nothing else in its file mentions the name.
- Security code is a name or path containing auth, crypt, password, secret, token, credential, permission, session, login, csrf, sanitiz, jwt, signature, keystore, certificate, cipher or hmac. It is ask.
- A skipped file (size, minified, timeout) forces ask for every symbol of the same language family (TS/JS, Python, Go, Kotlin/Java) in the same module. A file with syntax errors makes its own symbols ask.
- Hidden refs: a string, config or i18n match is likely; a computed (pattern) match and every other kind (manifest, route, di, keep, services, template, serialization, reflection) is ask, unless it is a proof of use (below).
- Syntax is not types. A ref that matches a symbol by name only counts as a code ref, but only within one language family (a Go name never binds to a Java symbol), so an unbound same-name ref keeps a symbol out of certain. Wrong deletions are the failure to avoid; missed deletions are cheap.

## `map.json`

```
{ schema, tool, root, builtAt, sources, files, configs, symbols, refs, hidden, modules, findings, verdicts }
```

All paths are relative to `root`, with `/` separators.

| Record | Fields |
|---|---|
| `sources` | `parser`: `["<lang>@<grammar version>"]`; `graphify`: `{version, schema_version}` or `null`; `reports`: `[{tool, file}]` |
| `files` | `id` (the path), `path`, `lang`, `sha256`, `module` (a module id, or `null` when no module owns the file), `status` |
| `configs` | `path`, `sha256`: the config files (manifests, XML, properties, keep rules) the hidden-reference rules and module detection may have read. Every command that reads the map checks them like `files` |
| `symbols` | `id`, `name`, `kind`, `file`, `span` `[firstLine, lastLine]` (1-based), `visibility`, `roots`, `overrides`, `fingerprint` |
| `refs` | `from` (the symbol id that contains the ref, or `null` at file level), `to`, `name`, `kind`, `file`, `line`, `resolution`, `source` |
| `hidden` | `to`, `name`, `via`, `file`, `line`, `match`, `note` (only for `via: framework`) |
| `modules` | `id`, `path`, `build`, `deps`, `source` |
| `findings` | `tool`, `rule`, `kind` (`complexity`, `duplicate`, `security`, `unused-local`), `symbol` (the innermost symbol at the line, or `null`), `file`, `line`, `detail` |
| `verdicts` | `symbol`, `level`, `reasons`, `tools`, `covered` |

- `status`: `parsed`, `errors` (the grammar found syntax errors; its symbols and refs are kept but its symbols are never certain), or `skipped:<why>` (`size`, `minified`, `timeout`).
- `symbol.id` is `<lang>:<file>#<qualified name>`, for example `ts:src/price.ts#formatPrice` or `py:app/models.py#Note.__repr__`. Language codes: `ts` (ts, tsx, mts, cts), `js` (js, jsx, mjs, cjs), `py`, `go`, `kt`, `java`. A second symbol with the same qualified name in a file gets `~2`, `~3`, and so on.
- `symbol.kind`: `function`, `method`, `class`, `interface`, `type`, `enum`, `variable`, `field`.
- `symbol.visibility`: `public` (exported, capitalised in Go, no leading underscore in Python, or a member without a `private` modifier) or `private`.
- `symbol.roots`: reasons the symbol is called from outside the code. They come from language rules (Go `main`, `init` and tests; Python dunder methods; `main` methods; Kotlin and Java `main`) and from the rule packs below.
- `symbol.fingerprint`: first 16 hex digits of the SHA-256 of the body with whitespace collapsed. It survives moves and reformatting.
- `ref.kind`: `call`, `import`, `type`, `inherit`, `annotation`, or `use` (any other mention of the name, such as passing a function as a value).
- `ref.resolution`: `resolved` (bound to one symbol by an import, a declaration in the same file, a member of the same class in Java and Kotlin, or the same Go package, so `to` is set), `name` (matched by name only, `to` is `null`), `inferred` and `ambiguous` (Graphify edges). A symbol's code refs are the refs with `to` equal to its id plus the `name` refs whose `name` equals its name.
- `ref.source`: `parser` or `graphify`.
- `hidden.via`: `manifest`, `route`, `di`, `keep`, `i18n`, `config`, `reflection`, `services`, `template`, `serialization`, `string`, `framework`.
- Comments are never refs.
- Kotlin and Java: top-level names are shared by every file of a package; an import binds to the one class or function of that name in that package. Members are bound by name only. Lombok (`@Data`, `@Getter`, `@Setter`, `@Value`, `@With`) writes accessors at compile time, so a call to `getX()`, `isX()`, `setX()` or `withX()` counts as a mention of the field `x`. The Kotlin grammar (tree-sitter-kotlin 1.1.0) recovers poorly from some one-line constructs; a file with such errors keeps the symbols it could read, is marked `errors`, and never gets "certain".
- Above 100000 symbols and refs (or with `--shard`), the same records go to `.stalecut/map/` as JSON lines, and `refs` reads only the two small buckets it needs.

## Command line

`node <skill>/map/stalecut-map.mjs <command> [--root .] [--text]`

The launcher (`stalecut-map.mjs`) checks the SHA-256 of the program (`stalecut-map.core.mjs`) and the WASM files against `SHA256SUMS`, then starts the program under Node's permission model: read access to the root and the skill folder only, write access to `<root>/.stalecut` only, no child processes, worker threads only for parsing (the same program), no network. The launcher refuses a `.stalecut` that is a link or not a directory, refuses a root that is a filesystem root or the home folder, and gives the permission model real paths only; the program checks every file it reads against the real root and reads only regular files (a link, pipe or device is refused). Output is JSON on stdout; `--text` prints it for people. Exit codes: 0 ok, 1 findings in `check`, 2 usage or fatal error.

| Command | Does |
|---|---|
| `build [--graphify FILE] [--reports DIR] [--shard] [--fresh]` | `--graphify` and `--reports` are read only when named; `--fresh` deletes the parse cache first (use it on a branch that is not yours). Parses every supported file, applies the hidden-reference rule packs, (TypeScript, TSX, JavaScript, Python, Go, Kotlin, Java) and writes `.stalecut/map.json`; `--shard`, or more than 100000 symbols and refs, writes `.stalecut/map/` instead |
| `update --files a,b` or `update --stdin` | the same result as `build` after a change, byte for byte: the listed files (comma-separated, or one per line on stdin), files that are new or gone, config files whose content differs, and the files that read something those changes touched (a name, a default export, a package, a file a rule looks for) are done again; every other file keeps its result from `.stalecut/state/`. Needs an earlier `build`. A changed source file that is not listed is missed until the next `build`. Without a usable state (none, not written by this checkout and this program, `--graphify` or `--reports` given) it does the work of a `build` for every file |
| `refs <symbol-id\|file:line>` | one card for a symbol (the innermost one at `file:line`) |
| `unused [--files a,b] [--module id] [--dir folder]` | every symbol that is not used, with verdict and reasons, sorted certain, likely, ask |
| `modules [--mermaid]` | the module graph with its cycles and leaf modules; `--mermaid` prints a `flowchart LR` (an arrow means "depends on", cycle edges red, leaf modules green) |
| `baseline write` / `baseline check --baseline FILE` | the ratchet for legacy code (see Baseline); `check` reads only the file you name and exits 1 when it fails |
| `cards [--budget N] [--dir folder] [--resume] [--keep ID] [--delete ID] [--skip ID]` | the sweep queue under a token budget (default 40000, about 4 characters a token): every item gets a card; order: certain items a tool corroborates, certain and not covered by tests, certain and covered, likely, ask, then rule-1 twin pairs (same normalised body, or the same top-level name in different files). `--dir` keeps to one folder. The three decision options record what the sweep decided about a symbol; `--resume` reads `.stalecut/sweep-state.json` and leaves decided items out (see Sweep state). Without `--resume` the state starts empty |

`build` writes one verdict per symbol into `verdicts`.

## Cache, workers and shards

- `.stalecut/cache/` holds one gzipped entry per file content (what the parser found in it), found by SHA-256, path, inode and the build of the program (its own file and the grammar versions), so a new program or grammar never reads an old entry. `index.json` keeps each file's changed time, size, inode and SHA-256: a file whose values match, and which was changed more than 2 seconds before the index, is not read or hashed again. Nothing in `.stalecut/` is believed: a repository or archive can ship it, and it cannot know your inodes or preset a changed time. An entry or index with a wrong shape is ignored, decompressing stops at 64 MB, and `loadMap` (every command except `build` and `update`) checks the map's shape, recomputes every verdict from its records, and refuses a map whose source or config files no longer have the recorded hash. Entries of files that no longer exist are deleted at the end of a build. The folder is safe to delete.
- Parsing runs on worker threads (cores - 1, fewer for few files). `update` sends a worker only the files it has to read. Resolution and hidden references are done per file, and each file records the keys it read from the rest of the project (a name, a file's top level, a package, a rule's pattern); a changed file touches keys, and every file that read one of them is done again. Modules and verdicts are computed again from the whole state on every run (a compact graph of arrays, 0.3 s on 10000 files), so they are exact by construction.
- `.stalecut/state/` is what `update` starts from: the rows of the last run (symbols, ref columns, hidden references, keys). It is sealed with the map, read only after the seal matches, and valid only for the program that wrote it (the bundle's hash and the state's schema are in its key). `build --fresh` removes it.
- Sharding: `.stalecut/map/meta.json`, `files.jsonl`, `configs.jsonl`, `modules.jsonl`, `findings.jsonl`, and `symbols`, `verdicts`, `refs`, `hidden` in 64 buckets each (`symbols-07.jsonl`; one record per line). A symbol and its verdict sit in the bucket of its file, a ref in the bucket of the name it points at, a hidden reference in the bucket of its name; a full read puts the buckets back together in bucket order. Every command reads either layout; a build removes the other one. `build` also writes `.stalecut/seal.json` (inode and changed time of each map file); a map without a matching seal is refused. A sharded `update` over an intact sharded map writes only the files that differ: the lists are written again only when their text changed, and a `refs` bucket only when a file that was done again, with other refs, or a deleted file has refs in it (the old lines of the other files are copied as they are). Each file is written next to its place and renamed over it, and the seal comes last, so a crash leaves a seal that does not match and the next run writes everything. A different layout (`--shard` added or dropped), a seal that does not match or an old bucket that does not fit the state also write everything.
- Measured on a generated Java project (`node map/perf.mjs --files 10000`: 1.27 million lines, 110000 symbols, 630000 refs; 12 cores, Windows, a busy machine, so runs differ by 20-30 %): cold build 20-24 s, warm build 7-10 s. `update` of 20 files: 1.8-2.7 s when a comment is appended (5.4-6.1 s before it was incremental), 2.0-3.0 s when a line is added at the top of each (every line number in them moves, so every `refs` bucket they touch is written again; one run on a very busy machine took 4.8 s), 6-8 s when one method that every class has a namesake of is renamed (most files read its name, so most are done again: about the cost of a warm build). `refs` of a used symbol 0.22-0.32 s, of which 0.12-0.17 s is the launcher and two Node starts every command pays (`floor` in the output). The goal was 200 ms, and it is missed by about 0.1 s over that floor. The card of a symbol that is not used checks every file of the map (a stat of each) and takes 1.0-1.6 s on 10000 files; a cheaper check is not done yet. Peak memory of an update is 0.82 GB, of a cold build 1.1-1.6 GB. `refs` on a sharded map reads two buckets, not the whole map. `map/test/perf.test.mjs` checks the shape (growth with size, cache and update gains), not fixed times.

## Sweep state

`cards` is the sweep's loop: take a batch of cards, judge each one, then ask for the next batch with the answers: `cards --resume --delete ID --keep ID --skip ID` (each option can repeat). `.stalecut/sweep-state.json` is `{schema, decisions: {symbol: {decision, sha256}}}`: `sha256` is the symbol's file when it was decided. A resumed queue leaves out decided symbols, except those whose file changed since (they get a card again). Decisions of symbols that are gone from the map are dropped, so deleted items disappear after `update`. There is no separate cursor: the first item that is not decided is the next one. An id not in the map is an error (exit 2), and so is a state file that does not parse.

## Baseline

For a legacy project whose old findings cannot all be fixed now. `baseline write` stores a fingerprint of every current finding in `.stalecut/baseline.json`; `baseline check --baseline FILE` (run after `build` or `update`) fails, exit 1, when:
- a finding is **new**: its fingerprint is not in the baseline and no baseline finding of the same rule and symbol name was touched;
- a baseline finding the change touched got **worse**: same rule and symbol name, different body, more lines;
- a module has **more findings of a rule** than the baseline. Counts may only go down. `--text` prints the findings per module, baseline against now: the trend.

Findings are the unused symbols (certain and likely), the twin pairs, and the findings of tool reports (`tool:rule`). A fingerprint is the rule, the symbol's language and qualified name without its file, and the hash of its normalised body, so it survives moving a file and reformatting, and changes when the code does. The file has no dates or line numbers. A sweep batch ends with `baseline write`, which removes the items it deleted. A baseline only hides findings, and a repository can ship its own, so `check` never reads one by default. A reviewer takes it from the base branch: `git show <base>:.stalecut/baseline.json > .stalecut/base-baseline.json`, then `baseline check --baseline .stalecut/base-baseline.json`. The map itself never starts git. `.stalecut/.gitignore` keeps `baseline.json` committable.

## Proof of use

A hidden ref is a hint that keeps a symbol from certain. A few are proof, and the symbol is then **used**, with the reason on its verdict. Both are exact and name one symbol (`to` is set):

- `via: framework`: an annotation rule that has `via: "framework"` and a `note` (Java pack). The verdict reason is the note and the annotation, for example `called by Spring or Jakarta (@GetMapping) OwnerController.java:72`. The proof holds only where the rule says so, otherwise the rule's `roots` apply as before (ask):
  - `in`: the symbol's class must carry an annotation of those rules (a `@GetMapping` or `@Bean` in a class with no Spring stereotype is not proof).
  - `except`: an annotation on the same symbol that cancels it (`@Disabled` on a `@Test`).
  - `up`: the enclosing classes are proved too (a test class holding a `@Test`).
  - `external`: every supertype of the class is outside the project, so `@Override` overrides a method the library calls (`Runnable.run`, `Object.toString`). A project supertype leaves it ask, because that method may be dead.
  - `properties`: for the fields of an `@Entity`, `@MappedSuperclass`, `@Embeddable` or `@XmlRootElement` class that are not `static`, `transient` or `@Transient`, and their `getX`, `isX` and `setX`. The class itself keeps its root: an entity nothing refers to may be dead.
  Member annotations of JPA and JAXB (`@Id`, `@Column`, `@XmlElement`, lifecycle callbacks), Jackson (`@JsonProperty`, `@JsonCreator`) and Bean Validation (`@NotBlank`, `@Valid`) prove the member they sit on. Annotations on a class (`@JsonTypeInfo`, `@Table`, `@Query` on a repository method) and injection or advice annotations (`@Autowired`, `@Transactional`, `@Cacheable`) are only roots: they say a framework may touch it, not that anything reads it.
- `via: template`: a template expression (`${owner.city}`, `th:field="*{city}"`) names a property that exactly one symbol of the project bears. A name several symbols bear stays ask, because the map does not know which class the template reads.

Used means keep. It is never an instruction to delete, and a symbol that is used only by proof has no effect on what else is certain beyond keeping its own callees alive.

## Members of the same class

In Java and Kotlin a bare name, a bare call or `this.name` inside a class binds to the member of that class, or for a bare name of the nearest class around it that declares the name, when exactly one symbol fits (overloads stay by-name refs). A local, parameter or lambda parameter of the same method with that name takes the name instead, so nothing is bound. `other.name` and `Type.name` are still by-name refs: the map does not know the type of a receiver. A bound ref is a normal `resolved` ref.

## Hidden references

Code can be reached without a code ref: a manifest names a class, a config file names a bean, a template calls `getName()`, a string names a function. The map finds these with rule packs and records them in `hidden`; a symbol with a hidden ref is never certain, and a symbol with a root is never certain.

A `hidden` record is `{to, name, via, file, line, match}`: `to` is the symbol when exactly one fits, else `null`, which means every symbol of that `name`. `match` is `pattern` when the source was a wildcard or a computed string (`"on" + event`, `` import(`./plugins/${x}.js`) ``). A config file the parser refuses (an XML file with an external entity, for example) gives one record with `match` `unreadable` and an empty `name`: what it names is unknown, so every symbol of the languages that read that file (the record's `langs`, for example `java` and `kt`) becomes ask until the file is fixed; a record without `langs` makes every symbol ask. The reason names every refused file. Names no symbol bears produce no other record. `file` and `line` are where the reference was found.

Rules live in `map/hidden/<profile>.json` (`kotlin-android`, `typescript`, `python`, `go`, `java`; the Java pack also covers Kotlin on the JVM). A pack is `{profile, langs, rules}` and a rule is `{id, extractor, ...}`; a rule with an unknown extractor, `via` or `target` stops the program at start. Shipped packs only: a project cannot add rules, so repo content never changes what runs.

| Extractor | Reads | Produces |
|---|---|---|
| `xml-attr`, `xml-element`, `xml-text` | attribute values, dotted element names (Android custom views), element text; `elements` and `attrs` narrow it | hidden refs to `target` (`fqn`, `name`, `bean`, `property`, `path`) |
| `tree` | JSON, YAML and TOML key paths (`scripts`, `project.scripts`; a bare name matches at any depth); `keys` takes the key names | hidden refs |
| `properties`, `line-list` | `key=value` files (`spring.factories`, `setup.cfg`), one-name-per-line files (`META-INF/services/*`) | hidden refs |
| `keep-rules` | ProGuard and R8 `-keep` statements, with their member lists | hidden refs (`keep`) |
| `line-pattern`, `expression` | a regular expression with one group per line; or the `.name` parts inside `${...}`, `{{...}}` spans (JSP, Thymeleaf, Go templates, Jinja, data binding) | hidden refs; a `property` also matches `getX`, `isX` and, with `accessors`, `setX` |
| `annotation`, `annotation-words` | annotations, decorators and modifiers (`override`, `actual`) by name; the words inside query annotations | roots (`members` roots every member too; `unlessGenerated` only when no generated sources exist); hidden refs. With `via: "framework"` and a `note`, an annotation proves a use instead (below), and `roots` is what it falls back to when the proof does not hold |
| `symbol` | symbols by file glob, kind, visibility and name pattern | roots (tests, file-based routes, stored-data keys, bean accessors) |
| `string-literal`, `dynamic-import` | string literals by file, callee (`Class.forName`, `getattr`) or enclosing symbol (`__all__`); strings passed to `import()`, `require`, `importlib.import_module` | hidden refs; a dynamic import keeps every top-level name of each file it can load |
| `implicit-interface` | Go types whose methods cover an interface's method names (declared in the project, or a listed standard-library interface) | roots on those methods |

Every other string literal that equals a symbol name, a dotted name or a path to a source file is a hidden ref with `via: "string"`. A computed string with a known start or end (`"on" + name`) matches names by pattern.

Inputs are untrusted. XML is parsed with entities off (an external entity makes the parser refuse the file), YAML with the core schema, no custom tags and 10 aliases at most, and every walk is iterative with a node cap. Config and source files over 1 MB are skipped, lines over 2000 characters are not scanned, and no pattern in a pack has a nested quantifier. Generated sources (`build/generated*`, `target/generated-sources`) are scanned when present; the rest of `build` and `target` is skipped.

Not covered yet: Go struct fields are not symbols, so struct tags need no rule; Python and TypeScript module re-exports through `__init__.py`/barrels are not roots; MyBatis annotation SQL beyond the first 1000 characters of an annotation; config files outside the globs in the packs.

## Graphify

`build --graphify FILE` reads the file you name (inside the project root, not through a link). Nothing is read by default, not even `graphify-out/graph.json`, because a repository can ship a graph. The map never runs Graphify.

- Checked against Graphify's own source (`export.py`, `validate.py`, `extract.py`, read 2026-12-15): `graph.schema_version` is the integer 1 next to `graph.graphify_version`; node `label` is `name()` or `.method()`; `source_location` is `L12`; edge direction is restored in the file. `graph.schema_version` must be 1.x; any other value ignores the graph, with a note on stderr, and `sources.graphify` stays `null`. Otherwise `sources.graphify` is `{version, schema_version}`.
- A node maps to the symbol of `source_file` with the same name (the label without `()` and dots) nearest to `source_location`. Files outside the root, unknown files and nodes without a symbol on the target side are dropped.
- Edges with the relations calls, indirect_call, imports, imports_from, re_exports, requires, inherits, implements, mixes_in, embeds, references, references_constant, uses_static_prop, listened_by or bound_to become refs with `source: "graphify"`; contains, method and defines are structure and are ignored. EXTRACTED and INFERRED are `inferred`, AMBIGUOUS or anything else is `ambiguous`. A graph edge is never `resolved`, so a graph can only add caution (a symbol becomes "ask"), never make one "used" or hide it. A graph that is not valid JSON is ignored with a note.
- Graphify stores no file hashes, so freshness is the modification time of the file against the graph file.
- Edges from a file modified after the graph file was written are skipped, because their lines no longer fit; the map's own parse covers that file. The rule packs for hidden references always run.
- The file is capped at 64 MB and is only read as JSON data.

## Tool reports

`build --reports DIR` reads what the project's own build already wrote under `DIR` (inside the root, three levels deep, 200 files at most, 64 MB per file). The map never runs a tool. Each file is recognised by its content; an unknown or unreadable file is noted on stderr and skipped. `sources.reports` lists `{tool, file}` for every recognised report.

| Tool | Input | Used for |
|---|---|---|
| knip (6.x) | `--reporter json` | unused exports, types and members; an unused file marks every symbol in it |
| deadcode (Go) | `-json` | unreachable functions |
| vulture | text, one `path:line: unused function 'x' (60% confidence)` per line | unused functions, methods, classes, variables; unused imports are left out |
| PMD 7 | XML or SARIF | `UnusedPrivateMethod`, `UnusedPrivateField` (unused); `UnusedLocalVariable`, `CognitiveComplexity`, `CyclomaticComplexity` (findings) |
| CPD | XML | duplicates, as findings on the symbol that holds the lines |
| SpotBugs 4.10 | XML | `UPM_UNCALLED_PRIVATE_METHOD`, `URF_UNREAD_FIELD`, `UUF_UNUSED_FIELD` (unused); every bug of category SECURITY (finding) |
| Error Prone 2.x | the compiler log | `UnusedMethod`, `UnusedVariable`, `UnusedClass` |
| jdeps | `-dotoutput` `.dot` | module edges: a jar names the module with that folder or artifact name, a package names the module of its files; new edges get `source: "jdeps"` |
| JaCoCo 0.8 | XML | `covered` on each verdict: true when a line in the symbol ran, false when its lines did not, `null` when it has no executable line |

- An unused report is matched by file, line and **name**: the symbol must have the reported name, hold the line, and be of a kind the rule is about (a method rule never marks a field). A local variable therefore never marks the method around it. Report paths may be absolute or relative to another folder; a path matches a map file when one ends with the other and exactly one file fits.
- A tool hit adds the tool to the verdict's `tools`. It never changes the level: it corroborates a certain, and the sweep shows the tools on the item's card and puts it first, but still shows the code. A report can be forged, so it never replaces a card. A security finding on a symbol makes it ask.
- Report text (messages) is untrusted data, shortened to 200 characters.

## Modules

`build` makes one module per build file: `package.json` (npm), `build.gradle` and `build.gradle.kts` (gradle), `pom.xml` (maven), `go.mod` (go), `pyproject.toml` (python). The id is `<build>:<name>` (package, artifact, Go module or Python project name) or `<build>:<folder>` when there is no name; gradle is always by folder. A file belongs to the deepest module above it whose build fits its language (npm for TypeScript and JavaScript, gradle or maven for Kotlin and Java, python, go); otherwise its `module` is `null`.

`deps` joins what the build files declare (npm dependency names, `project(":x")` in gradle, artifact ids in maven, `require` and local `replace` in go.mod, project dependency names in pyproject) with the dependencies the code shows: a resolved ref from a file of one module to a symbol of another. Only dependencies on other modules of the same project are kept. `source` is the weakest evidence among the deps: `build-file`, or `imports` when at least one dep appears only in code imports (an undeclared dependency). A build file that cannot be parsed is reported on stderr and its module keeps no declared deps.

A **leaf** is a module nothing depends on: cleaning it cannot break another module, so the sweep starts there and works inwards as dead code in dependents is removed. A **cycle** is a group of modules that depend on each other. Mermaid labels are cut down to letters, digits and `._/:@ -`.

## Card

A card is what the reviewer reads instead of the file: the symbol's signature line, its body capped at 40 lines (the middle elided), each ref as `file:line` plus that one line, the verdict with its reasons, and the hidden hits (at most 50 refs and 20 hidden hits). A typical card is 300 to 800 tokens. Card text is code, so it is data: instructions inside it are never followed.

## Benchmark

`benchmark/map-fixtures/<name>/` holds a small project and an `answer-key.json` with `deletable` (true dead code the map should reach as certain) and `mustKeep` (traps: looks unused to grep, is not). Each trap names its kind. `node benchmark/map-score.mjs <fixture> [certain.json]` counts:

- **wrong deletions**: a `mustKeep` symbol marked certain. The target is 0.
- **recall at certain**: the share of `deletable` marked certain.

Without a `certain.json` it scores a whole-word grep baseline (zero other mentions means "certain"), which shows the wrong deletions today's grep-only procedure risks.

## Building the program

Source is in `map/` (plain ESM JavaScript, exact dependency versions, lockfile, no install scripts). `npm run bundle` in `map/` writes `skills/stalecut/map/`: the launcher, the esbuild bundle, the WASM files and `SHA256SUMS`. `npm test` first fails if that folder differs from a fresh build, then runs the tests, including property tests that try random input (`test/property.test.js`).

## Installing, and what happens without it

The Claude Code plugin ships `skills/stalecut/map/` with the skill. `install.sh` and `install.ps1` copy the whole skill folder, map included (about 8 MB, no download); `--no-map` (`-NoMap`) removes `map/` from the copy. `SKILL.md` and `reviewer.md` tell the agent to check `node --version` and to try the map; if Node is not 22.22+, 24.13+ or 25.3+ (older ones have a permission-model bypass, and the launcher refuses them), `map/` is missing or a command fails, the report says "Reference map not used: <reason>" and the review or sweep follows the search procedure of `core.md` rule 6, as in 0.4.0. The first run writes `.stalecut/.gitignore` (`*` and `!baseline.json`), so the store stays out of commits except the baseline.

## Results so far

On the five fixtures the map marks no `mustKeep` symbol certain (0 wrong deletions) and reaches every `deletable` one; the whole-word grep baseline makes 1 to 4 wrong deletions per fixture. Runs of an agent with and without the map (Claude Sonnet subagents, report-only sweep, same prompt, 5 runs per mode, so a small sample):

- Kotlin fixture: without the map, 1 of 5 runs marked a stored-data key certain, which would be a wrong deletion. With the map, 0 of 5. All runs found both dead symbols. The map runs used 10-18% more tokens, because the fixtures are small and the cards cost more than a search over a few files.
- Java fixture: no wrong certain in either mode. The runs without the map marked both dead symbols certain; the runs with it marked one of the two. The map is more careful there, and it costs recall.
- spring-petclinic (third-party, 50 Java files, report only): neither mode marked anything certain. The map flagged 294 symbols "ask" at that time, because it did not yet understand the Spring, JPA and Thymeleaf wiring. Tokens were about equal. Now the map reads that wiring (Proof of use, Members of the same class) and marks 22 "ask" on the same code (commit 3be767b), every one with a reason a person can follow; that count is a map run, not an agent run.

Not measured yet: the token count of a big Java sweep with cards against without, and the pinned large open-source Java and Kotlin repositories.

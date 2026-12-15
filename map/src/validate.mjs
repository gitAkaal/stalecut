/**
 * Shape checks for everything read back from `.stalecut/`. A repository or an archive can ship those files, so none
 * of them is trusted: a cache entry or a map that does not have exactly the shape this program writes is refused.
 */
const str = (v) => typeof v === "string";
const int = (v) => Number.isSafeInteger(v) && v >= 0;
const line = (v) => int(v) && v >= 1;
const opt = (check) => (v) => v === null || check(v);
const list = (check) => (v) => Array.isArray(v) && v.every(check);
const oneOf = (...values) => (v) => values.includes(v);
const shape = (spec) => (v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.entries(spec).every(([key, check]) => check(v[key]));
const hash = (v) => str(v) && /^[0-9a-f]{64}$/.test(v);
const path = (v) => str(v) && v !== "" && !v.includes("\\") && !v.startsWith("/") && !/^[A-Za-z]:/.test(v) && !v.split("/").includes("..");
const span = (v) => Array.isArray(v) && v.length === 2 && line(v[0]) && line(v[1]) && v[0] <= v[1];

const symbol = shape({ id: str, name: str, kind: str, file: path, span, visibility: oneOf("public", "private"), roots: list(str), overrides: list(str), fingerprint: str });
const ref = shape({ from: opt(str), name: str, kind: str, line });
const extracted = shape({ symbols: list(symbol), refs: list(ref), bindings: list(shape({})), strings: list(shape({})), annotations: list(shape({})), contracts: list(shape({})), defaultExport: opt(str), namespace: opt(str) });
const STATUS = /^(parsed|errors|skipped:[a-z]+)$/;

/** A parse-cache entry for the file `file`: its status, and what was extracted (null when skipped). */
export function validEntry(entry, file) {
  return shape({ status: (s) => str(s) && STATUS.test(s), extracted: opt(extracted) })(entry) &&
    (entry.extracted === null) === entry.status.startsWith("skipped") &&
    (entry.extracted?.symbols ?? []).every((s) => s.file === file);
}

/** The stat index: `{ at, files: { path: [ctimeMs, size, ino, sha256] } }`. */
export const validIndex = shape({ at: (v) => typeof v === "number", files: (files) => files !== null && typeof files === "object" && Object.values(files).every((e) => Array.isArray(e) && e.length === 4 && typeof e[0] === "number" && int(e[1]) && typeof e[2] === "number" && hash(e[3])) });

const files = list(shape({ id: path, path, lang: str, sha256: hash, module: opt(str), status: (s) => str(s) && STATUS.test(s) }));
const resolution = oneOf("resolved", "name", "inferred", "ambiguous");
const refs = list(shape({ from: opt(str), to: opt(str), name: str, kind: str, file: path, line, resolution, source: oneOf("parser", "graphify") }));
const hidden = list(shape({ to: opt(str), name: str, via: str, file: path, line, match: str }));
const modules = list(shape({ id: str, path: str, build: str, deps: list(str), source: str }));
const findings = list(shape({ tool: str, rule: str, kind: str, symbol: opt(str), file: path, line, detail: str }));
const verdicts = list(shape({ symbol: str, level: oneOf("certain", "likely", "ask", "used"), reasons: list(str), tools: list(str), covered: (v) => v === null || typeof v === "boolean" }));
const MAP = shape({ schema: (v) => v === 1, files, symbols: list(symbol), refs, hidden, modules, findings, verdicts });

/** Throws unless `map` has the shape of a schema 1 map, and every symbol and ref points at files and symbols of the map. */
export function checkMap(map) {
  if (!MAP(map)) throw new Error("The map is not a valid schema 1 map. Run build again.");
  const known = new Set(map.files.map((f) => f.path));
  const ids = new Set(map.symbols.map((s) => s.id));
  const placed = [...map.symbols, ...map.refs].every((r) => known.has(r.file));
  const linked = map.refs.every((r) => (r.from === null || ids.has(r.from)) && (r.to === null || ids.has(r.to)));
  if (!placed || !linked) throw new Error("The map names a file or symbol it does not contain. Run build again.");
}

/** A baseline file: `{ schema: 1, items: [{ fingerprint, key, rule, module, symbol, size }] }`. */
export const validBaseline = shape({ schema: (v) => v === 1, items: list(shape({ fingerprint: str, key: str, rule: str, module: str, symbol: opt(str), size: int })) });

/** The sweep state: `{ schema: 1, decisions: { symbolId: { decision, sha256 } } }`. */
export const validSweep = shape({ schema: (v) => v === 1, decisions: (d) => d !== null && typeof d === "object" && !Array.isArray(d) && Object.values(d).every(shape({ decision: oneOf("keep", "delete", "skip"), sha256: hash })) });

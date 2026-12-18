/**
 * Shape checks for what is read back from `.stalecut/`: cache entries, the stat index and the seal (the map itself is trusted only
 * through the seal). A repository or an archive can ship those files, so none of them is trusted: one that does not have exactly
 * the shape this program writes is refused.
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
const extracted = shape({
  symbols: list(symbol), refs: list(ref), bindings: list(shape({})), strings: list(shape({})), annotations: list(shape({})), contracts: list(shape({})), locals: list(str),
  defaultExport: opt(str), namespace: opt(str),
});
const STATUS = /^(parsed|errors|skipped:[a-z]+)$/;

/** A parse-cache entry for the file `file`: its status, and what was extracted (null when skipped). */
export function validEntry(entry, file) {
  return shape({ status: (s) => str(s) && STATUS.test(s), extracted: opt(extracted) })(entry) &&
    (entry.extracted === null) === entry.status.startsWith("skipped") &&
    (entry.extracted?.symbols ?? []).every((s) => s.file === file);
}

const rowShape = shape({
  path, lang: opt(str), sha256: opt(hash), status: opt(str), namespace: opt(str), defaultExport: opt(str), contracts: list(shape({})), deps: list(str), keys: list(str),
  symStart: int, symEnd: int, refStart: int, refEnd: int, hiddenStart: int, hiddenEnd: int,
});

/** The meta part of the state (state.mjs). */
export const validMeta = shape({ key: shape({ build: str, schema: int }), sharded: (v) => typeof v === "boolean", generated: (v) => typeof v === "boolean", count: int, names: list(str), rows: list(rowShape) });
export const validSymbols = list(symbol);
export const validHidden = list(shape({ to: opt(str), name: str, via: str, file: path, line: int, match: str, langs: (v) => v === undefined || list(str)(v) }));

const num = (v) => typeof v === "number";
const stat = (e) => Array.isArray(e) && e.length === 4 && num(e[0]) && int(e[1]) && num(e[2]) && hash(e[3]);

/** The stat index: `{ at, files: { path: [ctimeMs, size, ino, sha256] } }`. */
export const validIndex = shape({ at: num, files: (files) => files !== null && typeof files === "object" && Object.values(files).every(stat) });

/** The seal of the map: `{ "<map file>": [ino, ctimeMs] }`. */
export const validSeal = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((e) => Array.isArray(e) && e.length === 2 && e.every((n) => typeof n === "number"));

/** A baseline file: `{ schema: 1, items: [{ fingerprint, key, rule, module, symbol, size }] }`. */
export const validBaseline = shape({ schema: (v) => v === 1, items: list(shape({ fingerprint: str, key: str, rule: str, module: str, symbol: opt(str), size: int })) });

const decision = shape({ decision: oneOf("keep", "delete", "skip"), sha256: hash });

/** The sweep state: `{ schema: 1, decisions: { symbolId: { decision, sha256 } } }`. */
export const validSweep = shape({ schema: (v) => v === 1, decisions: (d) => d !== null && typeof d === "object" && !Array.isArray(d) && Object.values(d).every(decision) });

import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";
import { buildId } from "./cache.mjs";
import { MAX_INPUT_BYTES, readBytes, writeStore } from "./inputs.mjs";
import { LANGS } from "./langs.mjs";
import { checkSeal } from "./seal.mjs";

/**
 * The state is what `update` starts from: the generation (generation.mjs) of the last build or update, in `.stalecut/state/`.
 * `meta.v8` holds the rows without their symbols, refs and hidden references, which have parts of their own: `refs.v8` the ref
 * columns, `symbols.json` and `hidden.json` the records. It is read only after the seal check (the seal covers these files
 * like the map), so a state a repository or an archive ships is never deserialised, and it is only valid for the program that
 * wrote it (the bundle's hash and V8's version are in its key). Anything wrong with it means "no state": the caller builds everything.
 */
const DIR = join(".stalecut", "state");
const PARTS = ["meta.v8", "refs.v8", "symbols.json", "hidden.json"];
const SCHEMA = 1;

export const statePaths = () => PARTS.map((part) => join(DIR, part));
const keyOf = () => ({ build: buildId(), v8: process.versions.v8, schema: SCHEMA });

/** Removes the state (and so the next `update` builds everything). */
export function dropState(root) {
  rmSync(join(root, DIR), { recursive: true, force: true });
}

const rowRecord = (row) => ({
  path: row.path, lang: row.lang?.name ?? null, sha256: row.sha256, status: row.status, stat: row.stat, namespace: row.namespace, defaultExport: row.defaultExport,
  contracts: row.contracts, deps: row.deps, keys: row.keys, symStart: row.symStart, symEnd: row.symStart + row.symbols.length, refStart: row.refStart, refEnd: row.refEnd,
});

/**
 * Writes the state of `gen`; `sharded` says how the map was saved, a fact the next build compares.
 * @returns {string[]} the files written (for the seal), none when a part is too big to read back (then there is no state)
 */
export function writeState(root, gen, sharded) {
  dropState(root);
  let at = 0;
  const hidden = gen.rows.flatMap((row) => {
    row.hiddenStart = at;
    at += row.hidden.length;
    return row.hidden;
  });
  const { count, ...columns } = gen.refs;
  const parts = [
    serialize({ key: keyOf(), sharded, generated: gen.generated, rows: gen.rows.map((row) => ({ ...rowRecord(row), hiddenStart: row.hiddenStart, hiddenEnd: row.hiddenStart + row.hidden.length })) }),
    serialize({ count, names: gen.names, ...columns }),
    Buffer.from(JSON.stringify(gen.symbols)),
    Buffer.from(JSON.stringify(hidden)),
  ];
  if (parts.some((part) => part.length > MAX_INPUT_BYTES)) return [];
  mkdirSync(join(root, DIR), { recursive: true });
  parts.forEach((part, i) => writeStore(root, statePaths()[i], part));
  return statePaths();
}

/**
 * The state of the last build, or null when there is none, it was not written by this program in this checkout, it was
 * written by another build of the program, or it cannot be read.
 * @returns {{gen: object, sharded: boolean, generated: boolean} | null}
 */
export function readState(root) {
  try {
    checkSeal(root, statePaths());
    const [meta, refs] = [0, 1].map((i) => deserialize(readBytes(root, statePaths()[i]).bytes));
    if (JSON.stringify(meta.key) !== JSON.stringify(keyOf())) return null;
    const symbols = JSON.parse(readBytes(root, statePaths()[2]).bytes.toString("utf8"));
    const hidden = JSON.parse(readBytes(root, statePaths()[3]).bytes.toString("utf8"));
    const rows = meta.rows.map((r) => ({ ...r, lang: LANGS.find((l) => l.name === r.lang) ?? null, symbols: symbols.slice(r.symStart, r.symEnd), hidden: hidden.slice(r.hiddenStart, r.hiddenEnd) }));
    const gen = { rows, sources: rows.filter((r) => r.lang), symbols, refs: { count: refs.count, from: refs.from, to: refs.to, file: refs.file, name: refs.name, line: refs.line, kind: refs.kind, resolution: refs.resolution, source: refs.source }, names: refs.names };
    return { gen, sharded: meta.sharded, generated: meta.generated };
  } catch {
    return null;
  }
}

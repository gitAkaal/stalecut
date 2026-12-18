import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildId } from "./cache.mjs";
import { columnsBytes, columnsFrom, refsInRange } from "./generation.mjs";
import { MAX_INPUT_BYTES, readBytes, writeStore } from "./inputs.mjs";
import { LANGS } from "./langs.mjs";
import { checkSeal } from "./seal.mjs";
import { validHidden, validMeta, validSymbols } from "./validate.mjs";

/**
 * The state is what `update` starts from: the generation (generation.mjs) of the last build or update, in `.stalecut/state/`.
 * `meta.json` holds the rows without their symbols and hidden references (`symbols.json`, `hidden.json`) and the names;
 * `refs.bin` the ref columns as raw bytes. Everything is plain data, shape-checked on read, and read only after the seal
 * check, and valid only for the program that wrote it. Anything wrong with it means "no state": the caller builds everything.
 */
const DIR = join(".stalecut", "state");
const PARTS = ["meta.json", "refs.bin", "symbols.json", "hidden.json"];
const SCHEMA = 2;

export const statePaths = () => PARTS.map((part) => join(DIR, part));
const keyOf = () => ({ build: buildId(), schema: SCHEMA });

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
  const rows = gen.rows.map((row) => ({ ...rowRecord(row), hiddenStart: row.hiddenStart, hiddenEnd: row.hiddenStart + row.hidden.length }));
  const parts = [
    Buffer.from(JSON.stringify({ key: keyOf(), sharded, generated: gen.generated, count: gen.refs.count, names: gen.names, rows })),
    columnsBytes(gen.refs),
    Buffer.from(JSON.stringify(gen.symbols)),
    Buffer.from(JSON.stringify(hidden)),
  ];
  if (parts.some((part) => part.length > MAX_INPUT_BYTES)) return [];
  mkdirSync(join(root, DIR), { recursive: true });
  parts.forEach((part, i) => writeStore(root, statePaths()[i], part));
  return statePaths();
}

const readJson = (root, i) => JSON.parse(readBytes(root, statePaths()[i]).bytes.toString("utf8"));

/**
 * The state of the last build, or null when there is none, it was not written by this program in this checkout, it was
 * written by another build of the program, or it cannot be read or does not have the shape it is written with.
 * @returns {{gen: object, sharded: boolean, generated: boolean} | null}
 */
export function readState(root) {
  try {
    checkSeal(root, statePaths());
    const meta = readJson(root, 0);
    if (!validMeta(meta) || JSON.stringify(meta.key) !== JSON.stringify(keyOf())) return null;
    const [symbols, hidden] = [readJson(root, 2), readJson(root, 3)];
    if (!validSymbols(symbols) || !validHidden(hidden)) return null;
    const rows = meta.rows.map((r) => ({ ...r, lang: LANGS.find((l) => l.name === r.lang) ?? null, symbols: symbols.slice(r.symStart, r.symEnd), hidden: hidden.slice(r.hiddenStart, r.hiddenEnd) }));
    const gen = { rows, sources: rows.filter((r) => r.lang), symbols, refs: columnsFrom(readBytes(root, statePaths()[1]).bytes, meta.count), names: meta.names };
    if (!refsInRange(gen) || !contiguous(meta.rows, [symbols.length, meta.count, hidden.length])) return null;
    return { gen, sharded: meta.sharded, generated: meta.generated };
  } catch {
    return null;
  }
}

// Rows tile the symbols, the refs and the hidden references in order, as `assemble` lays them out.
function contiguous(rows, totals) {
  let ends = [0, 0, 0];
  for (const r of rows) {
    if (r.symStart !== ends[0] || r.refStart !== ends[1] || r.hiddenStart !== ends[2]) return false;
    ends = [r.symEnd, r.refEnd, r.hiddenEnd];
  }
  return ends.every((end, i) => end === totals[i]);
}

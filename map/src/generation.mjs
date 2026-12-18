/**
 * A generation is one consistent picture of the project: what the per-file stages found, in map order. It is what the
 * state keeps between runs (state.mjs), and what an `update` starts from.
 *  - `rows`: one per listed file (source files and config files), sorted by path: path, lang (or null for a config
 *    file), sha256, status, stat (config files), the file's symbols (roots included), namespace, defaultExport,
 *    contracts, hidden references, dependency keys, and the files its resolved refs point into.
 *  - `symbols`: the symbols of all rows, in order; a row's are `symbols[row.symStart ..]`.
 *  - `refs`: the refs of all rows as columns, so a million refs are a few typed arrays instead of a million objects:
 *    symbol numbers (positions in `symbols`, -1 for none), source file numbers (position among the source rows), name
 *    numbers (positions in `names`), line, and small codes for kind, resolution and source. A row's are `refs[row.refStart .. row.refEnd)`.
 * Symbol numbers are positions in this generation, so a reused row's refs are renumbered (see `assemble`).
 */
const KINDS = ["use", "call", "import", "inherit", "type", "annotation"];
const RESOLUTIONS = ["name", "resolved", "inferred", "ambiguous"];
const SOURCES = ["parser", "graphify"];
/** The codes of the refs that matter to the verdicts. */
export const IMPORT = KINDS.indexOf("import");
export const RESOLVED = RESOLUTIONS.indexOf("resolved");

const code = (list, value) => {
  const found = list.indexOf(value);
  if (found < 0) throw new Error(`unknown ref value ${value}`);
  return found;
};

const allocate = (count) => ({ count, from: new Int32Array(count), to: new Int32Array(count), file: new Int32Array(count), name: new Int32Array(count), line: new Int32Array(count), kind: new Uint8Array(count), resolution: new Uint8Array(count), source: new Uint8Array(count) });

/** The state does not describe the project it was taken for; the run starts over without it. */
export class StateMismatch extends Error {}

/**
 * Builds a generation from rows. A row either brings its `refs` as objects (what resolve returned) or has `reuse`, the
 * position of the same row in `prev`, whose refs are copied and renumbered: a symbol of a reused row moves by the same
 * offset as its row; a symbol of a row that was redone is looked up by id, and must still exist (else the state is inconsistent and the caller starts over).
 * `extra` are refs of no row (from a Graphify graph).
 */
export function assemble(rows, prev, extra = []) {
  const symbols = [];
  for (const row of rows) {
    row.symStart = symbols.length;
    for (const symbol of row.symbols) symbols.push(symbol);
  }
  const sources = rows.filter((r) => r.lang);
  sources.forEach((row, i) => (row.file = i));
  const names = prev ? [...prev.names] : [];
  const nameNo = new Map(names.map((name, i) => [name, i]));
  let symbolNo = null;
  const numberOf = (id) => (symbolNo ??= new Map(symbols.map((s, i) => [s.id, i]))).get(id);
  const fileNo = new Map(sources.map((row) => [row.path, row.file]));
  const reused = rows.filter((row) => row.reuse !== undefined);
  const refs = allocate(reused.reduce((n, row) => n + prev.rows[row.reuse].refEnd - prev.rows[row.reuse].refStart, extra.length + rows.reduce((n, row) => n + (row.refs?.length ?? 0), 0)));

  const put = (k, ref, file) => {
    refs.from[k] = ref.from ? numberOf(ref.from) : -1;
    refs.to[k] = ref.to ? numberOf(ref.to) : -1;
    refs.file[k] = file;
    if (!nameNo.has(ref.name)) nameNo.set(ref.name, names.push(ref.name) - 1);
    refs.name[k] = nameNo.get(ref.name);
    refs.line[k] = ref.line;
    refs.kind[k] = code(KINDS, ref.kind);
    refs.resolution[k] = code(RESOLUTIONS, ref.resolution);
    refs.source[k] = code(SOURCES, ref.source);
  };

  // where each symbol of `prev` went: a reused row moves as a whole, any other symbol is found by its id
  const moved = new Map(reused.map((row) => [row.reuse, row.symStart - prev.rows[row.reuse].symStart]));
  const rowOf = reused.length ? rowsOf(prev.rows, prev.symbols.length) : null;
  const renumber = (old) => {
    const shift = moved.get(rowOf[old]);
    const now = shift === undefined ? numberOf(prev.symbols[old].id) : old + shift;
    if (now === undefined) throw new StateMismatch("the state does not match the project");
    return now;
  };

  let k = 0;
  for (const row of rows) {
    row.refStart = k;
    if (row.reuse === undefined) {
      for (const ref of row.refs ?? []) put(k++, ref, row.file);
    } else {
      const old = prev.rows[row.reuse];
      const n = old.refEnd - old.refStart;
      for (const column of ["name", "line", "kind", "resolution", "source"]) refs[column].set(prev.refs[column].subarray(old.refStart, old.refEnd), k);
      refs.file.fill(row.file, k, k + n);
      for (let j = 0; j < n; j++) {
        const from = prev.refs.from[old.refStart + j];
        const to = prev.refs.to[old.refStart + j];
        refs.from[k + j] = from < 0 ? -1 : from + row.symStart - old.symStart;
        refs.to[k + j] = to < 0 ? -1 : renumber(to);
      }
      k += n;
    }
    row.refEnd = k;
  }
  for (const ref of extra) put(k++, ref, fileNo.get(ref.file));
  const symbolFile = new Int32Array(symbols.length);
  for (const row of sources) symbolFile.fill(row.file, row.symStart, row.symStart + row.symbols.length);
  return { rows, sources, symbols, symbolFile, refs, names };
}

// The row each symbol belongs to, as a column.
function rowsOf(rows, count) {
  const of = new Int32Array(count);
  rows.forEach((row, i) => of.fill(i, row.symStart, row.symStart + row.symbols.length));
  return of;
}

/** Ref `k` of a generation as the object the map holds (key order is part of the map's bytes). */
export function refObject(gen, k) {
  const { refs, symbols, sources, names } = gen;
  return {
    from: refs.from[k] < 0 ? null : symbols[refs.from[k]].id,
    to: refs.to[k] < 0 ? null : symbols[refs.to[k]].id,
    kind: KINDS[refs.kind[k]],
    file: sources[refs.file[k]].path,
    resolution: RESOLUTIONS[refs.resolution[k]],
    source: SOURCES[refs.source[k]],
    name: names[refs.name[k]],
    line: refs.line[k],
  };
}

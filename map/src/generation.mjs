/**
 * A generation is one consistent picture of the project, in map order: what the state keeps between runs (state.mjs)
 * and an `update` starts from.
 *  - `rows`: one per listed file (sources and config files) with its symbols, hidden references, dependency keys and
 *    where its symbols and refs sit (`symStart`, `refStart`, `refEnd`).
 *  - `refs`: columns, not objects, so a million refs are a few typed arrays. Symbol numbers are positions in `symbols`
 *    (-1 for none); a reused row's are renumbered by `assemble`.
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

const allocate = (count) => ({
  count,
  from: new Int32Array(count),
  to: new Int32Array(count),
  file: new Int32Array(count),
  name: new Int32Array(count),
  line: new Int32Array(count),
  kind: new Uint8Array(count),
  resolution: new Uint8Array(count),
  source: new Uint8Array(count),
});

const COLUMNS = ["from", "to", "file", "name", "line", "kind", "resolution", "source"];
const REF_BYTES = 5 * 4 + 3; // five Int32 columns, three Uint8
const bytesOf = (column) => new Uint8Array(column.buffer, column.byteOffset, column.byteLength);

/** The ref columns as one buffer, for the state. */
export const columnsBytes = (refs) => Buffer.concat(COLUMNS.map((name) => bytesOf(refs[name])));

/** The inverse of `columnsBytes`; throws when `bytes` is not exactly the columns of `count` refs. */
export function columnsFrom(bytes, count) {
  if (!Number.isSafeInteger(count) || count < 0 || count * REF_BYTES !== bytes.length) throw new Error("the ref columns have the wrong size");
  const refs = allocate(count);
  let at = 0;
  for (const name of COLUMNS) {
    const column = bytesOf(refs[name]);
    column.set(bytes.subarray(at, at + column.length));
    at += column.length;
  }
  return refs;
}

/** Whether every number in the columns points at something that exists in `gen`. */
export function refsInRange({ refs, symbols, sources, names }) {
  const within = (column, low, high) => column.every((v) => v >= low && v < high);
  return within(refs.from, -1, symbols.length) && within(refs.to, -1, symbols.length) && within(refs.file, 0, sources.length) && within(refs.name, 0, names.length)
    && within(refs.kind, 0, KINDS.length) && within(refs.resolution, 0, RESOLUTIONS.length) && within(refs.source, 0, SOURCES.length);
}

/** The state does not describe the project it was taken for; the run starts over without it. */
export class StateMismatch extends Error {}

/**
 * Builds a generation from rows. A row either brings its `refs` as objects (what resolve returned) or has `reuse`, the
 * position of the same row in `prev`, whose refs are copied and renumbered. `extra` are refs of no row (a Graphify graph).
 */
export function assemble(rows, prev, extra = []) {
  const symbols = [];
  for (const row of rows) {
    row.symStart = symbols.length;
    for (const symbol of row.symbols) symbols.push(symbol);
  }
  const sources = rows.filter((r) => r.lang);
  sources.forEach((row, i) => (row.file = i));
  let symbolNo = null;
  const numberOf = (id) => (symbolNo ??= new Map(symbols.map((s, i) => [s.id, i]))).get(id);
  const refs = allocate(extra.length + rows.reduce((n, row) => n + (row.reuse === undefined ? row.refs.length : prev.rows[row.reuse].refEnd - prev.rows[row.reuse].refStart), 0));
  const names = prev ? [...prev.names] : [];
  const put = refWriter(refs, names, numberOf);
  const renumber = prev ? renumberer(rows, prev, numberOf) : null;

  let k = 0;
  for (const row of rows) {
    row.refStart = k;
    if (row.reuse === undefined) for (const ref of row.refs) put(k++, ref, row.file);
    else k += copyRefs(refs, prev, row, k, renumber);
    row.refEnd = k;
  }
  const fileNo = new Map(sources.map((row) => [row.path, row.file]));
  for (const ref of extra) put(k++, ref, fileNo.get(ref.file));
  const symbolFile = new Int32Array(symbols.length);
  for (const row of sources) symbolFile.fill(row.file, row.symStart, row.symStart + row.symbols.length);
  return { rows, sources, symbols, symbolFile, refs, names };
}

// Writes one ref object into the columns; names are numbered in `names` as they appear.
function refWriter(refs, names, numberOf) {
  const nameNo = new Map(names.map((name, i) => [name, i]));
  return (k, ref, file) => {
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
}

// Where a symbol of `prev` is now: a reused row moves as a whole, any other symbol is found by its id (and must still exist).
function renumberer(rows, prev, numberOf) {
  const moved = new Map(rows.filter((row) => row.reuse !== undefined).map((row) => [row.reuse, row.symStart - prev.rows[row.reuse].symStart]));
  const rowAt = rowIndexOf(prev.rows, prev.symbols.length);
  return (old) => {
    const shift = moved.get(rowAt[old]);
    const now = shift === undefined ? numberOf(prev.symbols[old].id) : old + shift;
    if (now === undefined) throw new StateMismatch("the state does not match the project");
    return now;
  };
}

// Copies the refs of a reused row to position `k`; returns how many.
function copyRefs(refs, prev, row, k, renumber) {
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
  return n;
}

// The row each symbol belongs to, as a column.
function rowIndexOf(rows, count) {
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

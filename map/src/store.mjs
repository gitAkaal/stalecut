import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import { join } from "node:path";
import { isSettled, readIndex } from "./cache.mjs";
import { refObject, StateMismatch } from "./generation.mjs";
import { hashFile, readInput, refuseLink, regularFile, writeStore } from "./inputs.mjs";
import { checkSeal, writeSeal } from "./seal.mjs";
import { dropState, writeState } from "./state.mjs";

/**
 * The map on disk: one file `.stalecut/map.json`, or, above SHARD_RECORDS symbols and refs (or with `--shard`), a folder
 * `.stalecut/map/` of JSON-lines files so no single string grows past what Node can hold: `meta.json`, `files`, `modules`
 * and `findings` whole, and `symbols`, `verdicts`, `refs` and `hidden` in BUCKETS files each. A symbol and its verdict sit
 * in the bucket of its file, a ref in the bucket of the name it points at (the target's name, else its own), a hidden
 * reference in the bucket of its name, so a card reads two small buckets instead of the whole map.
 */
export const SHARD_RECORDS = 100000;
const BUCKETS = 64;
const WHOLE = ["files", "modules", "findings"];
const SPLIT = ["symbols", "verdicts", "refs", "hidden"];
const CHUNK_BYTES = 8 * 1024 * 1024;

const paths = { single: join(".stalecut", "map.json"), dir: join(".stalecut", "map") };

// Reads a JSON-lines file in chunks, so a file bigger than one string can still be read.
function* readLines(root, rel) {
  const fd = openSync(regularFile(root, rel).full, "r");
  const decoder = new StringDecoder("utf8");
  const buffer = Buffer.alloc(CHUNK_BYTES);
  let rest = "";
  try {
    for (let n = readSync(fd, buffer, 0, CHUNK_BYTES, null); n > 0; n = readSync(fd, buffer, 0, CHUNK_BYTES, null)) {
      const lines = (rest + decoder.write(buffer.subarray(0, n))).split("\n");
      rest = lines.pop();
      for (const line of lines) yield JSON.parse(line);
    }
  } finally {
    closeSync(fd);
  }
  if (rest) yield JSON.parse(rest);
}

const bucketOf = (key) => {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return (hash >>> 0) % BUCKETS;
};
const listFile = (list, bucket) => join(paths.dir, `${list}${bucket === undefined ? "" : `-${String(bucket).padStart(2, "0")}`}.jsonl`);
const splitFiles = (list) => Array.from({ length: BUCKETS }, (_, b) => listFile(list, b));
const layout = (sharded) => (sharded ? [join(paths.dir, "meta.json"), ...WHOLE.map((l) => listFile(l)), ...SPLIT.flatMap(splitFiles)] : [paths.single]);
const linesText = (lines) => (lines.length ? `${lines.join("\n")}\n` : "");

// The records of a split list as the text of each bucket.
function bucketTexts(records, keyOf) {
  const groups = Array.from({ length: BUCKETS }, () => []);
  for (const record of records) groups[bucketOf(keyOf(record))].push(JSON.stringify(record));
  return groups.map(linesText);
}

// The bucket of each ref of a generation: the one of the target's name, else of its own name (a column, so a million refs stay cheap).
function refBuckets({ refs, symbols, names }) {
  const ofSymbol = Uint8Array.from(symbols, (s) => bucketOf(s.name));
  const ofName = Uint8Array.from(names, bucketOf);
  return Uint8Array.from({ length: refs.count }, (_, k) => (refs.to[k] < 0 ? ofName[refs.name[k]] : ofSymbol[refs.to[k]]));
}

// The position in `prev` of the row with the path of `row` when its refs are the same lines, else undefined (a redone file whose refs did not change costs no write).
function sameRefs(map, prev, at, row) {
  const i = at.get(row.path);
  const old = prev.gen.rows[i];
  if (!old || old.refEnd - old.refStart !== row.refEnd - row.refStart) return undefined;
  for (let j = 0; j < old.refEnd - old.refStart; j++) if (JSON.stringify(refObject(prev.gen, old.refStart + j)) !== JSON.stringify(map.refs[row.refStart + j])) return undefined;
  return i;
}

/**
 * The bytes of the `refs` buckets that have to be written. Without `prev` (the state of the last save, whose map is on disk)
 * that is every bucket. With it, a bucket is written only when a file that was done again with other refs, or is gone, has refs in it; its lines are then
 * the old bucket's lines of the files that were kept (their bytes are copied) and the new lines of the others, in file order:
 * the text a full write gives. An old bucket that does not fit the state throws StateMismatch.
 */
function refTexts(root, map, gen, prev) {
  const now = refBuckets(gen);
  const dirty = new Uint8Array(BUCKETS).fill(prev ? 0 : 1);
  const wasIn = new Int32Array(BUCKETS);
  const oldLine = new Int32Array(prev?.gen.refs.count ?? 0);
  const was = prev ? refBuckets(prev.gen) : null;
  const at = new Map(prev?.gen.rows.map((row, i) => [row.path, i]));
  const origin = prev ? gen.rows.map((row) => row.reuse ?? sameRefs(map, prev, at, row)) : [];
  if (prev) {
    const kept = new Set(origin);
    prev.gen.rows.forEach((row, i) => {
      for (let k = row.refStart; !kept.has(i) && k < row.refEnd; k++) dirty[was[k]] = 1;
    });
    gen.rows.forEach((row, i) => {
      for (let k = row.refStart; origin[i] === undefined && k < row.refEnd; k++) dirty[now[k]] = 1;
    });
    for (let k = 0; k < was.length; k++) oldLine[k] = wasIn[was[k]]++;
  }
  const old = Array.from(dirty, (on, b) => {
    if (!prev || !on) return null;
    const bytes = readFileSync(regularFile(root, listFile("refs", b)).full);
    const starts = [0]; // where each line begins, and the end
    for (let end = bytes.indexOf(10); end >= 0; end = bytes.indexOf(10, end + 1)) starts.push(end + 1);
    if (starts.length !== wasIn[b] + 1 || starts[wasIn[b]] !== bytes.length) throw new StateMismatch("the saved map does not match the state");
    return { bytes, starts };
  });
  // each dirty bucket as pieces: runs of old lines (bytes copied as they are) and new lines
  const parts = Array.from({ length: BUCKETS }, () => []);
  const fresh = Array.from({ length: BUCKETS }, () => []);
  const run = Array.from({ length: BUCKETS }, () => null);
  const flushFresh = (b) => {
    if (fresh[b].length) parts[b].push(Buffer.from(linesText(fresh[b])));
    fresh[b] = [];
  };
  const flushRun = (b) => {
    if (run[b]) parts[b].push(old[b].bytes.subarray(old[b].starts[run[b][0]], old[b].starts[run[b][1]]));
    run[b] = null;
  };
  const addNew = (b, k) => {
    flushRun(b);
    fresh[b].push(JSON.stringify(map.refs[k]));
  };
  gen.rows.forEach((row, i) => {
    for (let k = row.refStart; k < row.refEnd; k++) {
      const b = now[k];
      if (!dirty[b]) continue;
      if (origin[i] === undefined) {
        addNew(b, k);
        continue;
      }
      const j = prev.gen.rows[origin[i]].refStart + k - row.refStart;
      if (was[j] !== b) throw new StateMismatch("the saved map does not match the state");
      flushFresh(b);
      if (run[b]?.[1] === oldLine[j]) run[b][1]++;
      else {
        flushRun(b);
        run[b] = [oldLine[j], oldLine[j] + 1];
      }
    }
  });
  for (let k = gen.rows.at(-1)?.refEnd ?? 0; k < now.length; k++) addNew(now[k], k); // refs of a Graphify graph: no state, so no `prev`
  return new Map(Array.from(dirty, (on, b) => (on ? [listFile("refs", b), (flushRun(b), flushFresh(b), Buffer.concat(parts[b]))] : null)).filter(Boolean));
}

// The new content of the files of a sharded map that may differ from the ones on disk.
function shardTexts(root, map, gen, prev) {
  const meta = Object.fromEntries(Object.entries(map).filter(([key]) => ![...WHOLE, ...SPLIT].includes(key)));
  const fileOf = new Map(map.symbols.map((s) => [s.id, s.file]));
  const keys = { symbols: (s) => s.file, verdicts: (v) => fileOf.get(v.symbol), hidden: (h) => h.name };
  const texts = new Map([[join(paths.dir, "meta.json"), JSON.stringify(meta)]]);
  for (const list of WHOLE) texts.set(listFile(list), linesText(map[list].map((r) => JSON.stringify(r))));
  for (const list of Object.keys(keys)) bucketTexts(map[list], keys[list]).forEach((text, b) => texts.set(listFile(list, b), text));
  for (const [rel, text] of refTexts(root, map, gen, prev)) texts.set(rel, text);
  return texts;
}

// Whether the file on disk already holds `bytes` (a link or a missing file does not).
async function holds(root, rel, bytes) {
  try {
    return (await readFile(regularFile(root, rel).full)).equals(bytes);
  } catch {
    return false;
  }
}

// Writes a file next to its place and renames it over, so a reader never sees half a file; `skip` leaves a file that would not change.
async function put(root, rel, data, skip) {
  const bytes = typeof data === "string" ? Buffer.from(data) : data;
  if (skip && (await holds(root, rel, bytes))) return;
  const temp = join(root, `${rel}.tmp`);
  await rm(temp, { force: true });
  await writeFile(temp, bytes, { flag: "wx" });
  await rename(temp, join(root, rel));
}

// Whether the sharded map on disk is what the last save wrote: every file matches the seal (a crash between two writes leaves one that does not).
function intact(root) {
  try {
    checkSeal(root, layout(true));
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes the map, as shards when asked or when it has more than SHARD_RECORDS symbols and refs, and removes the other layout.
 * `gen` is the generation it came from and `prev` the state the run started from (both from buildMap); `stateful` says whether
 * the state is written too (not when a Graphify graph or tool reports went in). The seal comes last and covers both. When the
 * map on disk is sharded the same way and intact, only the files that differ are written. Returns where it wrote.
 */
export async function saveMap(root, { map, gen, prev, stateful }, shard) {
  const sharded = shard || map.symbols.length + map.refs.length > SHARD_RECORDS;
  let base = sharded && prev?.sharded && intact(root) ? prev : null;
  let texts = null;
  if (sharded) {
    try {
      texts = shardTexts(root, map, gen, base);
    } catch (error) {
      if (!base || !(error instanceof StateMismatch)) throw error;
      base = null;
      texts = shardTexts(root, map, gen, null);
    }
  }
  refuseLink(root, paths.dir);
  rmSync(join(root, paths.single), { force: true });
  if (!base) rmSync(join(root, paths.dir), { recursive: true, force: true });
  const kept = stateful ? writeState(root, gen, sharded) : (dropState(root), []);
  if (!sharded) {
    writeStore(root, paths.single, JSON.stringify(map));
    writeSeal(root, [...layout(false), ...kept]);
    return ".stalecut/map.json";
  }
  mkdirSync(join(root, paths.dir), { recursive: true });
  await Promise.all([...texts].map(([rel, data]) => put(root, rel, data, base !== null)));
  writeSeal(root, [...layout(true), ...kept]);
  return ".stalecut/map/";
}

// A file of the map must still be what the map was built from: the stat index vouches for it, else its hash does.
function checkFiles(root, files) {
  const index = readIndex(root);
  for (const { path, sha256 } of files) {
    try {
      const { full, size } = regularFile(root, path);
      const { ctimeMs, ino } = lstatSync(full);
      const known = Object.hasOwn(index.files, path) ? index.files[path] : null;
      const vouched = known?.[0] === ctimeMs && known[1] === size && known[2] === ino && known[3] === sha256 && isSettled(index, ctimeMs);
      if (!vouched && hashFile(full) !== sha256) throw new Error("it changed");
    } catch (error) {
      throw new Error(`${path} is gone, a link, or changed since the map was built (${error.code ?? error.message}). Run build again.`);
    }
  }
}

const isSharded = (root) => existsSync(join(root, paths.dir, "meta.json"));

function readLists(root, lists, wanted) {
  const relsOf = new Map(lists.map((list) => [list, SPLIT.includes(list) ? wanted(list) : [listFile(list)]]));
  checkSeal(root, [...relsOf.values()].flat());
  return Object.fromEntries(lists.map((list) => [list, relsOf.get(list).flatMap((rel) => [...readLines(root, rel)])]));
}

function readMeta(root, sharded) {
  checkSeal(root, [sharded ? join(paths.dir, "meta.json") : paths.single]);
  const map = JSON.parse(readInput(root, sharded ? join(paths.dir, "meta.json") : paths.single).text);
  if (map.schema !== 1) throw new Error(`The map has schema ${map.schema}; this tool reads schema 1. Run build again.`);
  return map;
}

/** Reads the map saved by `saveMap`, whichever layout it has, if this checkout wrote it (see the seal) and its files are unchanged. */
export function loadMap(root) {
  const sharded = isSharded(root);
  if (!sharded && !existsSync(join(root, paths.single))) throw new Error("No .stalecut/map.json here. Run the build command first.");
  const map = readMeta(root, sharded);
  if (sharded) Object.assign(map, readLists(root, [...WHOLE, ...SPLIT], splitFiles));
  checkFiles(root, map.files);
  return map;
}

// The pieces of a sharded map one card needs: the symbols and verdicts of `file`'s bucket, and the refs and hidden references of `name`'s bucket.
function loadPart(root, file, name) {
  const map = readMeta(root, true);
  const only = (list, key) => (key === undefined ? [] : [listFile(list, bucketOf(key))]);
  Object.assign(map, readLists(root, [...WHOLE, ...SPLIT], (list) => only(list, { symbols: file, verdicts: file, refs: name, hidden: name }[list])));
  return map;
}

/**
 * The map a card for the symbol that `find(map)` picks in `file` needs, and that symbol. A sharded map is read in two small
 * steps (see the layout above). A symbol that is not "used" has every file of the map checked, because any unchanged-looking
 * file could since have started to call it; a "used" one only the files `shown(map, symbol)` names. A map in one file is
 * read whole, with every file checked.
 */
export function loadForCard(root, file, find, shown) {
  if (!isSharded(root)) {
    const map = loadMap(root);
    return { map, symbol: find(map) };
  }
  const symbol = find(loadPart(root, file));
  if (!symbol) return { map: null, symbol };
  const map = loadPart(root, file, symbol.name);
  const names = shown(map, symbol);
  const used = map.verdicts.find((v) => v.symbol === symbol.id)?.level === "used";
  checkFiles(root, used ? map.files.filter((f) => names.has(f.path)) : map.files);
  return { map, symbol };
}

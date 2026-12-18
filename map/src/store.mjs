import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { join } from "node:path";
import { isSettled, readIndex } from "./cache.mjs";
import { hashFile, readInput, regularFile, writeStore } from "./inputs.mjs";
import { validSeal } from "./validate.mjs";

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
const LINES_PER_WRITE = 2000;
const CHUNK_BYTES = 8 * 1024 * 1024;

const paths = { single: join(".stalecut", "map.json"), dir: join(".stalecut", "map"), seal: join(".stalecut", "seal.json") };

function writeLines(root, rel, records) {
  const fd = openSync(join(root, rel), "wx");
  try {
    for (let i = 0; i < records.length; i += LINES_PER_WRITE) {
      writeSync(fd, `${records.slice(i, i + LINES_PER_WRITE).map((r) => JSON.stringify(r)).join("\n")}\n`);
    }
  } finally {
    closeSync(fd);
  }
}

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

// The records of a split list grouped by bucket.
function grouped(records, keyOf) {
  const groups = Array.from({ length: BUCKETS }, () => []);
  for (const record of records) groups[bucketOf(keyOf(record))].push(record);
  return groups;
}


// The seal is what makes a map this checkout's own: the inode and changed time of each file of it, taken right after the write.
// A copy of the folder, an archive or a repository does not carry them (they are hard to guess, not secret), and an edit in place changes the changed time.
function writeSeal(root, rels) {
  const stamp = (rel) => {
    const { ino, ctimeMs } = lstatSync(join(root, rel));
    return [rel, [ino, ctimeMs]];
  };
  writeStore(root, paths.seal, JSON.stringify(Object.fromEntries(rels.map(stamp))));
}

function checkSeal(root, rels) {
  let seal = null;
  try {
    seal = JSON.parse(readInput(root, paths.seal).text);
  } catch {
    // no seal, or not readable: the map is refused below
  }
  for (const rel of rels) {
    const { ino, ctimeMs } = lstatSync(join(root, rel));
    const known = validSeal(seal) && Object.hasOwn(seal, rel) ? seal[rel] : null;
    if (known?.[0] !== ino || known[1] !== ctimeMs) throw new Error(`${rel} was not written by a build in this checkout, or was edited since. Run build again (build --fresh for a branch that is not yours).`);
  }
}

/** Writes the map, as shards when asked or when it has more than SHARD_RECORDS symbols and refs, and removes the other layout. Returns where it wrote. */
export function saveMap(root, map, shard) {
  const sharded = shard || map.symbols.length + map.refs.length > SHARD_RECORDS;
  rmSync(join(root, paths.single), { force: true });
  rmSync(join(root, paths.dir), { recursive: true, force: true });
  if (!sharded) {
    writeStore(root, paths.single, JSON.stringify(map));
    writeSeal(root, layout(false));
    return ".stalecut/map.json";
  }
  mkdirSync(join(root, paths.dir), { recursive: true });
  const meta = Object.fromEntries(Object.entries(map).filter(([key]) => ![...WHOLE, ...SPLIT].includes(key)));
  writeStore(root, join(paths.dir, "meta.json"), JSON.stringify(meta));
  for (const list of WHOLE) writeLines(root, listFile(list), map[list]);
  const fileOf = new Map(map.symbols.map((s) => [s.id, s.file]));
  const nameOf = new Map(map.symbols.map((s) => [s.id, s.name]));
  const keys = { symbols: (s) => s.file, verdicts: (v) => fileOf.get(v.symbol), refs: (r) => nameOf.get(r.to) ?? r.name, hidden: (h) => h.name };
  for (const list of SPLIT) grouped(map[list], keys[list]).forEach((records, bucket) => writeLines(root, listFile(list, bucket), records));
  writeSeal(root, layout(true));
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

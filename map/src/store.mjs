import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { join } from "node:path";
import { isSettled, readIndex } from "./cache.mjs";
import { hashFile, readInput, regularFile, writeStore } from "./inputs.mjs";
import { validSeal } from "./validate.mjs";

/**
 * The map on disk: one file `.stalecut/map.json`, or, for a very large project, shards in `.stalecut/map/`
 * (`meta.json` plus one JSON-lines file per record list) so no single string grows past what Node can hold.
 */
export const SHARD_FILES = 50000;
const LISTS = ["files", "symbols", "refs", "hidden", "modules", "findings", "verdicts"];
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

const layout = (sharded) => (sharded ? [join(paths.dir, "meta.json"), ...LISTS.map((list) => join(paths.dir, `${list}.jsonl`))] : [paths.single]);

// The seal is what makes a map this checkout's own: the inode and changed time of each file of it, taken right after the write.
// A copy of the folder, an archive or a repository cannot carry them, and an edit in place changes the changed time.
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

/** Writes the map, as shards when asked or when it has more than SHARD_FILES files, and removes the other layout. Returns where it wrote. */
export function saveMap(root, map, shard) {
  const sharded = shard || map.files.length > SHARD_FILES;
  rmSync(join(root, paths.single), { force: true });
  rmSync(join(root, paths.dir), { recursive: true, force: true });
  if (!sharded) {
    writeStore(root, paths.single, JSON.stringify(map));
    writeSeal(root, [paths.single]);
    return ".stalecut/map.json";
  }
  mkdirSync(join(root, paths.dir), { recursive: true });
  const meta = Object.fromEntries(Object.entries(map).filter(([key]) => !LISTS.includes(key)));
  writeStore(root, join(paths.dir, "meta.json"), JSON.stringify(meta));
  for (const list of LISTS) writeLines(root, join(paths.dir, `${list}.jsonl`), map[list]);
  writeSeal(root, layout(true));
  return ".stalecut/map/";
}

// A file of the map must still be what the map was built from: the stat index vouches for it, else its hash does.
function checkFiles(root, map) {
  const index = readIndex(root);
  for (const { path, sha256 } of map.files) {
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

/** Reads the map saved by `saveMap`, whichever layout it has, if this checkout wrote it (see the seal) and its files are unchanged. */
export function loadMap(root) {
  const sharded = existsSync(join(root, paths.dir, "meta.json"));
  if (!sharded && !existsSync(join(root, paths.single))) throw new Error("No .stalecut/map.json here. Run the build command first.");
  checkSeal(root, layout(sharded));
  const map = sharded
    ? { ...JSON.parse(readInput(root, join(paths.dir, "meta.json")).text), ...Object.fromEntries(LISTS.map((list) => [list, [...readLines(root, join(paths.dir, `${list}.jsonl`))]])) }
    : JSON.parse(readInput(root, paths.single).text);
  if (map.schema !== 1) throw new Error(`The map has schema ${map.schema}; this tool reads schema 1. Run build again.`);
  checkFiles(root, map);
  return map;
}

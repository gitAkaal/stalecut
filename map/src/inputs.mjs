import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { createHash } from "node:crypto";

/** Largest report, graph or store file the map reads. Larger files are refused, not truncated. */
export const MAX_INPUT_BYTES = 64 * 1024 * 1024;
/** The longest line any text parser reads. */
export const MAX_LINE = 2000;
/** `value` when it is a plain object, else `{}`: untrusted JSON, XML or TOML is never assumed to have the expected shape. */
export const plain = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
/** What `.stalecut/.gitignore` holds: the store stays out of commits, except the baseline. */
const GITIGNORE = "*\n!baseline.json\n";
const STORE = ".stalecut";
const CHUNK = 1024 * 1024;

const outside = (rel) => rel.startsWith("..") || isAbsolute(rel);
const lstatOrNull = (path) => {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
};

/** `path` made relative to `root` with `/`, or an error when it points outside the root (by name; see `regularFile` for links). */
export function insideRoot(root, path) {
  const named = (name) => posix.normalize(relative(root, resolve(root, name)).replaceAll("\\", "/"));
  const rel = named(path);
  // The result must lead back to itself: on Windows `./C:` gives `C:`, which is a drive and not a file here.
  if (outside(rel) || named(rel) !== rel) throw new Error(`${path} is outside the project root`);
  return rel;
}

const realRoots = new Map();
const realDirs = new Map();
// The real path of a folder, kept with the folder's inode and changed time: resolving links is the slow part of reading many files and a folder is
// shared by many. Each use looks at the folder again (one lstat), so a folder swapped for a link during a run is resolved anew and refused.
function realDir(dir) {
  const { ino, ctimeMs } = lstatSync(dir);
  const known = realDirs.get(dir);
  if (known?.[1] === ino && known[2] === ctimeMs) return known[0];
  const real = realpathSync(dir);
  realDirs.set(dir, [real, ino, ctimeMs]);
  return real;
}

/**
 * A regular file under `root`: never a link, a pipe or a device, and its real folder stays inside the real root.
 * @returns {{rel: string, full: string, size: number}}
 */
export function regularFile(root, path) {
  const rel = insideRoot(root, path);
  const full = resolve(root, rel);
  const real = realRoots.get(root) ?? realRoots.set(root, realpathSync(root)).get(root);
  if (outside(relative(real, realDir(dirname(full))))) throw new Error(`${rel} is outside the project root`);
  const stat = lstatSync(full);
  if (!stat.isFile()) throw new Error(`${rel} is a link or not a regular file`);
  return { rel, full, size: stat.size };
}

/** The same for a folder: a real directory inside the root, not a link. */
export function regularDir(root, path) {
  const rel = insideRoot(root, path);
  const full = resolve(root, rel);
  if (outside(relative(realpathSync(root), realpathSync(full)))) throw new Error(`${rel} is outside the project root`);
  if (!lstatSync(full).isDirectory()) throw new Error(`${rel} is a link or not a directory`);
  return rel;
}

/** Reads a regular file of the project or of `.stalecut/`, with the size cap. */
export function readBytes(root, path, limit = MAX_INPUT_BYTES) {
  const { rel, full, size } = regularFile(root, path);
  if (size > limit) throw new Error(`${rel} is ${size} bytes; the limit is ${limit}`);
  return { path: rel, bytes: readFileSync(full) };
}

/** The same as text. */
export function readInput(root, path, limit) {
  const { path: rel, bytes } = readBytes(root, path, limit);
  return { path: rel, text: bytes.toString("utf8") };
}

/** SHA-256 of a file, read in chunks so a huge file never has to fit in memory. */
export function hashFile(full) {
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(CHUNK);
  const fd = openSync(full, "r");
  try {
    for (let n = readSync(fd, buffer, 0, CHUNK, null); n > 0; n = readSync(fd, buffer, 0, CHUNK, null)) hash.update(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

/** Throws when `rel` (a path under `root`) is a link. A missing path is fine. */
export function refuseLink(root, rel) {
  if (lstatOrNull(join(root, rel))?.isSymbolicLink()) throw new Error(`${rel} is a link. Remove it and run again.`);
}

/**
 * Makes sure `.stalecut/` is a real directory (never a link, so nothing is written or deleted through it), that its
 * `cache`, `map` and `state` folders and every `cache/<xx>` folder are not links either, and that it carries a `.gitignore`.
 * It runs before anything is created, written or deleted.
 */
export function ensureStore(root) {
  const dir = join(root, STORE);
  const found = lstatOrNull(dir);
  if (found && !found.isDirectory()) throw new Error(`${STORE} is a link or not a directory. Remove it and run again.`);
  for (const sub of ["cache", "map", "state"]) refuseLink(root, `${STORE}/${sub}`);
  if (lstatOrNull(join(dir, "cache"))) {
    for (const { name } of readdirSync(join(dir, "cache"), { withFileTypes: true })) refuseLink(root, `${STORE}/cache/${name}`);
  }
  mkdirSync(dir, { recursive: true });
  if (!lstatOrNull(join(dir, ".gitignore"))) writeFileSync(join(dir, ".gitignore"), GITIGNORE, { flag: "wx" });
}

/** Writes a file under `.stalecut/`: an existing file or link is removed first, so the write never goes through a link. */
export function writeStore(root, rel, data) {
  const full = join(root, rel);
  rmSync(full, { force: true });
  writeFileSync(full, data, { flag: "wx" });
}

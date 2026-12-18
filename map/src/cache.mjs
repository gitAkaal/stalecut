import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { validEntry, validIndex } from "./validate.mjs";
import { join } from "node:path";
import { readBytes, readInput, refuseLink, writeStore } from "./inputs.mjs";
import pkg from "../package.json" with { type: "json" };

/**
 * The parse cache in `.stalecut/cache/`: one gzipped entry per file content, found by sha256 + path + inode + the build
 * of this program (its own file and the grammar versions), so a new tool or grammar never reads an old entry. A stat
 * index (changed time, size, inode, sha256) lets an unchanged file skip reading and hashing.
 * Nothing in there is trusted: a repository or archive can ship `.stalecut/`. The inode is part of every key and of every
 * stat entry because an archive cannot know it (nor preset the changed time), an entry must have exactly the shape this
 * program writes for that file, and decompressing is capped.
 */
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const RACY_MS = 2000;
const CACHE = join(".stalecut", "cache");
const dirOf = (root) => join(root, CACHE);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

let build;
/** Identifies this program: the hash of its own file plus the grammar versions. */
export const buildId = () => (build ??= sha256(sha256(readFileSync(fileURLToPath(import.meta.url))) + JSON.stringify(pkg.dependencies)));

const keyOf = (path, sha, ino) => sha256(`${buildId()}\0${path}\0${sha}\0${ino}`);
const entryPath = (key) => join(CACHE, key.slice(0, 2), `${key}.gz`);

/** @returns {object|null} the cached parse of a file with this content (and inode), or null when there is none or it is not valid */
export function readEntry(root, path, sha, ino) {
  try {
    const entry = JSON.parse(gunzipSync(readBytes(root, entryPath(keyOf(path, sha, ino))).bytes, { maxOutputLength: MAX_ENTRY_BYTES }));
    return validEntry(entry, path) ? entry : null;
  } catch {
    return null;
  }
}

/** Stores a parse result. The write is atomic, so a crash never leaves half an entry. */
export function writeEntry(root, path, sha, ino, entry) {
  const file = join(root, entryPath(keyOf(path, sha, ino)));
  refuseLink(root, join(CACHE, keyOf(path, sha, ino).slice(0, 2)));
  mkdirSync(join(file, ".."), { recursive: true });
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
  writeFileSync(temp, gzipSync(JSON.stringify(entry), { level: 1 }), { flag: "wx" });
  renameSync(temp, file);
}

/** Deletes every entry that no file of the current build uses. */
export function pruneEntries(root, used) {
  const keep = new Set([...used].map(([path, sha, ino]) => `${keyOf(path, sha, ino)}.gz`));
  for (const bucket of readdirSync(dirOf(root), { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const name of readdirSync(join(dirOf(root), bucket.name)).filter((n) => !keep.has(n))) rmSync(join(dirOf(root), bucket.name, name), { force: true });
  }
}

/** Deletes the entries of earlier versions of files: `old` is [path, sha256, ino] per entry. */
export function dropEntries(root, old) {
  for (const [path, sha, ino] of old) rmSync(join(root, entryPath(keyOf(path, sha, ino))), { force: true });
}

/** The stat index as { at, files: { path: [ctimeMs, size, ino, sha256] } }; empty when there is none or it is not valid. */
export function readIndex(root) {
  try {
    const index = JSON.parse(readInput(root, join(CACHE, "index.json")).text);
    if (validIndex(index)) return index;
  } catch {
    // no index, or not readable: start from nothing
  }
  return { at: 0, files: {} };
}

export function writeIndex(root, files) {
  mkdirSync(dirOf(root), { recursive: true });
  writeStore(root, join(CACHE, "index.json"), JSON.stringify({ at: Date.now(), files }));
}

/** A stat entry is trusted only when the file was last written well before the index was: same-tick edits could keep the same time and size. */
export const isSettled = (index, ctimeMs) => ctimeMs < index.at - RACY_MS;

import { lstatSync } from "node:fs";
import { join } from "node:path";
import { readEntry, writeEntry } from "./cache.mjs";
import { extract } from "./extract.mjs";
import { LANGS } from "./langs.mjs";
import { readSource } from "./scan.mjs";

// Changed time, size and inode. An archive can preset the modified time but not the changed time or the inode.
export const statOf = (root, path) => {
  const { ctimeMs, size, ino } = lstatSync(join(root, path));
  return [ctimeMs, size, ino];
};

/**
 * One file's parse, run in a worker. `job` is { root, path, lang, prior }, where `prior` is what the caller already
 * knows of the file: { sha256, stat: [ctimeMs, size, ino], settled } from the stat index, plus `forced: true` when the
 * caller vouches that the file has not changed (`update`). The index is believed only for the same inode.
 * @returns {Promise<{path: string, sha256: string, stat: number[], status: string, extracted: object|null}>}
 */
export async function parseJob(job, parse) {
  const { root, path, prior } = job;
  const real = statOf(root, path);
  const sameFile = prior?.stat[2] === real[2];
  const vouched = sameFile && prior.forced;
  const unchanged = vouched || (sameFile && prior.settled && real[0] === prior.stat[0] && real[1] === prior.stat[1]);
  let source = unchanged ? null : readSource(root, path);
  const sha = source ? source.sha256 : prior.sha256;
  let entry = readEntry(root, path, sha, real[2]);
  if (!entry) {
    source ??= readSource(root, path);
    entry = await parseEntry(LANGS.find((l) => l.name === job.lang), path, source, parse);
    writeEntry(root, path, sha, real[2], entry);
  }
  return { path, sha256: sha, stat: vouched ? prior.stat : real, ...entry };
}

// What the cache keeps of a file: its status and what `extract` found (null when the file is skipped).
async function parseEntry(lang, path, source, parse) {
  const tree = source.text === undefined ? null : await parse(lang, source.text);
  if (!tree) return { status: `skipped:${source.skipped ?? "timeout"}`, extracted: null };
  const extracted = extract(tree, lang.adapter, { path, code: lang.code, ids: new Map() });
  const status = tree.rootNode.hasError ? "errors" : "parsed";
  tree.delete();
  return { status, extracted };
}

import { lstatSync } from "node:fs";
import { join } from "node:path";
import { readEntry, writeEntry } from "./cache.mjs";
import { extract } from "./extract.mjs";
import { LANGS } from "./langs.mjs";
import { readSource } from "./scan.mjs";

const statOf = (root, path) => {
  const { mtimeMs, size } = lstatSync(join(root, path));
  return [mtimeMs, size];
};

/**
 * One file's parse, run in a worker. `job` is { root, path, lang, prior }, where `prior` is what the caller already
 * knows of the file: { sha256, stat: [mtimeMs, size], settled } from the stat index, or { sha256, forced: true }
 * when the caller vouches that the file has not changed (`update`).
 * @returns {Promise<{path: string, sha256: string, stat: number[], status: string, extracted: object|null}>}
 */
export async function parseJob(job, parse) {
  const { root, path, prior } = job;
  const stat = prior?.forced ? prior.stat : statOf(root, path);
  const unchanged = prior && (prior.forced || (prior.settled && stat[0] === prior.stat[0] && stat[1] === prior.stat[1]));
  let source = unchanged ? null : readSource(root, path);
  const sha = source ? source.sha256 : prior.sha256;
  let entry = readEntry(root, path, sha);
  if (!entry) {
    source ??= readSource(root, path);
    entry = await parseEntry(LANGS.find((l) => l.name === job.lang), path, source, parse);
    writeEntry(root, path, sha, entry);
  }
  return { path, sha256: sha, stat, ...entry };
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

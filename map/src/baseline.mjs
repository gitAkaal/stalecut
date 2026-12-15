import { createHash } from "node:crypto";
import { join } from "node:path";
import { readInput, writeStore } from "./inputs.mjs";
import { twinPairs, unused } from "./queue.mjs";
import { validBaseline } from "./validate.mjs";

/**
 * The ratchet for legacy code. `write` stores a fingerprint of every current finding in `.stalecut/baseline.json`;
 * `check` then passes only when nothing is new, nothing a change touched got worse, and no module has more findings
 * of a rule than the baseline. A fingerprint is the rule, the symbol's name without its file, and a hash of its
 * normalised body: it survives moves and reformatting, and changes when the code does.
 * A baseline only ever hides findings, so `check` reads no baseline unless the caller names the file: a repository can
 * ship its own `.stalecut/baseline.json`. Reviewers read the one from the base branch (see reviewer.md).
 * Findings: unused symbols (certain or likely), twin pairs, and the findings of tool reports.
 */
const FILE = join(".stalecut", "baseline.json");
const NO_MODULE = "(root)";
const sha = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const nameOf = (id) => `${id.slice(0, id.indexOf(":"))}:#${id.slice(id.indexOf("#") + 1)}`;

/** @returns {{fingerprint: string, key: string, rule: string, module: string, symbol: string|null, size: number}[]} sorted */
export function currentFindings(map) {
  const symbols = new Map(map.symbols.map((s) => [s.id, s]));
  const moduleOf = new Map(map.files.map((f) => [f.path, f.module ?? NO_MODULE]));
  const found = [];
  const add = (rule, symbol, more, file, detail) => {
    const key = symbol ? [rule, nameOf(symbol.id), more.map(nameOf)].flat().join("\0") : `${rule}\0${detail}`;
    found.push({
      fingerprint: sha(`${key}\0${symbol ? [symbol, ...more.map((m) => symbols.get(m))].map((s) => s.fingerprint).join("\0") : ""}`),
      key, rule, module: moduleOf.get(symbol ? symbol.file : file) ?? NO_MODULE, symbol: symbol?.id ?? null, size: symbol ? symbol.span[1] - symbol.span[0] + 1 : 1,
    });
  };
  for (const v of unused(map).filter((u) => u.level !== "ask")) add("unused", symbols.get(v.symbol), [], v.file);
  for (const [a, b] of twinPairs(map)) add("twin", a, [b.id], a.file);
  for (const f of map.findings) add(`${f.tool}:${f.rule}`, symbols.get(f.symbol), [], f.file, f.detail);
  return found.sort((a, b) => (a.rule + a.key + a.fingerprint < b.rule + b.key + b.fingerprint ? -1 : 1));
}

/** Stores the current findings. The file has no dates or line numbers, so it only changes when the findings do. */
export function writeBaseline(root, map) {
  const items = currentFindings(map).map(({ fingerprint, key, rule, module, symbol, size }) => ({ fingerprint, key, rule, module, symbol, size }));
  writeStore(root, FILE, `${JSON.stringify({ schema: 1, items }, null, 1)}\n`);
  return items.length;
}

function readBaseline(root, file) {
  const data = JSON.parse(readInput(root, file).text);
  if (!validBaseline(data)) throw new Error(`${file} is not a schema 1 baseline.`);
  return data.items;
}

const tally = (items) => {
  const counts = {};
  for (const { module, rule } of items) counts[module] = { ...counts[module], [rule]: (counts[module]?.[rule] ?? 0) + 1 };
  return counts;
};

/**
 * @returns {{ok: boolean, new: object[], worse: object[], over: object[], counts: object}}
 *   `new`: findings the baseline does not know; `worse`: a baseline finding the change touched whose symbol grew;
 *   `over`: a module with more findings of a rule than the baseline; `counts`: { module: { rule: [baseline, now] } }.
 */
export function checkBaseline(root, map, file) {
  const base = readBaseline(root, file);
  const now = currentFindings(map);
  const known = new Set(base.map((b) => b.fingerprint));
  const touched = new Map(base.filter((b) => !now.some((n) => n.fingerprint === b.fingerprint)).map((b) => [b.key, b]));
  const fresh = [];
  const worse = [];
  for (const item of now.filter((n) => !known.has(n.fingerprint))) {
    const before = touched.get(item.key);
    touched.delete(item.key);
    if (!before) fresh.push(item);
    else if (item.size > before.size) worse.push({ ...item, was: before.size });
  }
  const [was, is] = [tally(base), tally(now)];
  const counts = {};
  const over = [];
  for (const module of new Set([...Object.keys(was), ...Object.keys(is)])) {
    for (const rule of new Set([...Object.keys(was[module] ?? {}), ...Object.keys(is[module] ?? {})])) {
      const pair = [was[module]?.[rule] ?? 0, is[module]?.[rule] ?? 0];
      counts[module] = { ...counts[module], [rule]: pair };
      if (pair[1] > pair[0]) over.push({ module, rule, baseline: pair[0], now: pair[1] });
    }
  }
  return { ok: !fresh.length && !worse.length && !over.length, new: fresh, worse, over, counts };
}

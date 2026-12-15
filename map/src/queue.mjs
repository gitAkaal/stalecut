import { analyseModules } from "./module-graph.mjs";
import { isTopLevel } from "./resolve.mjs";
import { cardText, makeCard } from "./card.mjs";

const ORDER = { certain: 0, likely: 1, ask: 2 };
const TWIN_MIN_LINES = 6;
const TWIN_KINDS = new Set(["function", "method", "class"]);
const CHARS_PER_TOKEN = 4;

const inFolder = (dir, file) => !dir || file.startsWith(`${dir}/`);

/** Every symbol that is not used, with its verdict, narrowed by `files` (paths), `module` (a module id) and `dir` (a folder). Sorted: certain, likely, ask. */
export function unused(map, { files, module, dir } = {}) {
  const fileModule = new Map(map.files.map((f) => [f.path, f.module]));
  const symbols = new Map(map.symbols.map((s) => [s.id, s]));
  return map.verdicts
    .filter((v) => v.level !== "used")
    .map((v) => ({ ...v, file: symbols.get(v.symbol).file, span: symbols.get(v.symbol).span }))
    .filter((v) => (!files || files.includes(v.file)) && (!module || fileModule.get(v.file) === module) && inFolder(dir, v.file))
    .sort((a, b) => ORDER[a.level] - ORDER[b.level] || a.file.localeCompare(b.file) || a.span[0] - b.span[0]);
}

// Rule 1 (parallel paths) candidates, listed last: long functions or classes with the same normalised body,
// or the same top-level name in different files.
export function twinPairs(map) {
  const groups = new Map();
  const add = (key, s) => groups.set(key, [...(groups.get(key) ?? []), s]);
  for (const s of map.symbols.filter((x) => TWIN_KINDS.has(x.kind) && x.span[1] - x.span[0] + 1 >= TWIN_MIN_LINES)) {
    add(`body:${s.fingerprint}`, s);
    if (isTopLevel(s)) add(`name:${s.kind}:${s.name}`, s);
  }
  const pairs = new Map();
  for (const [first, ...rest] of [...groups.values()].filter((g) => g.length > 1)) {
    for (const other of rest) pairs.set(`${first.id}\0${other.id}`, [first, other]);
  }
  return [...pairs.values()];
}

// Leaf modules first: nothing depends on them, so a wrong deletion cannot break another module.
const leafRank = (map) => {
  const leaves = new Set(analyseModules(map.modules).leaves);
  const moduleOf = new Map(map.files.map((f) => [f.path, f.module]));
  return (file) => (leaves.has(moduleOf.get(file)) ? 0 : 1);
};
const groupOf = (v) => ({ certain: v.covered === true ? 2 : 1, likely: 3, ask: 4 })[v.level];

/**
 * The sweep queue under a token budget (about 4 characters a token). Order: certain items a tool corroborates
 * (only listed, no card), certain not covered by tests, certain covered, likely, ask, then rule-1 twin pairs. Inside each group, leaf modules come first.
 * `dir` keeps to one folder; symbols in `settled` (already decided) are left out.
 * @returns {{budget: number, tokens: number, listed: object[], cards: object[], remaining: number}}
 */
export function cardQueue(root, map, budget, { dir = null, settled = new Set() } = {}) {
  const byId = new Map(map.symbols.map((s) => [s.id, s]));
  const rank = leafRank(map);
  const items = unused(map, { dir }).filter((v) => !settled.has(v.symbol)).map((v) => ({ ...v, group: groupOf(v) }));
  const listed = items.filter((v) => v.level === "certain" && v.tools.length).map(({ symbol, file, tools }) => ({ symbol, file, tools }));
  const queue = items.filter((v) => !(v.level === "certain" && v.tools.length)).sort((a, b) => a.group - b.group || rank(a.file) - rank(b.file))
    .map((v) => [byId.get(v.symbol)]);
  queue.push(...twinPairs(map).filter((pair) => pair.some((s) => inFolder(dir, s.file)) && !settled.has(pair[0].id)));
  const cards = [];
  let tokens = 0;
  for (const symbols of queue) {
    const made = symbols.map((s) => makeCard(root, map, s));
    const cost = made.reduce((n, c) => n + Math.ceil(cardText(c).length / CHARS_PER_TOKEN), 0);
    if (tokens + cost > budget) break;
    tokens += cost;
    cards.push(made.length > 1 ? { twins: made } : made[0]);
  }
  return { budget, tokens, listed, cards, remaining: queue.length - cards.length };
}

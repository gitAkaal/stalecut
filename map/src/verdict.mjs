/**
 * Gives every symbol one verdict (docs/reference-map.md):
 *  - used: a resolved code ref from live code, or proof that a framework or template uses it (a hidden reference of a kind in PROOF, exact and to this symbol).
 *  - ask: an unbound same-name ref or an inferred/ambiguous edge from live code, a root, a hidden reference
 *    that is not a plain string, a computed-name match, a file with syntax errors, a skipped file in scope, security code.
 *  - likely: nothing above, but a string or config value equals the name, or the symbol is public (code outside the project may use it).
 *  - certain: nothing above, and private. Names bind only inside one language family.
 * Code is live when it is reachable from something that stays (any symbol that is not certain on its own, or
 * file-level code). A ref from dead code does not keep a symbol alive, so a dead chain or a dead cycle is certain
 * as a whole. Anything that stays is a source of liveness, so this never turns a kept symbol's callee into certain.
 */
import { IMPORT, RESOLVED } from "./generation.mjs";
import { LANGS } from "./langs.mjs";

export const FAMILY = { kotlin: "jvm", java: "jvm", typescript: "js", tsx: "js", javascript: "js", python: "py", go: "go" };
const FAMILIES = [...new Set(Object.values(FAMILY))];
const SECURITY = /auth|crypt|passw|secret|token|credential|permission|session|login|csrf|sanitiz|jwt|signature|keystore|certificate|cipher|hmac/i;
const STRING_VIA = new Set(["string", "config", "i18n"]);
const SHOWN = 3;
// Hidden references that prove a use, with the reason shown. A template names a property, so it proves only a name that one symbol bears.
const PROOF = { framework: (h) => h.note, template: () => "read as a property by a template" };

// The families of the rule packs that read a config file, or null when they are not known (then the file may name anything).
const familiesOf = (codes) => {
  const found = LANGS.filter((l) => codes?.includes(l.code)).map((l) => FAMILY[l.name]);
  return found.length ? new Set(found) : null;
};

const place = (r) => `${r.file}:${r.line}`;
const listed = (places, total) => places.slice(0, SHOWN).join(", ") + (total > SHOWN ? `, +${total - SHOWN} more` : "");
const push = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);

// `keys` (the group of each item, -1 for none) as lists: group g is order[start[g] .. start[g + 1]), items in their original order.
function groupBy(keys, groups) {
  const start = new Int32Array(groups + 1);
  for (const key of keys) if (key >= 0) start[key + 1]++;
  for (let g = 0; g < groups; g++) start[g + 1] += start[g];
  const order = new Int32Array(start[groups]);
  const next = start.slice(0, groups);
  keys.forEach((key, item) => {
    if (key >= 0) order[next[key]++] = item;
  });
  return (g) => order.subarray(start[g], start[g + 1]);
}

/**
 * The refs as columns of numbers (generation.mjs), so the walk touches numbers, not objects. Symbol i is symbols[i], ref k is
 * column row k. A name is one number for every symbol and ref of a language family (`key`).
 * An import without a `from` is live only if no other ref of its file mentions the name: `pair` numbers those (file, name) pairs, `mentioned` marks them.
 */
function makeGraph({ files, symbols, symbolFile, refs, names }) {
  const familyOf = files.map((f) => FAMILIES.indexOf(FAMILY[f.lang]));
  const nameNo = new Map(names.map((name, i) => [name, i]));
  const symbolName = Int32Array.from(symbols, (s) => nameNo.get(s.name) ?? nameNo.set(s.name, nameNo.size).get(s.name));
  const keys = FAMILIES.map(() => new Int32Array(nameNo.size).fill(-1));
  let keyCount = 0;
  const keyOf = (family, name) => (keys[family][name] >= 0 ? keys[family][name] : (keys[family][name] = keyCount++));
  const g = { from: refs.from, to: refs.to, resolution: refs.resolution, key: new Int32Array(refs.count), pair: new Int32Array(refs.count).fill(-1) };
  const pairs = new Map();
  for (let k = 0; k < refs.count; k++) {
    g.key[k] = refs.to[k] < 0 ? keyOf(familyOf[refs.file[k]], refs.name[k]) : -1;
    if (refs.kind[k] !== IMPORT || refs.from[k] >= 0) continue;
    const pair = refs.file[k] * nameNo.size + refs.name[k];
    g.pair[k] = pairs.get(pair) ?? pairs.set(pair, pairs.size).get(pair);
  }
  g.mentioned = new Uint8Array(pairs.size);
  if (pairs.size) {
    for (let k = 0; k < refs.count; k++) {
      const pair = refs.kind[k] === IMPORT ? undefined : pairs.get(refs.file[k] * nameNo.size + refs.name[k]);
      if (pair !== undefined) g.mentioned[pair] = 1;
    }
  }
  g.keyOfSymbol = Int32Array.from(symbols, (_, i) => keyOf(familyOf[symbolFile[i]], symbolName[i]));
  g.total = symbols.length;
  g.refsFrom = groupBy(g.from, g.total);
  g.refsTo = groupBy(g.to, g.total);
  g.refsNamed = groupBy(g.key, keyCount);
  g.symbolsNamed = groupBy(g.keyOfSymbol, keyCount);
  g.names = keyCount;
  return g;
}

// What the verdicts need besides the graph: hidden references by symbol and by name, security findings, skipped files.
function makeContext({ files, hidden, findings }) {
  const ctx = { hiddenTo: new Map(), hiddenName: new Map(), security: new Map(), unreadable: hidden.filter((h) => h.match === "unreadable").map((h) => ({ ...h, families: familiesOf(h.langs) })) };
  for (const h of hidden.filter((x) => x.match !== "unreadable")) push(h.to ? ctx.hiddenTo : ctx.hiddenName, h.to ?? h.name, h);
  for (const f of findings.filter((x) => x.kind === "security" && x.symbol)) push(ctx.security, f.symbol, f);
  ctx.skipped = files.filter((f) => f.status.startsWith("skipped")).map((f) => ({ family: FAMILY[f.lang], module: f.module }));
  return ctx;
}

const hiddenOf = (s, ctx) => [...(ctx.hiddenTo.get(s.id) ?? []), ...(ctx.hiddenName.get(s.name) ?? [])];

// What keeps a symbol from "certain" on its own, whatever the refs say: { ask: [reason], likely: [reason], used: [reason] }.
function intrinsic(s, file, ctx) {
  const ask = s.roots.map((r) => `root: ${r}`);
  const likely = s.visibility === "public" ? ["public API: code outside the project may use it"] : [];
  if (file.status === "errors") ask.push("file has syntax errors");
  if (ctx.skipped.some((k) => k.family === FAMILY[file.lang] && (k.module === file.module || k.module === null || file.module === null))) ask.push("a skipped file of this language and module may reference it");
  const refused = ctx.unreadable.filter((u) => !u.families || u.families.has(FAMILY[file.lang]));
  if (refused.length) ask.push(`a config file the parser refused may name it: ${refused.map(place).join(", ")}`);
  if (SECURITY.test(`${s.name} ${s.file}`)) ask.push("security code");
  for (const f of ctx.security.get(s.id) ?? []) ask.push(`security finding: ${f.tool} ${f.rule} ${f.file}:${f.line}`);
  const used = [];
  for (const h of hiddenOf(s, ctx)) {
    const reason = `${h.via} ${place(h)}`;
    const proof = h.match === "exact" && h.to === s.id ? PROOF[h.via]?.(h) : null;
    if (proof) used.push(`${proof} ${place(h)}`);
    else if (h.match === "pattern") ask.push(`computed name matches: ${reason}`);
    else (STRING_VIA.has(h.via) ? likely : ask).push(`named by ${reason}`);
  }
  return { ask, likely, used };
}

// An import is live only if nothing else in its file mentions the name; otherwise the mentions decide.
const fromLive = (g, live, k) => (g.from[k] >= 0 ? live[g.from[k]] === 1 : g.pair[k] < 0 || !g.mentioned[g.pair[k]]);

// Which symbols are live: reachable from what stays on its own, or from a ref outside any symbol. A same-name ref keeps every symbol of that name (in its family) alive.
function liveSet(g, own) {
  const live = new Uint8Array(g.total);
  const stack = new Int32Array(g.total);
  let top = 0;
  const mark = (i) => {
    if (live[i]) return;
    live[i] = 1;
    stack[top++] = i;
  };
  own.forEach((o, i) => o.ask.length + o.likely.length + o.used.length && mark(i));
  const reached = new Uint8Array(g.names);
  const reach = (k) => {
    if (g.to[k] >= 0) return mark(g.to[k]);
    if (reached[g.key[k]]) return;
    reached[g.key[k]] = 1;
    g.symbolsNamed(g.key[k]).forEach(mark);
  };
  for (let k = 0; k < g.from.length; k++) if (g.from[k] < 0 && fromLive(g, live, k)) reach(k);
  while (top) g.refsFrom(stack[--top]).forEach(reach);
  return live;
}

// How many of `refs` pass `test`, and the first SHOWN of them.
function tally(refs, test) {
  const first = [];
  let total = 0;
  for (const k of refs) {
    if (!test(k)) continue;
    total++;
    if (first.length < SHOWN) first.push(k);
  }
  return { total, first };
}

// The same-name refs of a name, all and the live ones; every symbol of that name shares them, so they are sorted out once.
function sharedNameRefs(g, live) {
  const memo = new Map();
  return (key) => memo.get(key) ?? memo.set(key, { all: tally(g.refsNamed(key), () => true), live: tally(g.refsNamed(key), (k) => fromLive(g, live, k)) }).get(key);
}

function verdictOf(s, i, view) {
  const { g, live, own, named, refPlace } = view;
  const verdict = (level, reasons) => ({ symbol: s.id, level, reasons, tools: [], covered: null });
  const to = g.refsTo(i);
  const resolved = to.find((k) => g.resolution[k] === RESOLVED && fromLive(g, live, k));
  if (resolved !== undefined) return verdict("used", [`resolved ref ${refPlace(resolved)}`]);
  if (own.used.length) return verdict("used", own.used);
  const same = named(g.keyOfSymbol[i]);
  const mine = tally(to, (k) => fromLive(g, live, k));
  const liveCount = mine.total + same.live.total;
  const refsOf = (...lists) => lists.flatMap((list) => list.first).map(refPlace);
  if (liveCount) return verdict("ask", [`${liveCount} ref(s) not bound to this symbol (same name or uncertain edge): ${listed(refsOf(mine, same.live), liveCount)}`]);
  const all = tally(to, () => true);
  const deadCount = all.total + same.all.total;
  const dead = deadCount ? [`referenced only from dead code: ${listed(refsOf(all, same.all), deadCount)}`] : [];
  if (own.ask.length) return verdict("ask", [...own.ask, ...dead]);
  if (own.likely.length) return verdict("likely", [...own.likely, ...dead]);
  return verdict("certain", dead.length ? dead : ["no references"]);
}

/**
 * @param {{files: object[], symbols: object[], symbolFile: Int32Array, refs: object, names: string[], hidden: object[], findings: object[]}} view
 *   the file records, symbols, ref columns and name table of a generation, with the hidden references and tool findings
 * @returns {object[]} one verdict per symbol (schema `verdicts`), tools and coverage empty.
 */
export function computeVerdicts(view) {
  const { files, symbols, symbolFile, refs } = view;
  const g = makeGraph(view);
  const ctx = makeContext(view);
  const own = symbols.map((s, i) => intrinsic(s, files[symbolFile[i]], ctx));
  const live = liveSet(g, own);
  const named = sharedNameRefs(g, live);
  const refPlace = (k) => `${files[refs.file[k]].path}:${refs.line[k]}`;
  return symbols.map((s, i) => verdictOf(s, i, { g, live, own: own[i], named, refPlace }));
}

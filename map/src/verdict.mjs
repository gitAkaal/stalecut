/**
 * Gives every symbol one verdict (docs/reference-map.md):
 *  - used: a resolved code ref from live code.
 *  - ask: an unbound same-name ref or an inferred/ambiguous edge from live code, a root, a hidden reference
 *    that is not a plain string, a computed-name match, a file with syntax errors, a skipped file in scope, security code.
 *  - likely: nothing above, but a string or config value equals the name, or the symbol is public (code outside the project may use it).
 *  - certain: nothing above, and private. Names bind only inside one language family.
 * Code is live when it is reachable from something that stays (any symbol that is not certain on its own, or
 * file-level code). A ref from dead code does not keep a symbol alive, so a dead chain or a dead cycle is certain
 * as a whole. Anything that stays is a source of liveness, so this never turns a kept symbol's callee into certain.
 */
export const FAMILY = { kotlin: "jvm", java: "jvm", typescript: "js", tsx: "js", javascript: "js", python: "py", go: "go" };
const FAMILIES = [...new Set(Object.values(FAMILY))];
const SECURITY = /auth|crypt|passw|secret|token|credential|permission|session|login|csrf|sanitiz|jwt|signature|keystore|certificate|cipher|hmac/i;
const STRING_VIA = new Set(["string", "config", "i18n"]);
const SHOWN = 3;

const place = (r) => `${r.file}:${r.line}`;
const listed = (refs, total) => refs.slice(0, SHOWN).map(place).join(", ") + (total > SHOWN ? `, +${total - SHOWN} more` : "");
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
 * The refs as columns, so the walk touches numbers, not objects. Symbol i is map.symbols[i], ref k is map.refs[k].
 * A name is one number for every symbol and ref of a language family. A symbol id that a ref names but no symbol bears gets a number too.
 * An import without a `from` is live only if no other ref of its file mentions the name: `pair` numbers those (file, name) pairs, `mentioned` marks them.
 */
function makeGraph(map) {
  const fileNo = new Map(map.files.map((f, i) => [f.path, i]));
  const familyOf = map.files.map((f) => FAMILIES.indexOf(FAMILY[f.lang]));
  const names = FAMILIES.map(() => new Map());
  let nameCount = 0;
  const nameNo = (family, name) => names[family].get(name) ?? names[family].set(name, nameCount++).get(name);
  const ids = new Map(map.symbols.map((s, i) => [s.id, i]));
  const idNo = (id) => (id ? ids.get(id) ?? ids.set(id, ids.size).get(id) : -1);
  const count = map.refs.length;
  const g = { from: new Int32Array(count), to: new Int32Array(count), key: new Int32Array(count), pair: new Int32Array(count).fill(-1), resolved: new Uint8Array(count) };
  const pairs = [];
  const onFile = new Int32Array(count);
  let pairCount = 0;
  map.refs.forEach((r, k) => {
    onFile[k] = fileNo.get(r.file);
    g.from[k] = idNo(r.from);
    g.to[k] = idNo(r.to);
    g.key[k] = g.to[k] < 0 ? nameNo(familyOf[onFile[k]], r.name) : -1;
    g.resolved[k] = r.resolution === "resolved" ? 1 : 0;
    if (r.kind !== "import" || g.from[k] >= 0) return;
    const byName = (pairs[onFile[k]] ??= new Map());
    g.pair[k] = byName.get(r.name) ?? byName.set(r.name, pairCount++).get(r.name);
  });
  g.mentioned = new Uint8Array(pairCount);
  map.refs.forEach((r, k) => {
    const pair = r.kind === "import" ? undefined : pairs[onFile[k]]?.get(r.name);
    if (pair !== undefined) g.mentioned[pair] = 1;
  });
  g.keyOfSymbol = Int32Array.from(map.symbols, (s) => nameNo(familyOf[fileNo.get(s.file)], s.name));
  g.total = ids.size;
  g.refsFrom = groupBy(g.from, g.total);
  g.refsTo = groupBy(g.to, g.total);
  g.refsNamed = groupBy(g.key, nameCount);
  g.symbolsNamed = groupBy(g.keyOfSymbol, nameCount);
  g.names = nameCount;
  return g;
}

// What the verdicts need besides the graph: file records, hidden references by symbol and by name, security findings, skipped files.
function makeContext(map) {
  const ctx = { status: new Map(map.files.map((f) => [f.path, f])), hiddenTo: new Map(), hiddenName: new Map(), security: new Map() };
  for (const h of map.hidden) push(h.to ? ctx.hiddenTo : ctx.hiddenName, h.to ?? h.name, h);
  for (const f of map.findings.filter((x) => x.kind === "security" && x.symbol)) push(ctx.security, f.symbol, f);
  ctx.skipped = map.files.filter((f) => f.status.startsWith("skipped")).map((f) => ({ family: FAMILY[f.lang], module: f.module }));
  return ctx;
}

const hiddenOf = (s, ctx) => [...(ctx.hiddenTo.get(s.id) ?? []), ...(ctx.hiddenName.get(s.name) ?? [])];

// What keeps a symbol from "certain" on its own, whatever the refs say: { ask: [reason], likely: [reason] }.
function intrinsic(s, ctx) {
  const file = ctx.status.get(s.file);
  const ask = s.roots.map((r) => `root: ${r}`);
  const likely = s.visibility === "public" ? ["public API: code outside the project may use it"] : [];
  if (file.status === "errors") ask.push("file has syntax errors");
  if (ctx.skipped.some((k) => k.family === FAMILY[file.lang] && (k.module === file.module || k.module === null || file.module === null))) ask.push("a skipped file of this language and module may reference it");
  if (SECURITY.test(`${s.name} ${s.file}`)) ask.push("security code");
  for (const f of ctx.security.get(s.id) ?? []) ask.push(`security finding: ${f.tool} ${f.rule} ${f.file}:${f.line}`);
  for (const h of hiddenOf(s, ctx)) {
    const reason = `${h.via} ${place(h)}`;
    if (h.match === "pattern") ask.push(`computed name matches: ${reason}`);
    else (STRING_VIA.has(h.via) ? likely : ask).push(`named by ${reason}`);
  }
  return { ask, likely };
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
  own.forEach((o, i) => o.ask.length + o.likely.length && mark(i));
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
  const { map, g, live, own, named } = view;
  const verdict = (level, reasons) => ({ symbol: s.id, level, reasons, tools: [], covered: null });
  const to = g.refsTo(i);
  const resolved = to.find((k) => g.resolved[k] && fromLive(g, live, k));
  if (resolved !== undefined) return verdict("used", [`resolved ref ${place(map.refs[resolved])}`]);
  const same = named(g.keyOfSymbol[i]);
  const mine = tally(to, (k) => fromLive(g, live, k));
  const liveCount = mine.total + same.live.total;
  const refsOf = (...lists) => lists.flatMap((list) => list.first).map((k) => map.refs[k]);
  if (liveCount) return verdict("ask", [`${liveCount} ref(s) not bound to this symbol (same name or uncertain edge): ${listed(refsOf(mine, same.live), liveCount)}`]);
  const all = tally(to, () => true);
  const deadCount = all.total + same.all.total;
  const dead = deadCount ? [`referenced only from dead code: ${listed(refsOf(all, same.all), deadCount)}`] : [];
  if (own.ask.length) return verdict("ask", [...own.ask, ...dead]);
  if (own.likely.length) return verdict("likely", [...own.likely, ...dead]);
  return verdict("certain", dead.length ? dead : ["no references"]);
}

/** @returns {object[]} one verdict per symbol of the map (schema `verdicts`), tools and coverage empty. */
export function computeVerdicts(map) {
  const g = makeGraph(map);
  const ctx = makeContext(map);
  const own = map.symbols.map((s) => intrinsic(s, ctx));
  const live = liveSet(g, own);
  const named = sharedNameRefs(g, live);
  return map.symbols.map((s, i) => verdictOf(s, i, { map, g, live, own: own[i], named }));
}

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
const SECURITY = /auth|crypt|passw|secret|token|credential|permission|session|login|csrf|sanitiz|jwt|signature|keystore|certificate|cipher|hmac/i;
const STRING_VIA = new Set(["string", "config", "i18n"]);
const SHOWN = 3;

const familyOf = (ctx, file) => FAMILY[ctx.status.get(file).lang];
const nameKey = (family, name) => `${family}\0${name}`;
const place = (r) => `${r.file}:${r.line}`;
const listed = (refs, total) => refs.slice(0, SHOWN).map(place).join(", ") + (total > SHOWN ? `, +${total - SHOWN} more` : "");
const push = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);

function makeContext(map) {
  const ctx = { status: new Map(map.files.map((f) => [f.path, f])), byName: new Map(), byId: new Map(map.symbols.map((s) => [s.id, s])), refsFrom: new Map(), refsTo: new Map(), nameRefs: new Map(), hiddenTo: new Map(), hiddenName: new Map(), security: new Map(), usedIn: new Set() };
  for (const s of map.symbols) push(ctx.byName, nameKey(familyOf(ctx, s.file), s.name), s);
  for (const r of map.refs) {
    if (r.from) push(ctx.refsFrom, r.from, r);
    if (r.to) push(ctx.refsTo, r.to, r);
    else push(ctx.nameRefs, nameKey(familyOf(ctx, r.file), r.name), r);
    if (r.kind !== "import") ctx.usedIn.add(`${r.file}\0${r.name}`);
  }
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

const staysOnItsOwn = ({ ask, likely }) => ask.length + likely.length > 0;

// An import is live only if nothing else in its file mentions the name; otherwise the mentions decide.
const fromLive = (r, live, ctx) => (r.from ? live.has(r.from) : r.kind !== "import" || !ctx.usedIn.has(`${r.file}\0${r.name}`));

function liveSet(map, ctx, own) {
  const live = new Set();
  const queue = [];
  const mark = (id) => {
    if (live.has(id)) return;
    live.add(id);
    queue.push(id);
  };
  map.symbols.filter((s) => staysOnItsOwn(own.get(s.id))).forEach((s) => mark(s.id));
  // A same-name ref keeps every symbol of that name (in its language family) alive; once per name is enough.
  const reached = new Set();
  const reach = (r) => {
    if (r.to) return mark(r.to);
    const key = nameKey(familyOf(ctx, r.file), r.name);
    if (!reached.has(key)) ctx.byName.get(key)?.forEach((s) => mark(s.id));
    reached.add(key);
  };
  map.refs.filter((r) => !r.from && fromLive(r, live, ctx)).forEach(reach);
  while (queue.length) ctx.refsFrom.get(queue.pop())?.forEach(reach);
  return live;
}

// The same-name refs of a name, and the live ones among them; every symbol of that name shares them, so they are sorted out once.
function sharedNameRefs(ctx, live) {
  const memo = new Map();
  return (s) => {
    const key = nameKey(familyOf(ctx, s.file), s.name);
    if (!memo.has(key)) {
      const all = ctx.nameRefs.get(key) ?? [];
      memo.set(key, { all, live: all.filter((r) => fromLive(r, live, ctx)) });
    }
    return memo.get(key);
  };
}

function verdictOf(s, ctx, own, live, named) {
  const mine = ctx.refsTo.get(s.id) ?? [];
  const same = named(s);
  const liveMine = mine.filter((r) => fromLive(r, live, ctx));
  const verdict = (level, reasons) => ({ symbol: s.id, level, reasons, tools: [], covered: null });
  const resolved = liveMine.find((r) => r.resolution === "resolved");
  if (resolved) return verdict("used", [`resolved ref ${place(resolved)}`]);
  if (liveMine.length + same.live.length) return verdict("ask", [`${liveMine.length + same.live.length} ref(s) not bound to this symbol (same name or uncertain edge): ${listed([...liveMine, ...same.live.slice(0, SHOWN)], liveMine.length + same.live.length)}`]);
  const dead = mine.length + same.all.length ? [`referenced only from dead code: ${listed([...mine, ...same.all.slice(0, SHOWN)], mine.length + same.all.length)}`] : [];
  if (own.ask.length) return verdict("ask", [...own.ask, ...dead]);
  if (own.likely.length) return verdict("likely", [...own.likely, ...dead]);
  return verdict("certain", dead.length ? dead : ["no references"]);
}

/** @returns {object[]} one verdict per symbol of the map (schema `verdicts`), tools and coverage empty. */
export function computeVerdicts(map) {
  const ctx = makeContext(map);
  const own = new Map(map.symbols.map((s) => [s.id, intrinsic(s, ctx)]));
  const live = liveSet(map, ctx, own);
  const named = sharedNameRefs(ctx, live);
  return map.symbols.map((s) => verdictOf(s, ctx, own.get(s.id), live, named));
}

import { posix } from "node:path";
import { isTopLevel, stemOf } from "../resolve.mjs";
import { globToRegExp } from "./rules.mjs";

const OUTPUT_DIRS = new Set(["dist", "build", "lib", "out", "esm", "cjs", "es"]);
const MAX_PATTERN_HITS = 5000;
const cap = (name) => name[0].toUpperCase() + name.slice(1);

// ProGuard style: `*` stops at a dot, `**` does not, `?` is one character.
function dottedRegExp(pattern) {
  const escape = (text) => text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const parts = [...pattern.matchAll(/\*\*|\*|\?|[^*?]+/g)].map(([t]) => ({ "**": ".*", "*": "[^.]*", "?": "[^.]" })[t] ?? escape(t));
  return new RegExp(`^${parts.join("")}$`);
}

// The dotted name other files use for a symbol: package (Kotlin, Java) or module path, then the qualified name.
function fqnsOf(symbol, namespace) {
  const [code, rest] = [symbol.id.slice(0, symbol.id.indexOf(":")), symbol.id.split("#")[1].replace(/~\d+$/, "")];
  const base = code === "kt" || code === "java" ? namespace : stemOf(symbol.file).replace(/\/__init__$/, "").split("/").join(".");
  const dotted = [base, rest].filter(Boolean).join(".");
  return rest.includes(".") ? [dotted, [base, rest.replaceAll(".", "$")].filter(Boolean).join(".")] : [dotted];
}

const lazy = (make) => {
  let value;
  return () => (value ??= make());
};
const add = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);

/**
 * What binding looks up, indexed on first use: a run that binds nothing (no config file, no string worth binding)
 * never pays for the indexes. `parsed` is the parsed source files, in order.
 */
export function makeBinderWorld(parsed) {
  const byFile = new Map(parsed.map((f) => [f.path, f]));
  const symbols = lazy(() => parsed.flatMap((f) => f.extracted.symbols));
  const byId = lazy(() => new Map(symbols().map((s) => [s.id, s])));
  const byName = lazy(() => {
    const names = new Map();
    for (const s of symbols()) add(names, s.name, s.id);
    return names;
  });
  const fqns = lazy(() => {
    const list = [];
    const last = new Map();
    for (const symbol of symbols()) {
      for (const fqn of fqnsOf(symbol, byFile.get(symbol.file).extracted.namespace)) {
        list.push([fqn, symbol.id]);
        add(last, fqn.slice(fqn.lastIndexOf(".") + 1), [fqn, symbol.id]);
      }
    }
    return { list, last };
  });
  const stems = lazy(() => {
    const whole = new Map();
    const suffix = new Map();
    for (const { path } of parsed) {
      add(whole, stemOf(path), path);
      const parts = stemOf(path).split("/");
      for (let i = 0; i < parts.length; i++) add(suffix, parts.slice(i).join("/"), path);
    }
    return { whole, suffix };
  });
  const order = lazy(() => new Map(parsed.map((f, i) => [f.path, i])));
  return { byFile, byId, byName, fqns, stems, order, topOf: (path) => (byFile.get(path)?.extracted.symbols ?? []).filter(isTopLevel) };
}

const hitsFor = (world, ids, match) => ids.map((to) => ({ to, name: world.byId().get(to).name, match }));

function nameHit(world, record, name) {
  record(`N:${name}`);
  const ids = world.byName().get(name);
  return ids ? [{ to: ids.length === 1 ? ids[0] : null, name, match: "exact" }] : [];
}

function topHits(world, record, paths, match) {
  return hitsFor(world, paths.flatMap((p) => (record(`A:${p}`), world.topOf(p).map((s) => s.id))), match);
}

// A class or function by its dotted name (`a.b.Foo`, `.Foo` relative to the package, `pkg.mod:func`, `Outer$Inner`), else by simple name.
function fqnHits(world, record, raw) {
  const value = raw.replace(/^\./, "").replace(/\(.*$|[#]\w*$|::\w*$/, "").replace(/[:$]/g, ".");
  const { list, last: byLast } = world.fqns();
  if (/[*?]/.test(value)) {
    record("*");
    const test = dottedRegExp(value);
    return hitsFor(world, list.filter(([name]) => test.test(name)).slice(0, MAX_PATTERN_HITS).map(([, id]) => id), "pattern");
  }
  const last = value.slice(value.lastIndexOf(".") + 1);
  record(`N:${last}`);
  const exact = value.includes(".") ? (byLast.get(last) ?? []).filter(([name]) => name === value || name.endsWith(`.${value}`)).map(([, id]) => id) : [];
  return exact.length ? hitsFor(world, exact, "exact") : nameHit(world, record, last);
}

// Source files a path or glob names (relative to `from`, with or without the build-output folder and extension).
function filesFor(world, record, raw, from) {
  const value = stemOf(raw.replace(/^(classpath\*?:|file:)/, "")).replace(/\/index$/, "");
  const relative = value.startsWith(".") ? posix.join(posix.dirname(from), value) : value.replace(/^\/+/, "");
  const first = relative.split("/");
  const wanted = [relative, OUTPUT_DIRS.has(first[0]) ? first.slice(1).join("/") : null].filter(Boolean);
  const { whole, suffix } = world.stems();
  if (/[*?]/.test(relative)) {
    record("*");
    const tests = wanted.map((w) => globToRegExp(`**/${w}`));
    return { files: [...whole.entries()].filter(([stem]) => tests.some((t) => t.test(stem))).flatMap(([, paths]) => paths), match: "pattern" };
  }
  return { files: wanted.flatMap((w) => (record(`S:${w}`), suffix.get(w) ?? [])), match: "exact" };
}

// The symbols inside the hit symbols (`a.b.m` inside `a.b`), in project order: they sit in the hit's own file, so only those files are read.
function membersOf(world, record, hits, members) {
  const inside = (id) => hits.some((h) => h.to && id.startsWith(`${h.to}.`));
  const files = [...new Set(hits.filter((h) => h.to).map((h) => (record(`M:${h.to}`), world.byId().get(h.to).file)))].sort((a, b) => world.order().get(a) - world.order().get(b));
  return files.flatMap((file) => world.byFile.get(file).extracted.symbols).filter((s) => inside(s.id) && (members === true || members.includes(s.name)));
}

/**
 * Binds the values rules find (class names, member names, paths, template properties) to symbols.
 * A hit is { to, name, match }: `to` is the symbol when exactly one bears the name or fits the path, else null,
 * which means every symbol of that name. Only names some symbol bears produce hits. Every read of the project is
 * passed to `record` as a dependency key (`N:name`, `A:path`, `S:stem`, `M:symbol`, `*`; see resolve.mjs).
 */
export function makeBinder(world, record) {
  const names = (list) => list.flatMap((name) => nameHit(world, record, name));
  return {
    topHits: (paths, match) => topHits(world, record, paths, match),
    filesFor: (raw, from) => filesFor(world, record, raw, from),
    /** Hits for one mention found in `from`. */
    bind({ value, kind, members, accessors }, from) {
      if (kind === "name") return nameHit(world, record, value);
      if (kind === "bean") return names([value, cap(value)]);
      if (kind === "property") return names([value, `get${cap(value)}`, `is${cap(value)}`, ...(accessors ? [`set${cap(value)}`] : [])]);
      if (kind === "path") {
        const { files, match } = filesFor(world, record, value, from);
        return topHits(world, record, files, match);
      }
      const hits = fqnHits(world, record, value);
      return members ? [...hits, ...hitsFor(world, membersOf(world, record, hits, members).map((s) => s.id), "exact")] : hits;
    },
    /** A name pattern such as `on*` (a computed name with a known start or end) against every symbol name. */
    glob(pattern) {
      record("*");
      const test = globToRegExp(pattern);
      return hitsFor(world, [...world.byName()].filter(([name]) => test.test(name)).flatMap(([, ids]) => ids).slice(0, MAX_PATTERN_HITS), "pattern");
    },
  };
}

import { posix } from "node:path";
import { isTopLevel } from "../resolve.mjs";
import { globToRegExp } from "./rules.mjs";

const OUTPUT_DIRS = new Set(["dist", "build", "lib", "out", "esm", "cjs", "es"]);
const MAX_PATTERN_HITS = 5000;
const cap = (name) => name[0].toUpperCase() + name.slice(1);
const stemOf = (path) => path.replace(/\.[A-Za-z0-9]+$/, "");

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

/**
 * Binds the values rules find (class names, member names, paths, template properties) to symbols.
 * A hit is { to, name, match }: `to` is the symbol when exactly one bears the name or fits the path, else null,
 * which means every symbol of that name. Only names some symbol bears produce hits.
 */
export function makeBinder(symbols, parsed) {
  const namespace = new Map(parsed.map((f) => [f.path, f.extracted.namespace]));
  const byName = new Map();
  const byLast = new Map();
  const fqnList = [];
  const topOf = new Map();
  const add = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);
  for (const symbol of symbols) {
    add(byName, symbol.name, symbol.id);
    if (isTopLevel(symbol)) add(topOf, symbol.file, symbol);
    for (const fqn of fqnsOf(symbol, namespace.get(symbol.file))) {
      fqnList.push([fqn, symbol.id]);
      add(byLast, fqn.slice(fqn.lastIndexOf(".") + 1), [fqn, symbol.id]);
    }
  }
  const stems = new Map();
  const stemSuffix = new Map();
  for (const { path } of parsed) {
    add(stems, stemOf(path), path);
    const parts = stemOf(path).split("/");
    for (let i = 0; i < parts.length; i++) add(stemSuffix, parts.slice(i).join("/"), path);
  }
  const nameOf = new Map(symbols.map((s) => [s.id, s.name]));

  const nameHit = (name) => (byName.has(name) ? [{ to: byName.get(name).length === 1 ? byName.get(name)[0] : null, name, match: "exact" }] : []);
  const hitsFor = (ids, match) => ids.map((to) => ({ to, name: nameOf.get(to), match }));
  const topHits = (paths, match) => hitsFor(paths.flatMap((p) => (topOf.get(p) ?? []).map((s) => s.id)), match);

  // A class or function by its dotted name (`a.b.Foo`, `.Foo` relative to the package, `pkg.mod:func`, `Outer$Inner`), else by simple name.
  const fqn = (raw) => {
    const value = raw.replace(/^\./, "").replace(/\(.*$|[#]\w*$|::\w*$/, "").replace(/[:$]/g, ".");
    if (/[*?]/.test(value)) {
      const test = dottedRegExp(value);
      return hitsFor(fqnList.filter(([name]) => test.test(name)).slice(0, MAX_PATTERN_HITS).map(([, id]) => id), "pattern");
    }
    const last = value.slice(value.lastIndexOf(".") + 1);
    const exact = value.includes(".") ? (byLast.get(last) ?? []).filter(([name]) => name === value || name.endsWith(`.${value}`)).map(([, id]) => id) : [];
    return exact.length ? hitsFor(exact, "exact") : nameHit(last);
  };

  // Source files a path or glob names (relative to `from`, with or without the build-output folder and extension).
  const filesFor = (raw, from) => {
    let value = stemOf(raw.replace(/^(classpath\*?:|file:)/, "")).replace(/\/index$/, "");
    const relative = value.startsWith(".") ? posix.join(posix.dirname(from), value) : value.replace(/^\/+/, "");
    const first = relative.split("/");
    const wanted = [relative, OUTPUT_DIRS.has(first[0]) ? first.slice(1).join("/") : null].filter(Boolean);
    if (/[*?]/.test(relative)) {
      const tests = wanted.map((w) => globToRegExp(`**/${w}`));
      return { files: [...stems.entries()].filter(([stem]) => tests.some((t) => t.test(stem))).flatMap(([, paths]) => paths), match: "pattern" };
    }
    return { files: wanted.flatMap((w) => stemSuffix.get(w) ?? []), match: "exact" };
  };

  return {
    topHits,
    filesFor,
    /** Hits for one mention found in `from`. */
    bind({ value, kind, members, accessors }, from) {
      if (kind === "name") return nameHit(value);
      if (kind === "bean") return [...nameHit(value), ...nameHit(cap(value))];
      if (kind === "property") return [value, `get${cap(value)}`, `is${cap(value)}`, ...(accessors ? [`set${cap(value)}`] : [])].flatMap(nameHit);
      if (kind === "path") {
        const { files, match } = filesFor(value, from);
        return topHits(files, match);
      }
      const hits = fqn(value);
      if (!members) return hits;
      const inside = (id) => hits.some((h) => h.to && id.startsWith(`${h.to}.`));
      const all = symbols.filter((s) => inside(s.id) && (members === true || members.includes(s.name)));
      return [...hits, ...hitsFor(all.map((s) => s.id), "exact")];
    },
    /** A name pattern such as `on*` (a computed name with a known start or end) against every symbol name. */
    glob(pattern) {
      const test = globToRegExp(pattern);
      return hitsFor([...byName].filter(([name]) => test.test(name)).flatMap(([, ids]) => ids).slice(0, MAX_PATTERN_HITS), "pattern");
    },
  };
}

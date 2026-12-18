import { posix } from "node:path";

/**
 * Binds raw refs to symbols using syntax only:
 *  - resolved: through an import binding, a top-level declaration in the same scope (the file, or the Go package),
 *    or a namespace member such as `fmt.money`, with exactly one candidate.
 *  - name: any other mention of a name that some symbol bears. It counts against every symbol of that name.
 * Mentions of names no symbol bears are dropped. Adapters add `targets(spec, from, index)` (files an import
 * names) and `scopeFiles(file, index)` (files sharing top-level names) to the shape in extract.mjs.
 *
 * A file's refs depend on the rest of the project only through what it reads, and every read is recorded as a key
 * (the dependency keys of docs/reference-map.md): `N:name` a name looked up among the symbols, `A:path` the whole top
 * level of a file, `D:path` a file's default export, `P:path` `Dir:dir` `NS:namespace` `Of:path` the file index, `*` an
 * iteration. When a change to the project touches one of a file's keys, the file is resolved again; otherwise its refs stay.
 */

/** What the project looks like to one file: only the views below are reachable, and each read of them is recorded. */
export function makeWorld(files) {
  const byFile = new Map(files.map((f) => [f.path, f]));
  const tops = new Map();
  let names = null;
  return {
    byFile,
    index: makeIndex(files),
    indexed: new WeakMap(),
    topsOf: (path) => tops.get(path) ?? tops.set(path, groupTopLevel(byFile.get(path).extracted.symbols)).get(path),
    hasName: (name) => (names ??= new Set(files.flatMap((f) => f.extracted.symbols.map((s) => s.name)))).has(name),
  };
}

/** What adapters see of the project: the file paths, directories, and package names of every parsed file. */
export function makeIndex(files) {
  const dirs = new Map();
  const namespaces = new Map();
  const nsOf = new Map();
  const add = (map, key, path) => (map.get(key) ?? map.set(key, []).get(key)).push(path);
  for (const { path, extracted } of files) {
    add(dirs, posix.dirname(path), path);
    if (!extracted.namespace) continue;
    nsOf.set(path, extracted.namespace);
    add(namespaces, extracted.namespace, path);
  }
  return { paths: new Set(files.map((f) => f.path)), dirs, namespaces, nsOf };
}

/** The path without its extension. */
export const stemOf = (path) => path.replace(/\.[A-Za-z0-9]+$/, "");
/** A symbol of a file's top level has no `.` in its qualified name. */
export const isTopLevel = (symbol) => !symbol.id.split("#")[1].includes(".");

function groupTopLevel(symbols) {
  const byName = new Map();
  for (const s of symbols) {
    if (isTopLevel(s)) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
  }
  return byName;
}

// The index the adapters read, with every read recorded. Iterating `dirs` (Go import paths) depends on every directory.
export function recordedIndex(index, record) {
  const view = (map, key) => ({ get: (k) => (record(`${key}:${k}`), map.get(k)), has: (k) => (record(`${key}:${k}`), map.has(k)), keys: () => (record("*"), map.keys()) });
  return { paths: view(index.paths, "P"), dirs: view(index.dirs, "Dir"), namespaces: view(index.namespaces, "NS"), nsOf: view(index.nsOf, "Of") };
}

// The views one file resolves through; `keys` collects what it reads.
function viewOf(world, keys) {
  const record = (key) => keys.add(key);
  return {
    index: recordedIndex(world.index, record),
    hasName: (name) => (record(`N:${name}`), world.hasName(name)),
    // The top-level symbols named `name` in `paths`. A package's file list is one shared array, so its names are indexed once.
    topIn(paths, name) {
      record(`N:${name}`);
      if (!world.indexed.has(paths)) {
        const byName = new Map();
        for (const path of paths) {
          for (const [key, symbols] of world.topsOf(path)) byName.set(key, [...(byName.get(key) ?? []), ...symbols]);
        }
        world.indexed.set(paths, byName);
      }
      return world.indexed.get(paths).get(name) ?? [];
    },
    topLevel: (path) => (record(`A:${path}`), [...world.topsOf(path).values()].flat()),
    defaultExport: (path) => (record(`D:${path}`), world.byFile.get(path).extracted.defaultExport),
  };
}

const SELF_KINDS = new Set(["use", "call"]);
const TYPE_KINDS = new Set(["class", "interface", "enum"]);
const qualifiedOf = (s) => s.id.slice(s.id.indexOf("#") + 1).replace(/~\d+$/, "");
const parentOf = (q) => (q.includes(".") ? q.slice(0, q.lastIndexOf(".")) : "");

/**
 * Java and Kotlin: a bare name or call, or `this.name`, inside a class means a member of that class, or for a bare name of the nearest class around it that
 * has one. A local of the same method with that name (`locals`) takes the name instead, so nothing is bound then.
 * Other symbols of the file with the same name (an outer member, a top-level or extension function, an overload) may be the real callee, so then the by-name ref stays too.
 * @returns {(raw: object) => {own: object[], alone: boolean}} the members of this file a mention may mean, none when it is not one
 */
function memberLookup({ symbols, locals }) {
  const byId = new Map(symbols.map((s) => [s.id, s]));
  const byQualified = new Map();
  for (const s of symbols) byQualified.set(qualifiedOf(s), [...(byQualified.get(qualifiedOf(s)) ?? []), s]);
  const shadowed = new Set(locals);
  const named = new Map();
  for (const s of symbols) named.set(s.name, (named.get(s.name) ?? 0) + 1);
  return (raw) => {
    const from = byId.get(raw.from);
    const viaThis = raw.qualifier === "this";
    const bare = !raw.member || raw.bare;
    const none = { own: [], alone: true };
    if (!from || !SELF_KINDS.has(raw.kind) || !(bare || viaThis) || (bare && shadowed.has(`${raw.from}\0${raw.name}`))) return none;
    let owner = TYPE_KINDS.has(from.kind) ? qualifiedOf(from) : parentOf(qualifiedOf(from));
    for (; owner; owner = viaThis ? "" : parentOf(owner)) {
      const found = byQualified.get(`${owner}.${raw.name}`);
      if (found) return { own: found, alone: found.length === named.get(raw.name) };
    }
    return none;
  };
}

// A unique candidate gives a resolved ref; otherwise the ref stays a same-name mention.
function pickRef(raw, candidates) {
  const unique = candidates.length === 1;
  return [{ from: raw.from, name: raw.name, kind: raw.kind, line: raw.line, to: unique ? candidates[0].id : null, resolution: unique ? "resolved" : "name", target: unique ? candidates[0] : null }];
}

// What one mention of a name refers to, as partial refs.
function mentions(raw, bound, scope, view) {
  const base = { from: raw.from, name: raw.name, kind: raw.kind, line: raw.line };
  const pick = (candidates) => pickRef(raw, candidates);
  if (bound && !bound.name) {
    // namespace import: `ns.x` binds to x; a bare `ns` may reach any of its names; `ns` before a dot needs nothing
    if (raw.member) return pick(view.topIn(bound.files, raw.name));
    return raw.qualifies ? [] : bound.files.flatMap(view.topLevel).map((s) => ({ ...base, name: s.name, to: null, resolution: "name" }));
  }
  if (bound && !raw.member) {
    return [{ ...base, name: bound.name, to: bound.symbol?.id ?? null, resolution: bound.symbol ? "resolved" : "name", target: bound.symbol }];
  }
  return pick(raw.member ? [] : view.topIn(scope, raw.name));
}

// Where an import points: a namespace `{ files }`, or a name `{ files, name, symbol }`.
function bindTarget(binding, file, view) {
  const { adapter } = file.lang;
  const files = adapter.targets(binding.spec, file.path, view.index);
  if (binding.name === "*") return { files };
  const name = binding.name === "default" ? files.map(view.defaultExport).find(Boolean) : binding.name;
  const candidates = name ? view.topIn(files, name) : [];
  const submodule = !candidates.length && binding.alt ? adapter.targets(binding.alt, file.path, view.index) : [];
  if (submodule.length) return { files: submodule };
  return { files, name: name ?? binding.local, symbol: candidates.length === 1 ? candidates[0] : null };
}

/**
 * Binds the refs of one file.
 * @param {{path: string, lang: object, extracted: object}} file
 * @returns {{refs: object[], keys: Set<string>, deps: Set<string>}} the refs, the keys of everything they were read from, and the files their resolved refs point into
 */
export function resolveFile(file, world) {
  const keys = new Set();
  const deps = new Set();
  const view = viewOf(world, keys);
  const refs = [];
  const bindings = new Map();
  const add = ({ target, ...partial }) => {
    const ref = { from: null, to: null, kind: "use", file: file.path, resolution: "name", source: "parser", ...partial };
    const selfRef = ref.to !== null && ref.to === ref.from;
    if (selfRef || !(ref.to || view.hasName(ref.name))) return;
    refs.push(ref);
    if (target) deps.add(target.file);
  };

  for (const binding of file.extracted.bindings) {
    const target = bindTarget(binding, file, view);
    if (binding.local) bindings.set(binding.local, target);
    if (target.name) add({ name: target.name, kind: "import", line: binding.line, to: target.symbol?.id ?? null, resolution: target.symbol ? "resolved" : "name", target: target.symbol });
  }
  const scope = file.lang.adapter.scopeFiles(file.path, view.index);
  const memberOf = file.lang.adapter.selfScope ? memberLookup(file.extracted) : () => ({ own: [], alone: true });
  for (const raw of file.extracted.refs) {
    const { own, alone } = memberOf(raw);
    if (own.length) pickRef(raw, own).forEach(add);
    if (!own.length || !alone) mentions(raw, bindings.get(raw.member ? raw.qualifier : raw.name), scope, view).forEach(add);
  }
  return { refs, keys, deps };
}

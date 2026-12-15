import { posix } from "node:path";

/**
 * Binds raw refs to symbols using syntax only:
 *  - resolved: through an import binding, a top-level declaration in the same scope (the file, or the Go package),
 *    or a namespace member such as `fmt.money`, with exactly one candidate.
 *  - name: any other mention of a name that some symbol bears. It counts against every symbol of that name.
 * Mentions of names no symbol bears are dropped. Adapters add `targets(spec, from, index)` (files an import
 * names) and `scopeFiles(file, index)` (files sharing top-level names) to the shape in extract.mjs.
 * @param {{path: string, lang: object, extracted: object}[]} files
 * @returns {object[]} refs
 */
export function resolveRefs(files) {
  const byFile = new Map(files.map((f) => [f.path, f]));
  const world = {
    byFile,
    index: makeIndex(files),
    tops: new Map(files.map((f) => [f.path, groupTopLevel(f.extracted.symbols)])),
    names: new Set(files.flatMap((f) => f.extracted.symbols.map((s) => s.name))),
  };
  return files.flatMap((file) => resolveFile(file, world));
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

/** A symbol of a file's top level has no `.` in its qualified name. */
export const isTopLevel = (symbol) => !symbol.id.split("#")[1].includes(".");

function groupTopLevel(symbols) {
  const byName = new Map();
  for (const s of symbols) {
    if (isTopLevel(s)) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
  }
  return byName;
}

// The top-level symbols named `name` in `paths`. A package's file list is one shared array, so its names are indexed once.
const indexed = new WeakMap();
function topIn(world, paths, name) {
  if (!indexed.has(paths)) {
    const byName = new Map();
    for (const path of paths) {
      for (const [key, symbols] of world.tops.get(path) ?? []) byName.set(key, [...(byName.get(key) ?? []), ...symbols]);
    }
    indexed.set(paths, byName);
  }
  return indexed.get(paths).get(name) ?? [];
}

// What one mention of a name refers to, as partial refs. A unique candidate gives a resolved ref;
// otherwise the ref stays a same-name mention.
function mentions(raw, bound, scope, world) {
  const base = { from: raw.from, name: raw.name, kind: raw.kind, line: raw.line };
  const pick = (candidates) => {
    const unique = candidates.length === 1;
    return [{ ...base, to: unique ? candidates[0].id : null, resolution: unique ? "resolved" : "name" }];
  };
  if (bound && !bound.name) {
    // namespace import: `ns.x` binds to x; a bare `ns` may reach any of its names; `ns` before a dot needs nothing
    if (raw.member) return pick(topIn(world, bound.files, raw.name));
    const all = bound.files.flatMap((p) => [...world.tops.get(p).values()].flat());
    return raw.qualifies ? [] : all.map((s) => ({ ...base, name: s.name, to: null, resolution: "name" }));
  }
  if (bound && !raw.member) {
    return [{ ...base, name: bound.name, to: bound.symbol?.id ?? null, resolution: bound.symbol ? "resolved" : "name" }];
  }
  return pick(raw.member ? [] : topIn(world, scope, raw.name));
}

function resolveFile(file, world) {
  const refs = [];
  const bindings = new Map();
  const add = (partial) => {
    const ref = { from: null, to: null, kind: "use", file: file.path, resolution: "name", source: "parser", ...partial };
    const selfRef = ref.to !== null && ref.to === ref.from;
    if (!selfRef && (ref.to || world.names.has(ref.name))) refs.push(ref);
  };

  for (const binding of file.extracted.bindings) {
    const target = bindTarget(binding, file, world);
    if (binding.local) bindings.set(binding.local, target);
    if (target.name) add({ name: target.name, kind: "import", line: binding.line, to: target.symbol?.id ?? null, resolution: target.symbol ? "resolved" : "name" });
  }
  const scope = file.lang.adapter.scopeFiles(file.path, world.index);
  for (const raw of file.extracted.refs) {
    mentions(raw, bindings.get(raw.member ? raw.qualifier : raw.name), scope, world).forEach(add);
  }
  return refs;
}

// Where an import points: a namespace `{ files }`, or a name `{ files, name, symbol }`.
function bindTarget(binding, file, world) {
  const { adapter } = file.lang;
  const files = adapter.targets(binding.spec, file.path, world.index);
  if (binding.name === "*") return { files };
  const name = binding.name === "default" ? files.map((p) => world.byFile.get(p).extracted.defaultExport).find(Boolean) : binding.name;
  const candidates = name ? topIn(world, files, name) : [];
  const submodule = !candidates.length && binding.alt ? adapter.targets(binding.alt, file.path, world.index) : [];
  if (submodule.length) return { files: submodule };
  return { files, name: name ?? binding.local, symbol: candidates.length === 1 ? candidates[0] : null };
}

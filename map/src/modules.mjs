import { posix } from "node:path";
import { BUILD_FILES } from "./build-files.mjs";
import { readSource } from "./scan.mjs";

const BUILDS_FOR = { typescript: ["npm"], tsx: ["npm"], javascript: ["npm"], python: ["python"], go: ["go"], kotlin: ["gradle", "maven"], java: ["gradle", "maven"] };
// Weakest evidence first wins the module's `source`: a dependency seen only in a report or only in imports is flagged.
const SOURCES = ["build-file", "imports", "jdeps"];

const dirOf = (path) => posix.dirname(path);
const within = (dir, path) => dir === "." || path.startsWith(`${dir}/`);

function readModule(root, entry) {
  const spec = BUILD_FILES[posix.basename(entry.path)];
  const source = readSource(root, entry.path);
  const dir = dirOf(entry.path);
  let read = { name: undefined, deps: [] };
  try {
    if (source.text !== undefined) read = spec.read(source.text, dir);
  } catch (error) {
    console.error(`stalecut-map: cannot read ${entry.path}: ${error.message}`);
  }
  const id = `${spec.build}:${read.name ? spec.key(read.name) : dir}`;
  return { id, path: dir, build: spec.build, deps: read.deps, key: spec.key };
}

// Dependencies by package name or folder, kept only when they name another module of the same build.
function declaredEdges(found) {
  const byName = new Map(found.map((m) => [m.id, m]));
  const byDir = new Map(found.map((m) => [`${m.build}:${m.path}`, m]));
  return found.flatMap((m) => m.deps.map((d) => (d.path === undefined ? byName.get(`${m.build}:${m.key(d.name)}`) : byDir.get(`${m.build}:${posix.normalize(d.path)}`)))
    .filter((to) => to && to !== m).map((to) => [m.id, to.id, "build-file"]));
}

const deepest = (found, file) => found
  .filter((m) => BUILDS_FOR[file.lang]?.includes(m.build) && within(m.path, file.path))
  .sort((a, b) => b.path.length - a.path.length)[0];

// A file that resolves a ref into a file of another module depends on that module.
function importEdges(fileDeps, moduleOf) {
  return [...fileDeps].flatMap(([file, targets]) => [...targets].map((target) => [moduleOf.get(file), moduleOf.get(target), "imports"]))
    .filter(([from, to]) => from && to && from !== to);
}

/** Turns `[from, to, source]` edges into module records: `deps` sorted, `source` the weakest evidence among them. */
function moduleRecords(found, edges) {
  const best = new Map();
  for (const [from, to, source] of edges) {
    const key = `${from}\0${to}`;
    best.set(key, Math.min(best.get(key) ?? Infinity, SOURCES.indexOf(source)));
  }
  return found.map(({ id, path, build }) => {
    const mine = [...best].filter(([key]) => key.startsWith(`${id}\0`)).map(([key, rank]) => [key.slice(id.length + 1), rank]);
    const source = SOURCES[Math.max(0, ...mine.map(([, rank]) => rank))];
    return { id, path, build, deps: mine.map(([to]) => to).sort(), source };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * Finds the modules (one per build file, nearest to the file wins) and their dependencies: declared in build
 * files, plus the ones the code imports across module borders. Sets `module` on every file record.
 * @param {{root: string, entries: {path: string}[], files: object[], fileDeps: Map<string, Set<string>>}} input `fileDeps` says, per file, which files its resolved refs point into
 * @returns {object[]} module records (schema `modules`)
 */
export function buildModules({ root, entries, files, fileDeps }) {
  const seen = new Set();
  const found = entries.filter((e) => Object.hasOwn(BUILD_FILES, posix.basename(e.path))).map((e) => readModule(root, e))
    .filter((m) => !seen.has(m.id) && seen.add(m.id));
  const moduleOf = new Map();
  for (const file of files) {
    file.module = deepest(found, file)?.id ?? null;
    moduleOf.set(file.path, file.module);
  }
  const edges = [...declaredEdges(found), ...importEdges(fileDeps, moduleOf)];
  return moduleRecords(found, edges);
}

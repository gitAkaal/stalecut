import { isBuildFile } from "./build-files.mjs";
import { dropEntries, isSettled, pruneEntries, readIndex, writeIndex } from "./cache.mjs";
import { fileDelta, runDelta } from "./delta.mjs";
import { assemble, refObject, StateMismatch } from "./generation.mjs";
import { readGraphify } from "./graphify.mjs";
import { hasGenerated, hiddenFor, implicitRoots, makeHiddenWorld, withImplicitRoots } from "./hidden/engine.mjs";
import { loadRules } from "./hidden/rules.mjs";
import { hashFile, regularFile } from "./inputs.mjs";
import { statOf } from "./job.mjs";
import { buildModules } from "./modules.mjs";
import { runJobs } from "./pool.mjs";
import { makeWorld, resolveFile } from "./resolve.mjs";
import { attachEvidence, readReports } from "./reports/index.mjs";
import { addJdepsEdges } from "./reports/jdeps.mjs";
import { listFiles } from "./scan.mjs";
import { readState } from "./state.mjs";
import { computeVerdicts } from "./verdict.mjs";
import pkg from "../package.json" with { type: "json" };

const NO_EVIDENCE = { sources: [], findings: [], tools: new Map(), covered: new Map(), edges: [] };
const NOTHING = { refs: [], keys: new Set(), deps: new Set() };

// What the stat index and the caller already know of a file, as a parse job's `prior`. A file the caller vouches for (not changed) is believed.
function priorOf(index, path, forced) {
  const known = Object.hasOwn(index.files, path) ? index.files[path] : null;
  if (!known) return null;
  const [ctimeMs, size, ino, sha256] = known;
  return { sha256, stat: [ctimeMs, size, ino], settled: isSettled(index, ctimeMs), forced };
}

// Parses source files on the worker pool, reusing cached parses. Skipped files get a record with the reason and no symbols.
const parseFiles = async (root, list, index, changed) =>
  new Map((await runJobs(list.map(({ path, lang }) => ({ root, path, lang: lang.name, prior: priorOf(index, path, !changed.has(path)) })))).map((r) => [r.path, r]));

const sameStat = (a, b) => a.every((v, i) => v === b[i]);
const parsedOf = (row) => row.status !== null && !row.status.startsWith("skipped");
const standIn = (row) => ({ path: row.path, lang: row.lang, extracted: { symbols: row.symbols, namespace: row.namespace, defaultExport: row.defaultExport, contracts: row.contracts } });

// The stat and hash of each config file, taken before anything reads it: the stat index vouches for an unchanged one, else it is hashed.
function stampConfigs(root, entries, index) {
  return new Map(entries.filter((e) => !e.lang).map(({ path }) => {
    const stat = statOf(root, path);
    const known = Object.hasOwn(index.files, path) ? index.files[path] : null;
    return [path, [...stat, known && sameStat(stat, known) && isSettled(index, stat[0]) ? known[3] : hashFile(regularFile(root, path).full)]];
  }));
}

/**
 * Which files the run reads again. Without a state every file is read (a build; also an update that has no usable state):
 * the files not named by `only` are believed to be unchanged and come from the parse cache. With a state, a file is
 * changed when it is named, new, or its content is not the one the state saw (a config file's is looked at now, a
 * source file's is the one the stat index holds). A deleted file is in the state and no longer listed.
 */
function changesOf(entries, index, prev, only, configs) {
  if (!prev) return { changed: new Set(entries.filter((e) => !only || only.has(e.path) || !Object.hasOwn(index.files, e.path)).map((e) => e.path)), deleted: [] };
  const old = new Map(prev.gen.rows.map((r) => [r.path, r]));
  const changed = new Set(entries.filter(({ path, lang }) => {
    const row = old.get(path);
    if (!row || only.has(path)) return true;
    return (lang ? index.files[path]?.[3] : configs.get(path)[3]) !== row.sha256;
  }).map((e) => e.path));
  const listed = new Set(entries.map((e) => e.path));
  return { changed, deleted: [...old.keys()].filter((path) => !listed.has(path)) };
}

// The files outside `changed` whose result may differ: the ones that read a key the changed files touched.
function affectedBy(prev, changed, deleted, results, generated) {
  const old = new Map(prev.gen.rows.map((r) => [r.path, r]));
  const shape = (row) => (row && parsedOf(row) ? row : null);
  const deltas = [...changed, ...deleted].map((path) => fileDelta(path, shape(old.get(path)), results.get(path)?.extracted ?? null));
  const delta = runDelta(deltas, generated !== prev.generated);
  return new Set(delta.size ? prev.gen.rows.filter((r) => !changed.has(r.path) && r.keys.some((k) => delta.has(k))).map((r) => r.path) : []);
}

// One row of the generation (generation.mjs) per listed file: redone from the stages, or the state's row.
function redoRows({ entries, prev, redo, parsedAt, world, hiddenWorld, results, configs, root }) {
  const old = new Map((prev?.gen.rows ?? []).map((r, i) => [r.path, i]));
  return entries.map((entry) => {
    if (!redo.has(entry.path)) return { ...prev.gen.rows[old.get(entry.path)], reuse: old.get(entry.path), refs: undefined };
    const parsed = parsedAt.get(entry.path);
    const mine = parsed ? resolveFile(parsed, world) : NOTHING;
    const found = hiddenFor(entry.path, hiddenWorld, root);
    const done = results.get(entry.path);
    return {
      path: entry.path, lang: entry.lang, sha256: done?.sha256 ?? configs.get(entry.path)?.[3] ?? null, status: done?.status ?? null,
      symbols: parsed?.extracted.symbols ?? [], namespace: parsed?.extracted.namespace ?? null, defaultExport: parsed?.extracted.defaultExport ?? null, contracts: parsed?.extracted.contracts ?? [],
      refs: mine.refs, hidden: found.hidden, keys: [...new Set([...mine.keys, ...found.keys])], deps: [...mine.deps],
    };
  });
}

// Parses what the run reads again: the changed files, and with a state the files that read what those changes touched. `redo` is every file whose row is made again.
async function parseRun(root, { entries, index, prev, changed, deleted }) {
  const sources = entries.filter((e) => e.lang);
  const results = await parseFiles(root, prev ? sources.filter((e) => changed.has(e.path)) : sources, index, changed);
  const affected = prev ? affectedBy(prev, changed, deleted, results, hasGenerated(entries)) : new Set();
  for (const [path, result] of await parseFiles(root, sources.filter((e) => affected.has(e.path)), index, changed)) results.set(path, result);
  return { results, redo: new Set([...(prev ? changed : entries.map((e) => e.path)), ...affected]) };
}

// Every parsed source file: this run's result, or the state's row for a file that was not read again.
function parsedFiles(sources, results, prev) {
  const known = prev ? new Map(prev.gen.rows.map((r) => [r.path, r])) : null;
  return sources.flatMap(({ path, lang }) => {
    const done = results.get(path);
    const row = known?.get(path);
    return done ? (done.extracted ? [{ path, lang, extracted: done.extracted }] : []) : parsedOf(row) ? [standIn(row)] : [];
  });
}

// Writes the stat index of this run and drops the cache entries of file versions that are gone.
function saveIndex(root, { sources, index, prev, results, configs, changed, deleted }) {
  const gone = [...deleted, ...[...changed].filter((p) => results.has(p))].filter((path) => Object.hasOwn(index.files, path));
  const kept = (path) => (results.get(path)?.stat ? [...results.get(path).stat, results.get(path).sha256] : index.files[path]);
  const earlier = gone.map((path) => [path, index.files[path][3], index.files[path][2]]);
  writeIndex(root, { ...Object.fromEntries(sources.map(({ path }) => [path, kept(path)])), ...Object.fromEntries(configs) });
  if (prev) dropEntries(root, earlier.filter(([path, sha, ino]) => results.get(path)?.sha256 !== sha || results.get(path)?.stat[2] !== ino));
  else pruneEntries(root, sources.map(({ path }) => [path, results.get(path).sha256, results.get(path).stat[2]]));
}

// The map object (schema 1) of a generation, with its verdicts.
function makeMap({ gen, symbols, files, modules, evidence, graph, parsedAll }) {
  const configs = gen.rows.filter((r) => !r.lang).map((r) => ({ path: r.path, sha256: r.sha256 }));
  const hidden = gen.rows.flatMap((r) => r.hidden);
  const map = {
    schema: 1,
    tool: `stalecut-map@${pkg.version}`,
    root: ".",
    builtAt: new Date().toISOString(),
    sources: { parser: [...new Set(parsedAll.map((f) => f.lang))].map((l) => `${l.name}@${pkg.dependencies[l.pkg]}`).sort(), graphify: graph?.info ?? null, reports: evidence.sources },
    files,
    configs,
    symbols,
    refs: Array.from({ length: gen.refs.count }, (_, k) => refObject(gen, k)),
    hidden,
    modules: addJdepsEdges(modules, evidence.edges, files),
    findings: evidence.findings,
    verdicts: [],
  };
  map.verdicts = computeVerdicts({ files, symbols, symbolFile: gen.symbolFile, refs: gen.refs, names: gen.names, hidden, findings: evidence.findings });
  attachEvidence(map.verdicts, evidence);
  return map;
}

/**
 * Parses the files under `root`, finds hidden references with the rule packs and returns the reference map (schema 1)
 * with the generation it came from, the state it started from (null without one) and whether that generation is kept
 * as the next state (not when a Graphify graph or tool reports went in: they are not part of it).
 * `graphify` (a graph.json) and `reports` (a folder of tool reports) are read only when named, inside the root.
 * `only` (a Set of paths) makes it an update: with the state of the last run only the named, new and deleted files, the
 * changed config files and the files that read what those touched are done again. Without a usable state, files that are
 * not named come from the parse cache unread. Whole-project stages (modules, implicit roots, verdicts) run every time.
 */
export async function buildMap(root, { graphify = null, reports = null, only = null } = {}) {
  const prev = only && !graphify && !reports ? readState(root) : null;
  try {
    return await buildFrom(root, { graphify, reports, only }, prev);
  } catch (error) {
    if (!prev || !(error instanceof StateMismatch)) throw error;
    return buildFrom(root, { graphify, reports, only }, null);
  }
}

async function buildFrom(root, { graphify, reports, only }, prev) {
  const rules = loadRules();
  const entries = listFiles(root, (path) => rules.wants(path) || isBuildFile(path));
  const sources = entries.filter((e) => e.lang);
  const index = readIndex(root);
  if (only && !Object.keys(index.files).length) throw new Error("No earlier build to update. Run the build command first.");
  const configs = stampConfigs(root, entries, index);
  const change = changesOf(entries, index, prev, only, configs);
  const { results, redo } = await parseRun(root, { entries, index, prev, ...change });
  const parsedAll = parsedFiles(sources, results, prev);
  saveIndex(root, { sources, index, prev, results, configs, ...change });

  const hiddenWorld = makeHiddenWorld({ entries, parsed: parsedAll, rules });
  const parsedAt = new Map(parsedAll.map((f) => [f.path, f]));
  const rows = redoRows({ entries, prev, redo, parsedAt, world: makeWorld(parsedAll), hiddenWorld, results, configs, root });
  const implicit = implicitRoots(rules.source, parsedAll);
  const graph = graphify ? readGraphify(root, graphify, withImplicitRoots(rows.flatMap((r) => r.symbols), implicit)) : null;
  const gen = Object.assign(assemble(rows, prev?.gen ?? null, graph?.refs ?? []), { generated: hiddenWorld.generated });
  const files = rows.filter((r) => r.lang).map((r) => ({ id: r.path, path: r.path, lang: r.lang.name, sha256: r.sha256, module: null, status: r.status }));
  const modules = buildModules({ root, entries, files, fileDeps: new Map(rows.filter((r) => parsedAt.has(r.path)).map((r) => [r.path, r.deps])) });
  const symbols = withImplicitRoots(gen.symbols, implicit);
  const evidence = reports ? readReports(root, reports, files, symbols) : NO_EVIDENCE;
  return { map: makeMap({ gen, symbols, files, modules, evidence, graph, parsedAll }), gen, prev, stateful: !graphify && !reports };
}

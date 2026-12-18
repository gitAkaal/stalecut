import { isBuildFile } from "./build-files.mjs";
import { isSettled, pruneEntries, readIndex, writeIndex } from "./cache.mjs";
import { readGraphify } from "./graphify.mjs";
import { hiddenFor, implicitRoots, makeHiddenWorld, withImplicitRoots } from "./hidden/engine.mjs";
import { loadRules } from "./hidden/rules.mjs";
import { buildModules } from "./modules.mjs";
import { runJobs } from "./pool.mjs";
import { makeWorld, resolveFile } from "./resolve.mjs";
import { attachEvidence, readReports } from "./reports/index.mjs";
import { addJdepsEdges } from "./reports/jdeps.mjs";
import { listFiles } from "./scan.mjs";
import { computeVerdicts } from "./verdict.mjs";
import pkg from "../package.json" with { type: "json" };

const NO_EVIDENCE = { sources: [], findings: [], tools: new Map(), covered: new Map(), edges: [] };

// What the stat index and the caller already know of a file, as a parse job's `prior`. With `only` (update), every file not in it is vouched for.
function priorOf(index, path, only) {
  const known = Object.hasOwn(index.files, path) ? index.files[path] : null;
  if (!known) return null;
  const [ctimeMs, size, ino, sha256] = known;
  return { sha256, stat: [ctimeMs, size, ino], settled: isSettled(index, ctimeMs), forced: only !== null && !only.has(path) };
}

// Parses every source file in `entries` on the worker pool, reusing cached parses. Skipped files get a record with the reason and no symbols.
async function parseFiles(root, entries, only) {
  const index = readIndex(root);
  if (only && !Object.keys(index.files).length) throw new Error("No earlier build to update. Run the build command first.");
  const sources = entries.filter((e) => e.lang);
  const done = new Map((await runJobs(sources.map(({ path, lang }) => ({ root, path, lang: lang.name, prior: priorOf(index, path, only) })))).map((r) => [r.path, r]));
  writeIndex(root, Object.fromEntries([...done.values()].map((r) => [r.path, [...r.stat, r.sha256]])));
  pruneEntries(root, [...done.values()].map((r) => [r.path, r.sha256, r.stat[2]]));
  const files = sources.map(({ path, lang }) => ({ id: path, path, lang: lang.name, sha256: done.get(path).sha256, module: null, status: done.get(path).status }));
  const parsed = sources.filter(({ path }) => done.get(path).extracted).map(({ path, lang }) => ({ path, lang, extracted: done.get(path).extracted }));
  return { files, parsed };
}

/**
 * Parses every supported file under `root`, finds hidden references with the rule packs, and returns the reference map (schema 1).
 * Files with syntax errors keep their symbols and refs; skipped files are listed with the reason.
 * Optional inputs, both read only and inside the root: `graphify` (a Graphify graph.json) and `reports` (a folder of tool reports).
 * `only` (a Set of paths) turns the build into an update: files outside it are taken from the cache without being read.
 */
export async function buildMap(root, { graphify = null, reports = null, only = null } = {}) {
  const rules = loadRules();
  const entries = listFiles(root, (path) => rules.wants(path) || isBuildFile(path));
  const { files, parsed } = await parseFiles(root, entries, only);
  const world = makeWorld(parsed);
  const resolved = parsed.map((f) => resolveFile(f, world));
  const parserRefs = resolved.flatMap((r) => r.refs);
  const hiddenWorld = makeHiddenWorld({ entries, parsed, rules });
  const hidden = entries.flatMap((e) => hiddenFor(e.path, hiddenWorld, root).hidden);
  const symbols = withImplicitRoots(parsed.flatMap((f) => f.extracted.symbols), implicitRoots(rules.source, parsed));
  const graph = graphify ? readGraphify(root, graphify, symbols, parserRefs) : null;
  const refs = [...parserRefs, ...(graph?.refs ?? [])];
  const modules = buildModules({ root, entries, files, fileDeps: new Map(parsed.map((f, i) => [f.path, resolved[i].deps])) });
  const evidence = reports ? readReports(root, reports, files, symbols) : NO_EVIDENCE;
  const used = new Set(parsed.map((f) => f.lang));
  const map = {
    schema: 1,
    tool: `stalecut-map@${pkg.version}`,
    root: ".",
    builtAt: new Date().toISOString(),
    sources: { parser: [...used].map((l) => `${l.name}@${pkg.dependencies[l.pkg]}`).sort(), graphify: graph?.info ?? null, reports: evidence.sources },
    files,
    symbols,
    refs,
    hidden,
    modules: addJdepsEdges(modules, evidence.edges, files),
    findings: evidence.findings,
    verdicts: [],
  };
  map.verdicts = computeVerdicts(map);
  attachEvidence(map.verdicts, evidence);
  return map;
}

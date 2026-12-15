import { isBuildFile } from "./build-files.mjs";
import { extract } from "./extract.mjs";
import { readGraphify } from "./graphify.mjs";
import { findHidden } from "./hidden/engine.mjs";
import { loadRules } from "./hidden/rules.mjs";
import { buildModules } from "./modules.mjs";
import { createParser } from "./parser.mjs";
import { resolveRefs } from "./resolve.mjs";
import { attachEvidence, readReports } from "./reports/index.mjs";
import { addJdepsEdges } from "./reports/jdeps.mjs";
import { listFiles, readSource } from "./scan.mjs";
import { computeVerdicts } from "./verdict.mjs";
import pkg from "../package.json" with { type: "json" };

const NO_EVIDENCE = { sources: [], findings: [], tools: new Map(), covered: new Map(), edges: [] };

// Parses every source file in `entries`; skipped files get a record with the reason and no symbols.
async function parseFiles(root, entries) {
  const parse = await createParser();
  const files = [];
  const parsed = [];
  for (const { path, lang } of entries.filter((e) => e.lang)) {
    const source = readSource(root, path);
    const record = { id: path, path, lang: lang.name, sha256: source.sha256, module: null, status: "parsed" };
    files.push(record);
    const tree = source.text === undefined ? null : await parse(lang, source.text);
    if (!tree) {
      record.status = `skipped:${source.skipped ?? "timeout"}`;
      continue;
    }
    if (tree.rootNode.hasError) record.status = "errors";
    parsed.push({ path, lang, extracted: extract(tree, lang.adapter, { path, code: lang.code, ids: new Map() }) });
    tree.delete();
  }
  return { files, parsed };
}

/**
 * Parses every supported file under `root`, finds hidden references with the rule packs, and returns the reference map (schema 1).
 * Files with syntax errors keep their symbols and refs; skipped files are listed with the reason.
 * Optional inputs, both read only and inside the root: `graphify` (a Graphify graph.json) and `reports` (a folder of tool reports).
 */
export async function buildMap(root, { graphify = null, reports = null } = {}) {
  const rules = loadRules();
  const entries = listFiles(root, (path) => rules.wants(path) || isBuildFile(path));
  const { files, parsed } = await parseFiles(root, entries);
  const symbols = parsed.flatMap((f) => f.extracted.symbols);
  const parserRefs = resolveRefs(parsed);
  const graph = graphify ? readGraphify(root, graphify, symbols, parserRefs) : null;
  const refs = [...parserRefs, ...(graph?.refs ?? [])];
  const modules = buildModules({ root, entries, files, symbols, refs });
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
    hidden: findHidden({ root, entries, parsed, symbols, rules }),
    modules: addJdepsEdges(modules, evidence.edges, files),
    findings: evidence.findings,
    verdicts: [],
  };
  map.verdicts = computeVerdicts(map);
  attachEvidence(map.verdicts, evidence);
  return map;
}

import { readGraphify } from "./graphify.mjs";
import { isBuildFile } from "./build-files.mjs";
import { extract } from "./extract.mjs";
import { findHidden } from "./hidden/engine.mjs";
import { loadRules } from "./hidden/rules.mjs";
import { buildModules } from "./modules.mjs";
import { createParser } from "./parser.mjs";
import { resolveRefs } from "./resolve.mjs";
import { computeVerdicts } from "./verdict.mjs";
import { listFiles, readSource } from "./scan.mjs";
import pkg from "../package.json" with { type: "json" };

/**
 * Parses every supported file under `root`, finds hidden references with the rule packs, and returns the reference map (schema 1).
 * `graphify` is the path of a Graphify graph.json inside the root (read only). Files with syntax errors keep their symbols and refs; skipped files are listed with the reason.
 */
export async function buildMap(root, { graphify = null } = {}) {
  const parse = await createParser();
  const rules = loadRules();
  const entries = listFiles(root, (path) => rules.wants(path) || isBuildFile(path));
  const files = [];
  const parsed = [];
  for (const { path, lang } of entries) {
    if (!lang) continue;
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
  const used = new Set(parsed.map((f) => f.lang));
  const symbols = parsed.flatMap((f) => f.extracted.symbols);
  const parserRefs = resolveRefs(parsed);
  const graph = graphify ? readGraphify(root, graphify, symbols, parserRefs) : null;
  const refs = [...parserRefs, ...(graph?.refs ?? [])];
  const map = {
    schema: 1,
    tool: `stalecut-map@${pkg.version}`,
    root: ".",
    builtAt: new Date().toISOString(),
    sources: { parser: [...used].map((l) => `${l.name}@${pkg.dependencies[l.pkg]}`).sort(), graphify: graph?.info ?? null, reports: [] },
    files,
    symbols,
    refs,
    hidden: findHidden({ root, entries, parsed, symbols, rules }),
    modules: buildModules({ root, entries, files, symbols, refs }),
    verdicts: [],
  };
  map.verdicts = computeVerdicts(map);
  return map;
}

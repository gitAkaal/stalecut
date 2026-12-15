import { extract } from "./extract.mjs";
import { createParser } from "./parser.mjs";
import { resolveRefs } from "./resolve.mjs";
import { listFiles, readSource } from "./scan.mjs";
import pkg from "../package.json" with { type: "json" };

/**
 * Parses every supported file under `root` and returns the reference map (schema 1).
 * Files with syntax errors keep their symbols and refs; skipped files are listed with the reason.
 */
export async function buildMap(root) {
  const parse = await createParser();
  const files = [];
  const parsed = [];
  for (const { path, lang } of listFiles(root)) {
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
  return {
    schema: 1,
    tool: `stalecut-map@${pkg.version}`,
    root: ".",
    builtAt: new Date().toISOString(),
    sources: { parser: [...used].map((l) => `${l.name}@${pkg.dependencies[l.pkg]}`).sort(), graphify: null, reports: [] },
    files,
    symbols: parsed.flatMap((f) => f.extracted.symbols),
    refs: resolveRefs(parsed),
    hidden: [],
    modules: [],
    verdicts: [],
  };
}

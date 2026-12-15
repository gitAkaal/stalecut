import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { insideRoot, readInput } from "./inputs.mjs";

/**
 * Reads a Graphify `graph.json` (NetworkX node-link: `nodes`, `links` or `edges`) as extra refs. The graph is
 * untrusted data: its schema_version is checked, ids and files are only looked up in the map, nothing is run.
 * Shapes checked against Graphify's source (graphify/export.py, validate.py, extract.py, read 2026-12-15): the version is
 * the integer `graph.schema_version` (1) next to `graph.graphify_version`; nodes carry `id`, `label` ("name()",
 * ".method()"), `source_file` (a path as scanned) and `source_location` ("L12"); edges carry `source`, `target`,
 * `relation`, `confidence` and `source_file`, with the true direction restored.
 *  - EXTRACTED -> `resolved`, INFERRED -> `inferred`, AMBIGUOUS (or anything else) -> `ambiguous`. The last two
 *    keep a symbol out of "certain".
 *  - Edges from a file changed after the graph was written are skipped; our own parse already covers that file.
 */
export const DEFAULT_GRAPH = "graphify-out/graph.json";
const SUPPORTED_MAJOR = "1";
// Graphify's own relations. `contains`, `method` and `defines` are structure, not references.
const KINDS = {
  calls: "call", indirect_call: "call",
  imports: "import", imports_from: "import", re_exports: "import", requires: "import",
  inherits: "inherit", implements: "inherit", mixes_in: "inherit", embeds: "inherit",
  references: "use", references_constant: "use", uses_static_prop: "use", listened_by: "use", bound_to: "use",
};
const RESOLUTION = { EXTRACTED: "resolved", INFERRED: "inferred" };
const LINE = /\d+/;

const lineOf = (value) => (value === undefined ? undefined : Math.max(1, Number(LINE.exec(String(value))?.[0] ?? 1)));
const bareName = (label) => String(label ?? "").replace(/\(\)$/, "").replaceAll('"', "").split(/[.:]+/).filter(Boolean).at(-1);
const plain = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

// A graph node as a map symbol: same file, same name, nearest to the node's line.
function symbolFinder(root, symbols, graphTime) {
  const byFile = new Map();
  for (const s of symbols) byFile.set(s.file, [...(byFile.get(s.file) ?? []), s]);
  const fresh = new Map();
  const isFresh = (file) => {
    if (!fresh.has(file)) fresh.set(file, statSync(resolve(root, file)).mtimeMs <= graphTime);
    return fresh.get(file);
  };
  // A path outside the project is an unmapped node, not an error: the graph is only data.
  const fileOf = (path) => {
    try {
      const rel = insideRoot(root, String(path).replaceAll("\\", "/"));
      return byFile.has(rel) ? rel : undefined;
    } catch {
      return undefined;
    }
  };
  return (node) => {
    const file = fileOf(node.source_file);
    if (!file || !isFresh(file)) return { file: undefined };
    const line = lineOf(node.source_location);
    const name = bareName(node.label);
    const near = byFile.get(file).filter((s) => !name || s.name === name)
      .sort((a, b) => Math.abs(a.span[0] - (line ?? a.span[0])) - Math.abs(b.span[0] - (line ?? b.span[0])));
    return { file, line, symbol: near[0] };
  };
}

function edgeRef(edge, nodes) {
  const kind = KINDS[String(edge.relation).toLowerCase()];
  const from = nodes.get(edge.source);
  const to = nodes.get(edge.target);
  if (!kind || !from?.file || !to?.symbol || from.symbol === to.symbol) return null;
  return { from: from.symbol?.id ?? null, to: to.symbol.id, name: to.symbol.name, kind, file: from.file, line: lineOf(edge.source_location) ?? from.line ?? 1, resolution: RESOLUTION[edge.confidence] ?? "ambiguous", source: "graphify" };
}

/**
 * @returns {{info: {version: string, schema_version: *}, refs: object[]} | null} null when the graph is not usable (a note goes to stderr)
 */
export function readGraphify(root, path, symbols, parserRefs) {
  const { path: rel, text } = readInput(root, path);
  const data = plain(JSON.parse(text));
  const meta = plain(data.graph);
  const version = meta.schema_version ?? data.schema_version;
  if (String(version).split(".")[0] !== SUPPORTED_MAJOR) {
    console.error(`stalecut-map: ${rel} has schema_version ${JSON.stringify(version)}; this tool reads ${SUPPORTED_MAJOR}.x. Ignoring the graph.`);
    return null;
  }
  const find = symbolFinder(root, symbols, statSync(resolve(root, rel)).mtimeMs);
  const nodes = new Map((Array.isArray(data.nodes) ? data.nodes : []).map((n) => [plain(n).id, find(plain(n))]));
  const known = new Set(parserRefs.filter((r) => r.resolution === "resolved").map((r) => `${r.from}\0${r.to}`));
  const edges = data.links ?? data.edges;
  const refs = (Array.isArray(edges) ? edges : [])
    .map((e) => edgeRef(plain(e), nodes)).filter(Boolean)
    .filter((r) => r.resolution !== "resolved" || !known.has(`${r.from}\0${r.to}`));
  return { info: { version: String(meta.graphify_version ?? meta.version ?? "unknown"), schema_version: version }, refs };
}

/** The graph file to read: the one the user named (must exist), else the default when it is there. */
export function graphPath(root, named) {
  if (named) return named;
  return existsSync(resolve(root, DEFAULT_GRAPH)) ? DEFAULT_GRAPH : null;
}

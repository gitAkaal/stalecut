import { readdirSync } from "node:fs";
import { extname, join, posix } from "node:path";
import { insideRoot, readInput } from "../inputs.mjs";
import { classifyJson } from "./json-tools.mjs";
import { makeLocator } from "./locate.mjs";
import { errorProne, jdeps, vulture } from "./text-tools.mjs";
import { readXml } from "./xml-tools.mjs";

/**
 * Reads the reports a project's own build produced (never runs a tool). Every file under the folder with a known
 * extension is sniffed by content: knip and deadcode JSON, PMD SARIF/XML, CPD XML, SpotBugs XML, JaCoCo XML,
 * vulture and Error Prone text, jdeps `.dot`. Anything else is skipped with a note on stderr.
 */
const EXTENSIONS = new Set([".json", ".sarif", ".xml", ".txt", ".log", ".out", ".dot"]);
const MAX_FILES = 200;
const MAX_DEPTH = 3;
const MAX_DETAIL = 200;
const TEXT_PARSERS = [vulture, errorProne, jdeps];

function listReports(root, dir) {
  const found = [];
  const walk = (rel, depth) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = posix.join(rel, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && depth < MAX_DEPTH) walk(path, depth + 1);
      else if (entry.isFile() && EXTENSIONS.has(extname(entry.name))) found.push(path);
    }
  };
  walk(insideRoot(root, dir), 0);
  return found.sort().slice(0, MAX_FILES);
}

// One report file as { tools: [name], items }, or null when no tool is recognised.
function readReport(root, path) {
  const { text } = readInput(root, path);
  const ext = extname(path);
  if (ext === ".json" || ext === ".sarif") {
    const data = JSON.parse(text);
    const found = classifyJson(data);
    return found ? { tools: [found[0]], items: found[1](data) } : null;
  }
  if (ext === ".xml") {
    const found = readXml(text);
    return found ? { tools: [found.tool], items: found.items } : null;
  }
  const items = TEXT_PARSERS.flatMap((parse) => parse(text));
  return items.length ? { tools: [...new Set(items.map((i) => i.tool))], items } : null;
}

const note = (message) => console.error(`stalecut-map: ${message}`);

function readAll(root, dir) {
  const sources = [];
  const items = [];
  for (const path of listReports(root, dir)) {
    let report = null;
    try {
      report = readReport(root, path);
    } catch (error) {
      note(`cannot read report ${path}: ${error.message}`);
      continue;
    }
    if (!report) note(`skipped ${path}: no known tool report`);
    for (const tool of report?.tools ?? []) sources.push({ tool, file: path });
    items.push(...(report?.items ?? []));
  }
  return { sources, items };
}

const addTool = (out, id, tool) => (out.tools.get(id) ?? out.tools.set(id, new Set()).get(id)).add(tool);

function applyFinding(item, where, out) {
  const file = where.fileOf(item.file);
  if (!file) return;
  if (item.kind === "unused") {
    const symbol = item.name && where.named(file, item.line, item.name, item.rule);
    if (symbol) addTool(out, symbol.id, item.tool);
    return;
  }
  out.findings.push({ tool: item.tool, rule: item.rule, kind: item.kind, symbol: where.innermost(file, item.line)?.id ?? null, file, line: item.line, detail: String(item.detail).slice(0, MAX_DETAIL) });
}

function applyCoverage(coverage, where, out) {
  const lines = new Map();
  for (const c of coverage) {
    const file = where.fileOf(c.file);
    if (file) lines.set(file, [...(lines.get(file) ?? []), c]);
  }
  for (const [file, hits] of lines) {
    for (const s of where.inFile(file)) {
      const inside = hits.filter((h) => s.span[0] <= h.line && h.line <= s.span[1]);
      if (inside.length) out.covered.set(s.id, inside.some((h) => h.covered));
    }
  }
}

/**
 * @param {string} root
 * @param {string} dir folder of reports, inside the root
 * @returns {{sources: object[], findings: object[], tools: Map<string, Set<string>>, covered: Map<string, boolean>, edges: object[]}}
 */
export function readReports(root, dir, files, symbols) {
  const { sources, items } = readAll(root, dir);
  const where = makeLocator(files, symbols);
  const out = { sources, findings: [], tools: new Map(), covered: new Map(), edges: items.filter((i) => i.type === "edge") };
  for (const item of items.filter((i) => i.type === "finding" || i.type === "duplicate")) applyFinding(item, where, out);
  for (const item of items.filter((i) => i.type === "unused-file")) {
    const file = where.fileOf(item.file);
    for (const s of file ? where.inFile(file) : []) addTool(out, s.id, item.tool);
  }
  applyCoverage(items.filter((i) => i.type === "coverage"), where, out);
  return out;
}

/** Adds the tools that flag a symbol, and its coverage, to the verdicts (the level never changes). */
export function attachEvidence(verdicts, { tools, covered }) {
  for (const v of verdicts) {
    v.tools = [...(tools.get(v.symbol) ?? [])].sort();
    v.covered = covered.get(v.symbol) ?? null;
  }
}

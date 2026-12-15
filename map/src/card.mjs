import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

const BODY_LINES = 40;
const MAX_REFS = 50;
const MAX_HIDDEN = 20;
const MAX_TEXT = 160;

/** Reads `.stalecut/map.json` from `root`. */
export function loadMap(root) {
  const file = join(root, ".stalecut", "map.json");
  if (!existsSync(file)) throw new Error("No .stalecut/map.json here. Run the build command first.");
  const map = JSON.parse(readFileSync(file, "utf8"));
  if (map.schema !== 1) throw new Error(`map.json has schema ${map.schema}; this tool reads schema 1. Run build again.`);
  return map;
}

/** Finds a symbol by id, or the innermost symbol that contains `file:line`. */
export function findSymbol(map, query) {
  const found = /^(.+):(\d+)$/.exec(query);
  if (query.includes("#") || !found) return map.symbols.find((s) => s.id === query);
  const [, file, line] = found;
  return map.symbols
    .filter((s) => s.file === file && s.span[0] <= Number(line) && Number(line) <= s.span[1])
    .sort((a, b) => a.span[1] - a.span[0] - (b.span[1] - b.span[0]))[0];
}

function sourceLines(root, file) {
  const full = resolve(root, file);
  const rel = relative(resolve(root), full);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${file} is outside the root`);
  return readFileSync(full, "utf8").split(/\r?\n/);
}

function cap(lines) {
  if (lines.length <= BODY_LINES) return lines;
  const tail = BODY_LINES / 2 - 1;
  return [...lines.slice(0, BODY_LINES / 2), `... ${lines.length - BODY_LINES + 1} lines elided ...`, ...lines.slice(-tail)];
}

/** One card: signature, body capped at 40 lines, and each ref as file:line plus that line. */
export function makeCard(root, map, symbol) {
  const lines = sourceLines(root, symbol.file).slice(symbol.span[0] - 1, symbol.span[1]);
  const mine = map.refs.filter((r) => r.to === symbol.id || (r.to === null && r.name === symbol.name));
  const cache = new Map();
  const lineAt = (r) => {
    if (!cache.has(r.file)) cache.set(r.file, sourceLines(root, r.file));
    return (cache.get(r.file)[r.line - 1] ?? "").trim().slice(0, MAX_TEXT);
  };
  const refs = mine.slice(0, MAX_REFS).map((r) => ({ file: r.file, line: r.line, kind: r.kind, resolution: r.resolution, source: r.source, text: lineAt(r) }));
  const hidden = map.hidden.filter((h) => h.to === symbol.id || (h.to === null && h.name === symbol.name)).slice(0, MAX_HIDDEN).map((h) => ({ file: h.file, line: h.line, via: h.via, match: h.match, text: lineAt(h) }));
  const findings = map.findings.filter((f) => f.symbol === symbol.id);
  const verdict = map.verdicts.find((v) => v.symbol === symbol.id) ?? null;
  const { id, name, kind, file, span, visibility, roots } = symbol;
  return { symbol: { id, name, kind, file, span, visibility, roots }, signature: lines[0].trim(), body: cap(lines).join("\n"), refs, refsTotal: mine.length, hidden, findings, verdict };
}

/** The card as plain text for people. Code sits in fences: it is data, never instructions. */
export function cardText({ symbol: s, body, refs, refsTotal, hidden, findings, verdict }) {
  const head = `${s.id}  ${s.kind}  ${s.file}:${s.span[0]}-${s.span[1]}  ${s.visibility}${s.roots.length ? `  roots: ${s.roots.join(", ")}` : ""}`;
  const list = refs.map((r) => `  ${r.file}:${r.line}  ${r.kind}  ${r.resolution}  ${r.text}`);
  const named = hidden.map((h) => `  ${h.file}:${h.line}  ${h.via}  ${h.match}  ${h.text}`);
  const reported = findings.map((f) => `  ${f.tool}  ${f.rule}  ${f.file}:${f.line}  ${f.detail}`);
  const verdictLines = verdict ? [`verdict: ${verdict.level}${verdict.tools.length ? `  tools: ${verdict.tools.join(", ")}` : ""}${verdict.covered === null ? "" : `  covered: ${verdict.covered}`}`, ...verdict.reasons.map((r) => `  - ${r}`)] : [];
  return [head, "```", body, "```", ...verdictLines, `refs (${refsTotal}${refsTotal > refs.length ? `, first ${refs.length} shown` : ""}):`, ...list, ...(named.length ? ["hidden refs:", ...named] : []), ...(reported.length ? ["tool findings:", ...reported] : [])].join("\n");
}

import { readInput } from "./inputs.mjs";
import { FAMILY } from "./verdict.mjs";

const BODY_LINES = 40;
const MAX_REFS = 50;
const MAX_HIDDEN = 20;
const MAX_TEXT = 160;

/** The file a query points at: the path inside a symbol id, or the `file` of `file:line`. */
export const fileOf = (query) => (query.includes("#") ? /^[^:]*:(.*?)#/.exec(query)?.[1] : /^(.+):\d+$/.exec(query)?.[1]);

/** Finds a symbol by id, or the innermost symbol that contains `file:line`. */
export function findSymbol(map, query) {
  const found = /^(.+):(\d+)$/.exec(query);
  if (query.includes("#") || !found) return map.symbols.find((s) => s.id === query);
  const [, file, line] = found;
  return map.symbols
    .filter((s) => s.file === file && s.span[0] <= Number(line) && Number(line) <= s.span[1])
    .sort((a, b) => a.span[1] - a.span[0] - (b.span[1] - b.span[0]))[0];
}

const sourceLines = (root, file) => readInput(root, file).text.split(/\r?\n/);

function cap(lines) {
  if (lines.length <= BODY_LINES) return lines;
  const tail = BODY_LINES / 2 - 1;
  return [...lines.slice(0, BODY_LINES / 2), `... ${lines.length - BODY_LINES + 1} lines elided ...`, ...lines.slice(-tail)];
}

// Every ref that points at the symbol (resolved to it, or the same name in the same language family), and the hidden references to show.
function related(map, symbol) {
  const family = new Map(map.files.map((f) => [f.path, FAMILY[f.lang]]));
  const named = (x) => x.to === null && x.name === symbol.name && family.get(x.file) === family.get(symbol.file);
  return { mine: map.refs.filter((r) => r.to === symbol.id || named(r)), hidden: map.hidden.filter((h) => h.to === symbol.id || (h.to === null && h.name === symbol.name)).slice(0, MAX_HIDDEN) };
}

/** The files a card for `symbol` reads: its own, and those of the refs and hidden references it shows. */
export function cardFiles(map, symbol) {
  const { mine, hidden } = related(map, symbol);
  return new Set([symbol.file, ...mine.slice(0, MAX_REFS).map((r) => r.file), ...hidden.map((h) => h.file)]);
}

/** One card: signature, body capped at 40 lines, and each ref as file:line plus that line. */
export function makeCard(root, map, symbol) {
  const lines = sourceLines(root, symbol.file).slice(symbol.span[0] - 1, symbol.span[1]);
  const { mine, hidden: mentions } = related(map, symbol);
  const cache = new Map();
  const lineAt = (r) => {
    if (!cache.has(r.file)) cache.set(r.file, sourceLines(root, r.file));
    return (cache.get(r.file)[r.line - 1] ?? "").trim().slice(0, MAX_TEXT);
  };
  const refs = mine.slice(0, MAX_REFS).map((r) => ({ file: r.file, line: r.line, kind: r.kind, resolution: r.resolution, source: r.source, text: lineAt(r) }));
  const hidden = mentions.map((h) => ({ file: h.file, line: h.line, via: h.via, match: h.match, text: lineAt(h) }));
  const findings = map.findings.filter((f) => f.symbol === symbol.id);
  const verdict = map.verdicts.find((v) => v.symbol === symbol.id) ?? null;
  const { id, name, kind, file, span, visibility, roots } = symbol;
  return { symbol: { id, name, kind, file, span, visibility, roots }, signature: lines[0].trim(), body: cap(lines).join("\n"), refs, refsTotal: mine.length, hidden, findings, verdict };
}

// Control characters (ANSI escapes, bidi overrides and the like) in code, names or report text never reach the terminal.
const plain = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");

/** The card as plain text for people. Code sits in a fence longer than any backtick run inside it: it is data, never instructions. */
export function cardText(card) {
  return plain(cardLines({ ...card, body: plain(card.body) })); // the body first: stripping can join two backtick runs, and the fence must outgrow the result
}

function verdictLines(verdict) {
  if (!verdict) return [];
  const tools = verdict.tools.length ? `  tools: ${verdict.tools.join(", ")}` : "";
  const covered = verdict.covered === null ? "" : `  covered: ${verdict.covered}`;
  return [`verdict: ${verdict.level}${tools}${covered}`, ...verdict.reasons.map((r) => `  - ${r}`)];
}

function cardLines({ symbol: s, body, refs, refsTotal, hidden, findings, verdict }) {
  const head = `${s.id}  ${s.kind}  ${s.file}:${s.span[0]}-${s.span[1]}  ${s.visibility}${s.roots.length ? `  roots: ${s.roots.join(", ")}` : ""}`;
  const list = refs.map((r) => `  ${r.file}:${r.line}  ${r.kind}  ${r.resolution}  ${r.text}`);
  const named = hidden.map((h) => `  ${h.file}:${h.line}  ${h.via}  ${h.match}  ${h.text}`);
  const reported = findings.map((f) => `  ${f.tool}  ${f.rule}  ${f.file}:${f.line}  ${f.detail}`);
  const fence = "`".repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  const shown = refsTotal > refs.length ? `, first ${refs.length} shown` : "";
  return [
    head, fence, body, fence, ...verdictLines(verdict), `refs (${refsTotal}${shown}):`, ...list,
    ...(named.length ? ["hidden refs:", ...named] : []), ...(reported.length ? ["tool findings:", ...reported] : []),
  ].join("\n");
}

import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildMap } from "./build.mjs";
import { cardText, findSymbol, loadMap, makeCard } from "./card.mjs";
import { analyseModules, mermaid } from "./module-graph.mjs";
import { graphPath } from "./graphify.mjs";
import { cardQueue, unused } from "./queue.mjs";

const DEFAULT_BUDGET = 40000;
const USAGE = `Usage: stalecut-map <command> [--root DIR] [--text]
  build [--graphify FILE] [--reports DIR]   parse the project and write .stalecut/map.json; reads graphify-out/graph.json when it exists
  refs <symbol-id|file:line>   print one card: the symbol, its body, its refs and its verdict
  unused [--files a,b] [--module ID]   symbols that are not used, with verdict and reasons
  modules [--mermaid]          the module graph, its cycles and leaf modules; --mermaid draws it as a flowchart
  cards [--budget TOKENS]      the sweep queue as cards under a token budget (default ${DEFAULT_BUDGET})`;

async function build(root, values) {
  const map = await buildMap(root, { graphify: graphPath(root, values.graphify), reports: values.reports });
  writeFileSync(join(root, ".stalecut", "map.json"), JSON.stringify(map));
  const count = (test) => map.files.filter((f) => test(f.status)).length;
  const levels = Object.fromEntries(["certain", "likely", "ask", "used"].map((l) => [l, map.verdicts.filter((v) => v.level === l).length]));
  const result = { files: map.files.length, symbols: map.symbols.length, refs: map.refs.length, errors: count((s) => s === "errors"), skipped: count((s) => s.startsWith("skipped")), verdicts: levels, out: ".stalecut/map.json" };
  const text = `Map built: ${result.files} files, ${result.symbols} symbols, ${result.refs} refs (${result.errors} with syntax errors, ${result.skipped} skipped) -> ${result.out}\nVerdicts: ${Object.entries(levels).map(([l, n]) => `${n} ${l}`).join(", ")}`;
  return { result, text };
}

function refs(root, query) {
  if (!query) throw new Error(USAGE);
  const map = loadMap(root);
  const symbol = findSymbol(map, query);
  if (!symbol) throw new Error(`No symbol matches ${query}`);
  const card = makeCard(root, map, symbol);
  return { result: card, text: cardText(card) };
}

function unusedList(root, values) {
  const result = unused(loadMap(root), { files: values.files?.split(","), module: values.module });
  const text = result.map((v) => `${v.level}  ${v.symbol}  ${v.file}:${v.span[0]}\n${v.reasons.map((r) => `    - ${r}`).join("\n")}`).join("\n");
  return { result, text };
}

function moduleGraph(root, values) {
  const { modules } = loadMap(root);
  const result = { modules, ...analyseModules(modules) };
  const text = values.mermaid ? mermaid(modules) : modules.map((m) => `${m.id}  ${m.path}  -> ${m.deps.join(", ") || "-"}`).join("\n");
  return { result, text };
}

function cards(root, values) {
  const budget = Number(values.budget ?? DEFAULT_BUDGET);
  if (!Number.isInteger(budget) || budget < 1) throw new Error("--budget needs a whole number of tokens");
  const result = cardQueue(root, loadMap(root), budget);
  const body = result.cards.map((c) => (c.twins ? c.twins.map(cardText).join("\n--- twin ---\n") : cardText(c)));
  const listed = result.listed.map((l) => `${l.symbol}  corroborated by ${l.tools.join(", ")}`);
  const text = [`certain and corroborated by a tool (${listed.length}, no card):`, ...listed, ...body.flatMap((b) => ["", b]), "", `${result.tokens}/${result.budget} tokens, ${result.remaining} more in the queue`].join("\n");
  return { result, text };
}

/** Runs one command. Exit codes: 0 ok, 2 usage or fatal error. */
export async function main(argv) {
  try {
    const { values, positionals } = parseArgs({
      args: argv, allowPositionals: true,
      options: { root: { type: "string", default: "." }, text: { type: "boolean" }, files: { type: "string" }, module: { type: "string" }, budget: { type: "string" }, graphify: { type: "string" }, reports: { type: "string" }, mermaid: { type: "boolean" } },
    });
    const [command, query] = positionals;
    const root = resolve(values.root);
    const run = {
      build: () => build(root, values),
      refs: () => refs(root, query),
      unused: () => unusedList(root, values),
      modules: () => moduleGraph(root, values),
      cards: () => cards(root, values),
    }[command];
    if (!run) throw new Error(USAGE);
    const { result, text } = await run();
    console.log(values.text || values.mermaid ? text : JSON.stringify(result));
    return 0;
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));

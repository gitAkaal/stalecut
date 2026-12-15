import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { isMainThread } from "node:worker_threads";
import { buildMap } from "./build.mjs";
import { cardText, findSymbol, makeCard } from "./card.mjs";
import { graphPath } from "./graphify.mjs";
import { insideRoot } from "./inputs.mjs";
import { analyseModules, mermaid } from "./module-graph.mjs";
import { serveJobs } from "./pool.mjs";
import { cardQueue, unused } from "./queue.mjs";
import { loadMap, saveMap } from "./store.mjs";

const DEFAULT_BUDGET = 40000;
const USAGE = `Usage: stalecut-map <command> [--root DIR] [--text]
  build [--graphify FILE] [--reports DIR] [--shard]   parse the project and write .stalecut/map.json (shards in .stalecut/map/ with --shard or above 50000 files); reads graphify-out/graph.json when it exists
  update --files a,b | --stdin   rebuild after a change: only the listed files are read again, the rest comes from the cache
  refs <symbol-id|file:line>   print one card: the symbol, its body, its refs and its verdict
  unused [--files a,b] [--module ID]   symbols that are not used, with verdict and reasons
  modules [--mermaid]          the module graph, its cycles and leaf modules; --mermaid draws it as a flowchart
  cards [--budget TOKENS]      the sweep queue as cards under a token budget (default ${DEFAULT_BUDGET})`;

async function build(root, values, only = null) {
  const map = await buildMap(root, { graphify: graphPath(root, values.graphify), reports: values.reports, only });
  const out = saveMap(root, map, values.shard);
  const count = (test) => map.files.filter((f) => test(f.status)).length;
  const levels = Object.fromEntries(["certain", "likely", "ask", "used"].map((l) => [l, map.verdicts.filter((v) => v.level === l).length]));
  const result = { files: map.files.length, symbols: map.symbols.length, refs: map.refs.length, errors: count((s) => s === "errors"), skipped: count((s) => s.startsWith("skipped")), verdicts: levels, out };
  const text = `Map ${only ? "updated" : "built"}: ${result.files} files, ${result.symbols} symbols, ${result.refs} refs (${result.errors} with syntax errors, ${result.skipped} skipped) -> ${result.out}\nVerdicts: ${Object.entries(levels).map(([l, n]) => `${n} ${l}`).join(", ")}`;
  return { result, text };
}

// The files an update names, from --files or one per line on stdin; each must be inside the root.
function changedFiles(root, values) {
  if (!values.files && !values.stdin) throw new Error(USAGE);
  const list = values.stdin ? readFileSync(0, "utf8").split(/\r?\n/) : values.files.split(",");
  return new Set(list.map((p) => p.trim()).filter(Boolean).map((p) => insideRoot(root, p)));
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
      options: { root: { type: "string", default: "." }, text: { type: "boolean" }, files: { type: "string" }, module: { type: "string" }, budget: { type: "string" }, graphify: { type: "string" }, reports: { type: "string" }, mermaid: { type: "boolean" }, shard: { type: "boolean" }, stdin: { type: "boolean" } },
    });
    const [command, query] = positionals;
    const root = resolve(values.root);
    const run = {
      build: () => build(root, values),
      update: () => build(root, values, changedFiles(root, values)),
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

if (isMainThread) process.exitCode = await main(process.argv.slice(2));
else await serveJobs();

import { readFileSync, realpathSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isMainThread } from "node:worker_threads";
import { checkBaseline, writeBaseline } from "./baseline.mjs";
import { buildMap } from "./build.mjs";
import { cardFiles, cardText, fileOf, findSymbol, makeCard } from "./card.mjs";
import { ensureStore, insideRoot } from "./inputs.mjs";
import { analyseModules, mermaid } from "./module-graph.mjs";
import { serveJobs } from "./pool.mjs";
import { cardQueue, unused } from "./queue.mjs";
import { dropState } from "./state.mjs";
import { decide, readDecisions, settled, writeDecisions } from "./sweep.mjs";
import { loadForCard, loadMap, saveMap } from "./store.mjs";

const DEFAULT_BUDGET = 40000;
const USAGE = `Usage: stalecut-map <command> [--root DIR] [--text]
  build [--graphify FILE] [--reports DIR] [--shard] [--fresh]
      parse the project and write .stalecut/map.json (shards in .stalecut/map/ with --shard or above 100000 symbols and refs);
      --graphify and --reports are read only when named; --fresh drops the parse cache first (use it on a branch that is not yours)
  update --files a,b | --stdin
      rebuild after a change: only the listed files, new files, changed config files and the files that depend on what changed
      are done again; the rest comes from .stalecut/state, and a sharded map is rewritten only where it differs. The result equals a build
  refs <symbol-id|file:line>   print one card: the symbol, its body, its refs and its verdict
  unused [--files a,b] [--module ID] [--dir FOLDER]   symbols that are not used, with verdict and reasons
  modules [--mermaid]          the module graph, its cycles and leaf modules; --mermaid draws it as a flowchart
  baseline write | check --baseline FILE
      write .stalecut/baseline.json from the current findings; check compares with the file you name (a baseline hides findings,
      so none is read by default) and fails (exit 1) on a new or worse finding, or more findings of a rule in a module than the baseline
  cards [--budget TOKENS] [--dir FOLDER] [--resume] [--keep ID] [--delete ID] [--skip ID]
      the sweep queue as cards under a token budget (default ${DEFAULT_BUDGET}); the ids are remembered in
      .stalecut/sweep-state.json, and --resume leaves decided items out`;

async function build(root, values, only = null) {
  if (values.fresh) {
    rmSync(join(root, ".stalecut", "cache"), { recursive: true, force: true });
    dropState(root);
  }
  const built = await buildMap(root, { graphify: values.graphify, reports: values.reports, only });
  const { map } = built;
  const out = await saveMap(root, built, values.shard);
  const count = (test) => map.files.filter((f) => test(f.status)).length;
  const levels = Object.fromEntries(["certain", "likely", "ask", "used"].map((l) => [l, map.verdicts.filter((v) => v.level === l).length]));
  const result = { files: map.files.length, symbols: map.symbols.length, refs: map.refs.length, errors: count((s) => s === "errors"), skipped: count((s) => s.startsWith("skipped")), verdicts: levels, out };
  const stats = `${result.files} files, ${result.symbols} symbols, ${result.refs} refs`;
  const flaws = `${result.errors} with syntax errors, ${result.skipped} skipped`;
  const verdicts = Object.entries(levels).map(([l, n]) => `${n} ${l}`).join(", ");
  const text = `Map ${only ? "updated" : "built"}: ${stats} (${flaws}) -> ${result.out}\nVerdicts: ${verdicts}`;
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
  const { map, symbol } = loadForCard(root, fileOf(query), (m) => findSymbol(m, query), cardFiles);
  if (!symbol) throw new Error(`No symbol matches ${query}`);
  const card = makeCard(root, map, symbol);
  return { result: card, text: cardText(card) };
}

// The --dir folder as a path relative to the root, or null.
const folder = (root, dir) => {
  const rel = dir ? insideRoot(root, dir) : ".";
  return rel === "." ? null : rel.replace(/\/$/, "");
};

function unusedList(root, values) {
  const result = unused(loadMap(root), { files: values.files?.split(","), module: values.module, dir: folder(root, values.dir) });
  const text = result.map((v) => `${v.level}  ${v.symbol}  ${v.file}:${v.span[0]}\n${v.reasons.map((r) => `    - ${r}`).join("\n")}`).join("\n");
  return { result, text };
}

function moduleGraph(root, values) {
  const { modules } = loadMap(root);
  const result = { modules, ...analyseModules(modules) };
  const text = values.mermaid ? mermaid(modules) : modules.map((m) => `${m.id}  ${m.path}  -> ${m.deps.join(", ") || "-"}`).join("\n");
  return { result, text };
}

function baseline(root, action, file) {
  if (!["write", "check"].includes(action)) throw new Error(USAGE);
  const map = loadMap(root);
  if (action === "write") {
    const written = writeBaseline(root, map);
    return { result: { written }, text: `Baseline written: ${written} findings -> .stalecut/baseline.json` };
  }
  if (!file) throw new Error("baseline check needs --baseline FILE: the baseline is read only from a file you name, for example one taken from the base branch.");
  const result = checkBaseline(root, map, file);
  const line = (item) => `  ${item.rule}  ${item.symbol ?? item.key}`;
  const trend = Object.entries(result.counts).map(([module, rules]) => `  ${module}: ${Object.entries(rules).map(([rule, [was, now]]) => `${rule} ${was} -> ${now}`).join(", ")}`);
  const worse = result.worse.map((w) => `${line(w)}  (${w.was} -> ${w.size} lines)`);
  const over = result.over.map((o) => `  ${o.module}  ${o.rule}  ${o.baseline} -> ${o.now}`);
  const text = [
    result.ok ? "Baseline check passed." : "Baseline check FAILED.",
    ...(result.new.length ? ["new:", ...result.new.map(line)] : []),
    ...(worse.length ? ["worse:", ...worse] : []),
    ...(over.length ? ["over the baseline:", ...over] : []),
    "findings per module (baseline -> now):",
    ...trend,
  ].join("\n");
  return { result, text, status: result.ok ? 0 : 1 };
}

function cards(root, values) {
  const budget = Number(values.budget ?? DEFAULT_BUDGET);
  if (!Number.isInteger(budget) || budget < 1) throw new Error("--budget needs a whole number of tokens");
  const map = loadMap(root);
  const decisions = decide(values.resume ? readDecisions(root) : {}, map, { keep: values.keep, delete: values.delete, skip: values.skip });
  const result = { ...cardQueue(root, map, budget, { dir: folder(root, values.dir), settled: settled(decisions, map) }), decided: Object.keys(writeDecisions(root, decisions, map)).length };
  const body = result.cards.map((c) => (c.twins ? c.twins.map(cardText).join("\n--- twin ---\n") : cardText(c)));
  const text = [...body.flatMap((b) => ["", b]), "", `${result.tokens}/${result.budget} tokens, ${result.remaining} more in the queue, ${result.decided} decided`].join("\n");
  return { result, text };
}

/** Runs one command. Exit codes: 0 ok, 2 usage or fatal error. */
async function main(argv) {
  try {
    const { values, positionals } = parseArgs({
      args: argv, allowPositionals: true,
      options: {
        root: { type: "string", default: "." },
        text: { type: "boolean" },
        files: { type: "string" },
        module: { type: "string" },
        budget: { type: "string" },
        graphify: { type: "string" },
        reports: { type: "string" },
        mermaid: { type: "boolean" },
        shard: { type: "boolean" },
        fresh: { type: "boolean" },
        baseline: { type: "string" },
        stdin: { type: "boolean" },
        dir: { type: "string" },
        resume: { type: "boolean" },
        keep: { type: "string", multiple: true },
        delete: { type: "string", multiple: true },
        skip: { type: "string", multiple: true },
      },
    });
    const [command, query] = positionals;
    const root = realpathSync(resolve(values.root));
    ensureStore(root); // first: the link check comes before anything is created or deleted (`build --fresh` included)
    const run = {
      build: () => build(root, values),
      update: () => build(root, values, changedFiles(root, values)),
      refs: () => refs(root, query),
      unused: () => unusedList(root, values),
      modules: () => moduleGraph(root, values),
      baseline: () => baseline(root, query, values.baseline),
      cards: () => cards(root, values),
    }[command];
    if (!run) throw new Error(USAGE);
    const { result, text, status = 0 } = await run();
    console.log(values.text || values.mermaid ? text : JSON.stringify(result));
    return status;
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

if (isMainThread) process.exitCode = await main(process.argv.slice(2));
else await serveJobs();

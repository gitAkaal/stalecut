import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildMap } from "./build.mjs";
import { cardText, findSymbol, loadMap, makeCard } from "./card.mjs";

const USAGE = `Usage: stalecut-map <command> [--root DIR] [--text]
  build                        parse the project and write .stalecut/map.json
  refs <symbol-id|file:line>   print one card: the symbol, its body and every reference to it`;

async function build(root) {
  const map = await buildMap(root);
  writeFileSync(join(root, ".stalecut", "map.json"), JSON.stringify(map));
  const count = (test) => map.files.filter((f) => test(f.status)).length;
  const result = { files: map.files.length, symbols: map.symbols.length, refs: map.refs.length, errors: count((s) => s === "errors"), skipped: count((s) => s.startsWith("skipped")), out: ".stalecut/map.json" };
  const text = `Map built: ${result.files} files, ${result.symbols} symbols, ${result.refs} refs (${result.errors} with syntax errors, ${result.skipped} skipped) -> ${result.out}`;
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

/** Runs one command. Exit codes: 0 ok, 2 usage or fatal error. */
export async function main(argv) {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { root: { type: "string", default: "." }, text: { type: "boolean" } } });
    const [command, query] = positionals;
    const root = resolve(values.root);
    if (command !== "build" && command !== "refs") throw new Error(USAGE);
    const { result, text } = command === "build" ? await build(root) : refs(root, query);
    console.log(values.text ? text : JSON.stringify(result));
    return 0;
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));

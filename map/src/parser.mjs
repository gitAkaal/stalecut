import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Language, Parser } from "web-tree-sitter";

const wasmPath = (name) => fileURLToPath(new URL(`./wasm/${name}`, import.meta.url));
const PARSE_TIMEOUT_MS = 5000;

/**
 * Loads the WASM runtime and returns `parse(lang, text)`. Grammars load lazily, one per language.
 * `parse` returns a tree, or null when the parse took longer than the timeout.
 */
export async function createParser() {
  await Parser.init({ locateFile: wasmPath });
  const parsers = new Map();
  const parserFor = async (lang) => {
    if (!parsers.has(lang.name)) {
      const parser = new Parser();
      parser.setLanguage(await Language.load(readFileSync(wasmPath(lang.wasm))));
      parsers.set(lang.name, parser);
    }
    return parsers.get(lang.name);
  };
  return async (lang, text) => {
    const parser = await parserFor(lang);
    const deadline = Date.now() + PARSE_TIMEOUT_MS;
    return parser.parse(text, null, { progressCallback: () => Date.now() > deadline });
  };
}

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { LANGS } from "./langs.mjs";

const SKIP_DIRS = new Set([
  "node_modules", "vendor", ".git", ".stalecut", ".venv", "venv", "__pycache__", ".gradle", ".idea",
  "dist", "out", "coverage", ".next",
]);
// Build output is skipped, except the `generated*` folders where annotation processors write sources.
const BUILD_OUTPUT = new Set(["build", "target"]);
const MAX_BYTES = 1_000_000;
const MINIFIED_LINE = 300;
const byExt = new Map(LANGS.flatMap((lang) => lang.exts.map((ext) => [ext, lang])));

/**
 * Lists supported source files under `root` (relative paths with `/`), never following symlinks.
 * Other files for which `wants(path)` is true are listed with `lang: null` (config files for the hidden-reference rules).
 */
export function listFiles(root, wants = () => false) {
  const found = [];
  const walk = (rel, generatedOnly) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (generatedOnly && !(entry.isDirectory() && entry.name.startsWith("generated"))) continue;
      if (entry.isDirectory()) {
        if (BUILD_OUTPUT.has(entry.name)) walk(path, true);
        else if (!SKIP_DIRS.has(entry.name)) walk(path, false);
      } else if (byExt.has(extname(entry.name))) {
        found.push({ path, lang: byExt.get(extname(entry.name)) });
      } else if (wants(path)) {
        found.push({ path, lang: null });
      }
    }
  };
  walk("", false);
  return found.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Reads a file: its SHA-256, plus either `text` worth parsing or `skipped` with the reason. */
export function readSource(root, path) {
  const bytes = readFileSync(join(root, path));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length > MAX_BYTES) return { sha256, skipped: "size" };
  const text = bytes.toString("utf8");
  return text.length / text.split("\n").length > MINIFIED_LINE ? { sha256, skipped: "minified" } : { sha256, text };
}

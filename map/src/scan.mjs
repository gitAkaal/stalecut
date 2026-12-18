import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";
import { isBuildFile } from "./build-files.mjs";
import { hashFile, regularFile } from "./inputs.mjs";
import { LANGS } from "./langs.mjs";

const SKIP_DIRS = new Set(["node_modules", ".git", ".stalecut", ".venv", "venv", "__pycache__", ".gradle", ".idea", ".next"]);
// Stalecut's own install (the map bundle and references) is not the project's code.
const SKIP_PATHS = new Set([".claude/skills/stalecut", ".agents/skills/stalecut"]);
// Output and vendored folders are skipped only at the project root or beside a build file (a module root); deeper, a folder
// of that name may hold real code, and skipping it would hide callers.
const OUTPUT_DIRS = new Set(["vendor", "dist", "out", "coverage"]);
// Build output is skipped, except the `generated*` folders where annotation processors write sources.
const BUILD_OUTPUT = new Set(["build", "target"]);
const MAX_BYTES = 1_000_000;
const MINIFIED_LINE = 300;
const byExt = new Map(LANGS.flatMap((lang) => lang.exts.map((ext) => [ext, lang])));

/**
 * Lists supported source files under `root` (relative paths with `/`): regular files in real folders only, never a link,
 * pipe or device.
 * Other files for which `wants(path)` is true are listed with `lang: null` (config files for the hidden-reference rules).
 */
export function listFiles(root, wants = () => false) {
  const found = [];
  const walk = (rel, generatedOnly) => {
    const entries = readdirSync(join(root, rel), { withFileTypes: true });
    const moduleRoot = rel === "" || entries.some((e) => e.isFile() && isBuildFile(e.name));
    for (const entry of entries) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (generatedOnly && !(entry.isDirectory() && entry.name.startsWith("generated"))) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;
      if (entry.isDirectory()) {
        if (BUILD_OUTPUT.has(entry.name)) walk(path, true);
        else if (!SKIP_DIRS.has(entry.name) && !SKIP_PATHS.has(path) && !(moduleRoot && OUTPUT_DIRS.has(entry.name))) walk(path, false);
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

/** Reads a regular file: its SHA-256, plus either `text` worth parsing or `skipped` with the reason. A file over the size limit is hashed in chunks, never read whole. */
export function readSource(root, path) {
  const { full, size } = regularFile(root, path);
  if (size > MAX_BYTES) return { sha256: hashFile(full), skipped: "size" };
  const bytes = readFileSync(full);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const text = bytes.toString("utf8");
  return text.length / text.split("\n").length > MINIFIED_LINE ? { sha256, skipped: "minified" } : { sha256, text };
}

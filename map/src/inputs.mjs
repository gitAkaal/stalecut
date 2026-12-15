import { readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

/** Largest report or graph file the map reads. Larger files are refused, not truncated. */
export const MAX_INPUT_BYTES = 64 * 1024 * 1024;

/** `path` made relative to `root` with `/`, or an error when it points outside the root. Inputs never come from outside the project. */
export function insideRoot(root, path) {
  const full = resolve(root, path);
  const rel = relative(resolve(root), full);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${path} is outside the project root`);
  return rel.split("\\").join("/") || ".";
}

/** Reads a report or graph file as text, with the size cap. */
export function readInput(root, path) {
  const rel = insideRoot(root, path);
  const size = statSync(resolve(root, rel)).size;
  if (size > MAX_INPUT_BYTES) throw new Error(`${rel} is ${size} bytes; the limit is ${MAX_INPUT_BYTES}`);
  return { path: rel, text: readFileSync(resolve(root, rel), "utf8") };
}

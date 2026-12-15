import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const skillMap = fileURLToPath(new URL("../../skills/stalecut/map/", import.meta.url));
export const fixture = (name) => fileURLToPath(new URL(`../../benchmark/map-fixtures/${name}/`, import.meta.url));
export const tempDir = () => mkdtempSync(join(tmpdir(), "stalecut-test-"));

/** Writes { path: text } into a new temp folder and returns it. */
export function project(files) {
  const root = tempDir();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Runs the shipped launcher. Returns { status, stdout, stderr }. */
export function run(args, { launcher = join(skillMap, "stalecut-map.mjs"), cwd } = {}) {
  const done = spawnSync(process.execPath, [launcher, ...args], { encoding: "utf8", cwd });
  return { status: done.status, stdout: done.stdout, stderr: done.stderr };
}

const built = new Map();

/** Copies a benchmark fixture to a temp folder, builds its map once and returns { root, map }. */
export function buildFixture(name) {
  if (!built.has(name)) {
    const root = tempDir();
    cpSync(fixture(name), root, { recursive: true });
    execFileSync(process.execPath, [join(skillMap, "stalecut-map.mjs"), "build", "--root", root]);
    built.set(name, { root, map: JSON.parse(readFileSync(join(root, ".stalecut", "map.json"), "utf8")) });
  }
  return built.get(name);
}

/** Code refs of a symbol: resolved to it, or the same name left unbound. */
export const codeRefs = (map, symbol) => map.refs.filter((r) => r.to === symbol.id || (r.to === null && r.name === symbol.name));

/** Builds the map of a temp folder and returns it. */
export function buildMap(root) {
  const done = run(["build", "--root", root]);
  if (done.status !== 0) throw new Error(done.stderr);
  return JSON.parse(readFileSync(join(root, ".stalecut", "map.json"), "utf8"));
}

/**
 * Ids a first verdict pass would call certain (docs/reference-map.md): no code refs, no hidden refs, no roots,
 * and the file parsed without errors. The verdict stage replaces this; the benchmark scores it meanwhile.
 */
export function certainIds(map) {
  const status = new Map(map.files.map((f) => [f.path, f.status]));
  return map.symbols
    .filter((s) => status.get(s.file) === "parsed" && s.roots.length === 0 && codeRefs(map, s).length === 0 &&
      !map.hidden.some((h) => h.to === s.id || (h.to === null && h.name === s.name)))
    .map((s) => s.id);
}

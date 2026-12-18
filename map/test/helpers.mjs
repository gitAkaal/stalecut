import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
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
export function run(args, { launcher = join(skillMap, "stalecut-map.mjs"), cwd, input, env } = {}) {
  const done = spawnSync(process.execPath, [launcher, ...args], { encoding: "utf8", cwd, input, env: env && { ...process.env, ...env } });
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

/** Ids the map marks certain. */
export const certainIds = (map) => map.verdicts.filter((v) => v.level === "certain").map((v) => v.symbol);

/** A directory link: a junction on Windows (no privilege needed), a symlink elsewhere. */
export function link(target, path) {
  symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
}

/** The program without the launcher, so the core's own checks are tested alone. */
export const core = join(skillMap, "stalecut-map.core.mjs");

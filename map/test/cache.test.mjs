import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { project, run } from "./helpers.mjs";

const A = "export function alpha() {\n  return beta();\n}\nexport function beta() {\n  return 1;\n}\n";
const B = "import { alpha } from './a';\nalpha();\nexport function gamma() {\n  return 2;\n}\n";
const FILES = { "src/a.ts": A, "src/b.ts": B };

const mapOf = (root) => JSON.parse(readFileSync(join(root, ".stalecut", "map.json"), "utf8"));
const levelOf = (map, name) => map.verdicts.find((v) => v.symbol.endsWith(`#${name}`)).level;
const entries = (root) => readdirSync(join(root, ".stalecut", "cache"), { recursive: true }).filter((f) => f.endsWith(".gz"));
const built = (root, ...args) => {
  const done = run([...args, "--root", root]);
  assert.equal(done.status, 0, done.stderr);
  return done;
};

test("a second build reads every parse from the cache and gives the same map", () => {
  const root = project(FILES);
  built(root, "build");
  const first = mapOf(root);
  assert.equal(entries(root).length, 2);
  const before = entries(root);
  built(root, "build");
  const again = mapOf(root);
  assert.deepEqual({ ...again, builtAt: 0 }, { ...first, builtAt: 0 });
  assert.deepEqual(entries(root), before);
});

test("a changed file is parsed again, and entries of files that are gone are pruned", () => {
  const root = project(FILES);
  built(root, "build");
  writeFileSync(join(root, "src/b.ts"), `${B}export function delta() {\n  return 3;\n}\n`);
  built(root, "build");
  assert.ok(mapOf(root).symbols.some((s) => s.name === "delta"));
  assert.equal(entries(root).length, 2);
  rmSync(join(root, "src/b.ts"));
  built(root, "build");
  assert.equal(entries(root).length, 1);
  assert.equal(levelOf(mapOf(root), "alpha"), "likely", "exported, so at most likely");
});

test("update reads only the listed files and takes the rest from the cache", () => {
  const root = project(FILES);
  built(root, "build");
  appendFileSync(join(root, "src/b.ts"), "export function delta() {\n  return 3;\n}\n");
  appendFileSync(join(root, "src/a.ts"), "export function omega() {\n  return 4;\n}\n");
  built(root, "update", "--files", "src/b.ts");
  const names = mapOf(root).symbols.map((s) => s.name);
  assert.ok(names.includes("delta"), "listed file is read again");
  assert.ok(!names.includes("omega"), "unlisted file is vouched for");
  built(root, "build");
  assert.ok(mapOf(root).symbols.some((s) => s.name === "omega"), "a plain build still sees every change");
});

test("update takes the list from stdin, and refuses to run without an earlier build or a list", () => {
  const root = project(FILES);
  assert.equal(run(["update", "--files", "src/a.ts", "--root", root]).status, 2);
  built(root, "build");
  assert.equal(run(["update", "--root", root]).status, 2);
  assert.equal(run(["update", "--files", "../elsewhere.ts", "--root", root]).status, 2);
  appendFileSync(join(root, "src/a.ts"), "export function omega() {\n  return 4;\n}\n");
  const done = run(["update", "--stdin", "--root", root], { input: "src/a.ts\n" });
  assert.equal(done.status, 0, done.stderr);
  assert.ok(mapOf(root).symbols.some((s) => s.name === "omega"));
});

test("a file touched without a change keeps its cache entry; a stat-trusted file is not read again", () => {
  const root = project(FILES);
  built(root, "build");
  const before = entries(root);
  const old = new Date(Date.now() - 3_600_000);
  utimesSync(join(root, "src/a.ts"), old, old);
  built(root, "build");
  assert.deepEqual(entries(root), before);
  const index = JSON.parse(readFileSync(join(root, ".stalecut", "cache", "index.json"), "utf8"));
  assert.deepEqual(Object.keys(index.files).sort(), ["src/a.ts", "src/b.ts"]);
});

test("--shard writes JSON lines that every command reads, and a plain build replaces them", () => {
  const root = project(FILES);
  built(root, "build", "--shard");
  const dir = join(root, ".stalecut", "map");
  assert.ok(existsSync(join(dir, "meta.json")) && readdirSync(dir).some((n) => /^symbols-\d\d\.jsonl$/.test(n)));
  assert.ok(!existsSync(join(root, ".stalecut", "map.json")));
  const cards = JSON.parse(built(root, "cards").stdout);
  assert.ok(cards.cards.length >= 1);
  assert.ok(JSON.parse(built(root, "unused").stdout).some((v) => v.symbol.endsWith("#gamma")));
  built(root, "build");
  assert.ok(existsSync(join(root, ".stalecut", "map.json")) && !existsSync(dir));
  assert.ok(JSON.parse(built(root, "unused").stdout).some((v) => v.symbol.endsWith("#gamma")));
});

test("a card from a sharded map is the same card as from the single file, and a stale file it shows is refused", () => {
  const root = project(FILES);
  built(root, "build");
  const id = JSON.parse(built(root, "unused").stdout)[0].symbol;
  const single = built(root, "refs", id).stdout;
  built(root, "build", "--shard");
  assert.equal(built(root, "refs", id).stdout, single);
  const file = id.slice(id.indexOf(":") + 1, id.indexOf("#"));
  writeFileSync(join(root, file), `${readFileSync(join(root, file), "utf8")}// edited\n`);
  assert.equal(run(["refs", id, "--root", root]).status, 2);
});

test("a damaged cache entry is rebuilt, not trusted", () => {
  const root = project(FILES);
  built(root, "build");
  const file = join(root, ".stalecut", "cache", entries(root)[0]);
  writeFileSync(file, "not gzip");
  built(root, "build");
  assert.equal(mapOf(root).symbols.length, 3);
});

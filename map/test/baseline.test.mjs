import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { project, run } from "./helpers.mjs";

const MAIN = 'import { used } from "./lib";\nused();\n';
const LIB = "export function used() {\n  return 1;\n}\nexport function dead() {\n  return 2;\n}\n";
const FILES = { "src/main.ts": MAIN, "src/lib.ts": LIB };

const go = (root, ...args) => {
  const build = run(["build", "--root", root]);
  assert.equal(build.status, 0, build.stderr);
  return run([...args, "--root", root]);
};
const BASE = ".stalecut/baseline.json";
const edit = (root, path, text) => writeFileSync(join(root, path), text);
const baselineOf = (root) => JSON.parse(readFileSync(join(root, ".stalecut", "baseline.json"), "utf8"));

test("check needs a baseline; write lists the findings without dates or line numbers", () => {
  const root = project(FILES);
  assert.equal(go(root, "baseline", "check").status, 2);
  const done = go(root, "baseline", "write");
  assert.equal(done.status, 0, done.stderr);
  const { items } = baselineOf(root);
  assert.deepEqual(items.map((i) => [i.rule, i.symbol]), [["unused", "ts:src/lib.ts#dead"]]);
  assert.deepEqual(Object.keys(items[0]).sort(), ["fingerprint", "key", "module", "rule", "size", "symbol"]);
  assert.equal(go(root, "baseline", "check", "--baseline", BASE).status, 0);
  assert.equal(go(root, "baseline", "frobnicate").status, 2);
});

test("a new finding fails the check; removing one passes and shows the trend", () => {
  const root = project(FILES);
  go(root, "baseline", "write");
  edit(root, "src/lib.ts", `${LIB}export function fresh() {\n  return 3;\n}\n`);
  const failed = go(root, "baseline", "check", "--baseline", BASE);
  assert.equal(failed.status, 1);
  const result = JSON.parse(failed.stdout);
  assert.deepEqual(result.new.map((i) => i.symbol), ["ts:src/lib.ts#fresh"]);
  assert.deepEqual(result.over.map((o) => [o.rule, o.baseline, o.now]), [["unused", 1, 2]]);
  edit(root, "src/lib.ts", "export function used() {\n  return 1;\n}\n");
  const passed = go(root, "baseline", "check", "--baseline", BASE, "--text");
  assert.equal(passed.status, 0);
  assert.match(passed.stdout, /unused 1 -> 0/);
});

test("a baseline finding survives a move and a reformat, and fails only when a change makes it bigger", () => {
  const root = project(FILES);
  go(root, "baseline", "write");
  mkdirSync(join(root, "src", "moved"));
  renameSync(join(root, "src/lib.ts"), join(root, "src/moved/lib.ts"));
  edit(root, "src/main.ts", 'import { used } from "./moved/lib";\nused();\n');
  assert.equal(go(root, "baseline", "check", "--baseline", BASE).status, 0, "moved file");
  edit(root, "src/moved/lib.ts", "export function used() {\n  return 1;\n}\nexport function dead() {\n    return 2;\n}\n");
  assert.equal(go(root, "baseline", "check", "--baseline", BASE).status, 0, "reformatted");
  edit(root, "src/moved/lib.ts", "export function used() {\n  return 1;\n}\nexport function dead() {\n  const a = 2;\n  return a;\n}\n");
  const worse = go(root, "baseline", "check", "--baseline", BASE);
  assert.equal(worse.status, 1, "touched and bigger");
  assert.deepEqual(JSON.parse(worse.stdout).worse.map((w) => [w.symbol, w.was, w.size]), [["ts:src/moved/lib.ts#dead", 3, 4]]);
  edit(root, "src/moved/lib.ts", "export function used() {\n  return 1;\n}\nexport function dead() {\n  return 3;\n}\n");
  assert.equal(go(root, "baseline", "check", "--baseline", BASE).status, 0, "touched and not bigger");
});

test("a baseline is never read unless it is named: a shipped file cannot hide a finding", () => {
  const root = project(FILES);
  go(root, "baseline", "write");
  edit(root, "src/lib.ts", `${LIB}export function planted() {\n  return 3;\n}\n`);
  const bare = go(root, "baseline", "check");
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /needs --baseline FILE/);
  const named = go(root, "baseline", "check", "--baseline", BASE);
  assert.equal(named.status, 1, "the planted finding is new against the named baseline");
  edit(root, "base.json", "{\"schema\":1,\"items\":[{\"fingerprint\":1}]}");
  assert.equal(go(root, "baseline", "check", "--baseline", "base.json").status, 2, "a baseline of the wrong shape is refused");
});

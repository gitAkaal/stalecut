import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { project, run } from "./helpers.mjs";

const dead = (name) => `export function ${name}() {\n  return 1;\n}\n`;
const FILES = { "src/a/one.ts": dead("oneA") + dead("oneB"), "src/b/two.ts": dead("twoA"), "src/main.ts": "export function main() {\n  return 0;\n}\nmain();\n" };
const id = (file, name) => `ts:${file}#${name}`;

const cards = (root, ...args) => {
  const done = run(["cards", "--root", root, ...args]);
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout);
};
const names = (result) => result.cards.map((c) => c.symbol.name).sort();
const build = (root) => assert.equal(run(["build", "--root", root]).status, 0);
const state = (root) => JSON.parse(readFileSync(join(root, ".stalecut", "sweep-state.json"), "utf8"));

test("--dir keeps a sweep to one folder, for cards and unused", () => {
  const root = project(FILES);
  build(root);
  assert.deepEqual(names(cards(root, "--dir", "src/a")), ["oneA", "oneB"]);
  assert.deepEqual(names(cards(root, "--dir", "src/b/")), ["twoA"]);
  assert.deepEqual(names(cards(root, "--dir", ".")), ["oneA", "oneB", "twoA"]);
  const list = JSON.parse(run(["unused", "--dir", "src/b", "--root", root]).stdout);
  assert.deepEqual(list.map((v) => v.symbol), [id("src/b/two.ts", "twoA")]);
  assert.equal(run(["cards", "--dir", "../x", "--root", root]).status, 2);
});

test("--resume leaves decided items out and keeps going where the sweep stopped", () => {
  const root = project(FILES);
  build(root);
  const first = cards(root, "--budget", "1");
  assert.equal(first.cards.length, 1, "a budget smaller than one card still gives one, so the queue always shrinks");
  assert.ok(first.tokens > first.budget && first.remaining > 0);
  const all = cards(root, "--keep", id("src/a/one.ts", "oneA"), "--delete", id("src/b/two.ts", "twoA"));
  assert.equal(all.decided, 2);
  assert.deepEqual(names(all), ["oneB"], "decisions count at once");
  assert.equal(cards(root).decided, 0, "without --resume the sweep starts again");
  cards(root, "--keep", id("src/a/one.ts", "oneA"), "--delete", id("src/b/two.ts", "twoA"));
  const next = cards(root, "--resume");
  assert.deepEqual(names(next), ["oneB"]);
  assert.deepEqual(Object.values(state(root).decisions).map((d) => d.decision).sort(), ["delete", "keep"]);
  assert.deepEqual(names(cards(root, "--resume", "--skip", id("src/a/one.ts", "oneB"))), []);
});

test("--resume cards an item again when its file changed, and forgets symbols that are gone", () => {
  const root = project(FILES);
  build(root);
  cards(root, "--keep", id("src/a/one.ts", "oneA"), "--delete", id("src/b/two.ts", "twoA"));
  appendFileSync(join(root, "src/a/one.ts"), "// touched\n");
  build(root);
  assert.deepEqual(names(cards(root, "--resume")), ["oneA", "oneB"]);
  assert.ok(state(root).decisions[id("src/b/two.ts", "twoA")]);
  writeFileSync(join(root, "src/b/two.ts"), dead("twoB"));
  build(root);
  cards(root, "--resume");
  assert.deepEqual(Object.keys(state(root).decisions), [id("src/a/one.ts", "oneA")]);
});

test("a decision needs a symbol of the map; a damaged state file stops the sweep", () => {
  const root = project(FILES);
  build(root);
  assert.equal(run(["cards", "--keep", "ts:nope#x", "--root", root]).status, 2);
  cards(root, "--keep", id("src/a/one.ts", "oneA"));
  appendFileSync(join(root, ".stalecut", "sweep-state.json"), "{");
  assert.equal(run(["cards", "--resume", "--root", root]).status, 2);
});

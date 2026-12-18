import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { assemble, refObject } from "../src/generation.mjs";
import { writeSeal } from "../src/seal.mjs";
import { readState, statePaths, writeState } from "../src/state.mjs";
import { LANGS } from "../src/langs.mjs";
import { project, run, tempDir } from "./helpers.mjs";
import { writeStore } from "../src/inputs.mjs";

const LANG = LANGS.find((l) => l.name === "typescript");
const symbol = (path, name) => ({ id: `ts:${path}#${name}`, name, kind: "function", file: path, span: [1, 2], visibility: "public", roots: [], overrides: [], fingerprint: "ab" });
const ref = (file, from, to, name, line) => ({ from, to, kind: "call", file, resolution: to ? "resolved" : "name", source: "parser", name, line });
const row = (path, symbols, refs, extra = {}) => ({ path, lang: LANG, sha256: "0".repeat(64), status: "parsed", stat: null, symbols, namespace: null, defaultExport: null, contracts: [], refs, hidden: [], keys: ["N:x"], deps: [], ...extra });
const rows = () => [
  row("a.ts", [symbol("a.ts", "one"), symbol("a.ts", "two")], [ref("a.ts", "ts:a.ts#one", "ts:a.ts#two", "two", 3)]),
  { ...row("conf.xml", [], []), lang: null, sha256: null, status: null, stat: [1, 2, 3], hidden: [{ to: null, name: "one", via: "config", file: "conf.xml", line: 1, match: "exact" }] },
  row("b.ts", [symbol("b.ts", "three")], [ref("b.ts", "ts:b.ts#three", "ts:a.ts#one", "one", 5), ref("b.ts", null, null, "ghost", 7)]),
];
const refsOf = (gen) => Array.from({ length: gen.refs.count }, (_, k) => refObject(gen, k));
const withState = (gen) => {
  const root = tempDir();
  mkdirSync(join(root, ".stalecut"));
  writeSeal(root, writeState(root, { generated: false, ...gen }, false));
  return root;
};

test("a generation survives the state: rows, symbols, refs as the objects the map holds, names, hidden references", () => {
  const gen = assemble(rows(), null);
  gen.generated = true;
  const back = readState(withState(gen));
  assert.equal(back.generated, true);
  assert.deepEqual(refsOf(back.gen), refsOf(gen));
  assert.equal(refsOf(gen)[1].to, "ts:a.ts#one");
  assert.deepEqual(back.gen.symbols, gen.symbols);
  assert.deepEqual(back.gen.rows.map((r) => [r.path, r.lang?.name ?? null, r.status, r.stat, r.keys, r.hidden.length]), gen.rows.map((r) => [r.path, r.lang?.name ?? null, r.status, r.stat, r.keys, r.hidden.length]));
  assert.deepEqual(back.gen.names, gen.names);
});

test("reusing rows of the last generation gives the generation a fresh assembly gives, also when a row before them grew", () => {
  const before = assemble(rows(), null);
  const next = rows();
  next[0].symbols.unshift(symbol("a.ts", "zero"));
  next[0].refs.push(ref("a.ts", "ts:a.ts#zero", "ts:a.ts#one", "one", 9));
  const fresh = assemble(next, before);
  const reusedRows = rows().map((r, i) => (i === 0 ? { ...next[0] } : { ...r, refs: undefined, symbols: before.rows[i].symbols, reuse: i }));
  const reused = assemble(reusedRows, before);
  assert.deepEqual(refsOf(reused), refsOf(fresh));
  assert.equal(refsOf(reused).find((r) => r.file === "b.ts" && r.line === 5).to, "ts:a.ts#one", "a ref into the row that was redone is found by id");
  const gone = next.filter((r) => r.path !== "a.ts");
  assert.throws(() => assemble(gone.map((r) => ({ ...r, refs: undefined, reuse: before.rows.findIndex((x) => x.path === r.path) })), before), /does not match/);
});

test("a state that was edited, copied to another checkout or written by another program is not read", () => {
  const root = withState(assemble(rows(), null));
  assert.ok(readState(root));
  const [meta] = statePaths();
  const copy = tempDir();
  cpSync(join(root, ".stalecut"), join(copy, ".stalecut"), { recursive: true, preserveTimestamps: true });
  assert.equal(readState(copy), null, "a copy has other inodes and changed times");
  writeFileSync(join(root, meta), readFileSync(join(root, meta)));
  assert.equal(readState(root), null, "an edit in place moves the changed time");
  const other = withState(assemble(rows(), null));
  writeStore(other, meta, JSON.stringify({ ...JSON.parse(readFileSync(join(other, meta), "utf8")), key: { build: "another program", schema: 2 } }));
  writeSeal(other, statePaths());
  assert.equal(readState(other), null, "sealed but written by another build");
});

test("build writes a sealed state, a build with a graph or reports writes none, and --fresh starts over", () => {
  const root = project({ "src/a.ts": "export function a() {\n  return b();\n}\nfunction b() {\n  return 1;\n}\n" });
  const state = join(root, ".stalecut", "state");
  assert.equal(run(["build", "--root", root]).status, 0);
  assert.deepEqual(readdirSync(state).sort(), ["hidden.json", "meta.json", "refs.bin", "symbols.json"]);
  const seal = JSON.parse(readFileSync(join(root, ".stalecut", "seal.json"), "utf8"));
  assert.ok(statePaths().every((p) => Object.hasOwn(seal, p)));
  writeFileSync(join(root, "graph.json"), JSON.stringify({ graph: { schema_version: 1 }, nodes: [], links: [] }));
  assert.equal(run(["build", "--graphify", "graph.json", "--root", root]).status, 0);
  assert.ok(!existsSync(state), "a state with a graph in it would carry it into later runs");
  assert.equal(run(["build", "--fresh", "--root", root]).status, 0);
  assert.ok(existsSync(state));
});

test("a state that is sealed but does not have the shape it is written with is not read: short ref columns, a ref to a symbol that is not there, rows that do not tile", () => {
  const damage = {
    "short columns": (root) => writeStore(root, statePaths()[1], readFileSync(join(root, statePaths()[1])).subarray(1)),
    "ref out of range": (root) => {
      const bytes = Buffer.from(readFileSync(join(root, statePaths()[1])));
      bytes.writeInt32LE(999, 0);
      writeStore(root, statePaths()[1], bytes);
    },
    "rows apart": (root) => {
      const meta = JSON.parse(readFileSync(join(root, statePaths()[0]), "utf8"));
      meta.rows[1].symStart += 1;
      writeStore(root, statePaths()[0], JSON.stringify(meta));
    },
    "name not a string": (root) => {
      const meta = JSON.parse(readFileSync(join(root, statePaths()[0]), "utf8"));
      meta.names[0] = 5;
      writeStore(root, statePaths()[0], JSON.stringify(meta));
    },
  };
  for (const [what, change] of Object.entries(damage)) {
    const root = withState(assemble(rows(), null));
    assert.ok(readState(root), what);
    change(root);
    writeSeal(root, statePaths());
    assert.equal(readState(root), null, what);
  }
});

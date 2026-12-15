import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import Ajv from "ajv";
import { buildFixture, buildMap, codeRefs, fixture, project } from "./helpers.mjs";

const schema = JSON.parse(readFileSync(new URL("../../docs/reference-map.schema.json", import.meta.url), "utf8"));
const validate = new Ajv({ strict: true }).compile(schema);

for (const name of ["ts", "python", "go"]) {
  const { map } = buildFixture(name);
  const key = JSON.parse(readFileSync(`${fixture(name)}answer-key.json`, "utf8"));
  const symbol = (id) => map.symbols.find((s) => s.id === id);

  test(`${name}: the map matches the schema and parsed every file`, () => {
    assert.equal(validate(map), true, JSON.stringify(validate.errors?.slice(0, 3)));
    assert.ok(map.files.length > 0 && map.files.every((f) => f.status === "parsed"));
    assert.equal(new Set(map.symbols.map((s) => s.id)).size, map.symbols.length);
  });

  test(`${name}: every answer-key symbol is in the map`, () => {
    for (const { id } of [...key.deletable, ...key.mustKeep]) assert.ok(symbol(id), `${id} missing`);
  });

  test(`${name}: true dead code has no code refs`, () => {
    for (const { id } of key.deletable) assert.deepEqual(codeRefs(map, symbol(id)), [], id);
  });
}

const resolvedTo = (map, file, name, to) =>
  map.refs.some((r) => r.file === file && r.name === name && r.to === to && r.resolution === "resolved");

test("ts: named, aliased, default and namespace imports resolve", () => {
  const { map } = buildFixture("ts");
  assert.ok(resolvedTo(map, "src/index.ts", "render", "ts:src/render.ts#render"));
  assert.ok(resolvedTo(map, "src/index.ts", "greet", "ts:src/greet.ts#greet"), "alias hello -> greet");
  assert.ok(resolvedTo(map, "src/index.ts", "Store", "ts:src/store.ts#Store"), "default import");
  assert.ok(resolvedTo(map, "src/index.ts", "money", "ts:src/fmt.ts#money"), "fmt.money");
});

test("ts: a namespace used as a value keeps every name in it alive", () => {
  const { map } = buildFixture("ts");
  assert.ok(map.refs.some((r) => r.file === "src/index.ts" && r.name === "aboutPage" && r.to === null));
});

test("ts: members are bound by name only", () => {
  const { map } = buildFixture("ts");
  const save = map.refs.find((r) => r.name === "save");
  assert.deepEqual([save.kind, save.resolution, save.to], ["call", "name", null]);
});

test("python: relative imports and module imports resolve", () => {
  const { map } = buildFixture("python");
  assert.ok(resolvedTo(map, "app/main.py", "slugify", "py:app/util.py#slugify"));
  assert.ok(resolvedTo(map, "app/main.py", "Note", "py:app/models.py#Note"));
  assert.ok(map.refs.some((r) => r.name === "on_create" && r.to === null), "module used as a value");
  assert.deepEqual(map.symbols.find((s) => s.id === "py:app/models.py#Note.__repr__").roots, ["dunder"]);
});

test("go: package-level and cross-package refs resolve; entry points are roots", () => {
  const { map } = buildFixture("go");
  assert.ok(resolvedTo(map, "main.go", "Run", "go:internal/server/server.go#Run"));
  assert.ok(resolvedTo(map, "internal/server/server_test.go", "Run", "go:internal/server/server.go#Run"));
  const roots = (id) => map.symbols.find((s) => s.id === id).roots;
  assert.deepEqual(roots("go:main.go#main"), ["entry point"]);
  assert.deepEqual(roots("go:internal/server/server_test.go#TestRun"), ["test entry"]);
});

test("a function that only calls itself is still unused", () => {
  const map = buildMap(project({ "a.ts": "function loop(n: number): number { return loop(n - 1); }\nexport const keep = 1;\n" }));
  assert.deepEqual(map.refs, []);
});

test("duplicate names in one file get distinct ids", () => {
  const map = buildMap(project({ "a.py": "def f(): pass\ndef f(): pass\n" }));
  assert.deepEqual(map.symbols.map((s) => s.id), ["py:a.py#f", "py:a.py#f~2"]);
});

test("a call binds to the declaration in its own file, not to a same-named one elsewhere", () => {
  const map = buildMap(project({ "a.ts": "export function dup() {}\n", "b.ts": "export function dup() {}\nexport const use = () => dup();\n" }));
  const ref = map.refs.find((r) => r.name === "dup");
  assert.deepEqual([ref.to, ref.resolution], ["ts:b.ts#dup", "resolved"]);
});

import { readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { project, run } from "./helpers.mjs";

const LIB = "function viaGraph() {\n  return 1;\n}\nfunction inferredOnly() {\n  return 2;\n}\nfunction ambiguousOnly() {\n  return 3;\n}\nfunction untouched() {\n  return 4;\n}\n";
const USE = "export function runner(x: any) {\n  return x();\n}\nrunner(null);\n";
const node = (id, label, file, line) => ({ id, label, source_file: file, source_location: `L${line}` });
const edge = (target, confidence, relation = "calls") => ({ source: "run", target, relation, confidence, confidence_score: 0.8, source_file: "src/use.ts", source_location: "L2" });

const graph = (extra = {}) => JSON.stringify({
  directed: true, multigraph: false, graph: { schema_version: 1, graphify_version: "0.9.130" },
  nodes: [node("run", "runner()", "src/use.ts", 1), node("v", "viaGraph()", "src/lib.ts", 1), node("i", "inferredOnly()", "src/lib.ts", 4), node("a", "ambiguousOnly()", "src/lib.ts", 7), { id: "out", label: "x", source_file: "../../etc/passwd" }, { id: "f", label: "lib.ts", source_file: "src/lib.ts" }],
  links: [edge("v", "EXTRACTED"), edge("i", "INFERRED"), edge("a", "AMBIGUOUS"), edge("out", "EXTRACTED"), edge("f", "EXTRACTED"), edge("v", "EXTRACTED", "contains"), edge("v", "EXTRACTED", "calls_nothing")],
  ...extra,
});

function build(files, args = []) {
  const root = project(files);
  const done = run(["build", "--root", root, ...args]);
  return { root, done, map: done.status === 0 ? JSON.parse(readFileSync(join(root, ".stalecut", "map.json"), "utf8")) : null };
}
const NAMED = ["--graphify", "graphify-out/graph.json"];
const level = (map, name) => map.verdicts.find((v) => v.symbol === `ts:src/lib.ts#${name}`).level;

test("graphify edges become refs; inferred and ambiguous ones block certain", () => {
  const { map, done } = build({ "src/lib.ts": LIB, "src/use.ts": USE, "graphify-out/graph.json": graph() }, NAMED);
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(map.sources.graphify, { version: "0.9.130", schema_version: 1 });
  const g = map.refs.filter((r) => r.source === "graphify");
  assert.deepEqual(g.map((r) => [r.name, r.resolution, r.kind, r.from]).sort(), [
    ["ambiguousOnly", "ambiguous", "call", "ts:src/use.ts#runner"],
    ["inferredOnly", "inferred", "call", "ts:src/use.ts#runner"],
    ["viaGraph", "inferred", "call", "ts:src/use.ts#runner"],
  ]);
  assert.equal(level(map, "viaGraph"), "ask", "even an EXTRACTED edge never makes a symbol used");
  assert.equal(level(map, "inferredOnly"), "ask");
  assert.equal(level(map, "ambiguousOnly"), "ask");
  assert.equal(level(map, "untouched"), "certain");
});

test("an unknown schema_version is ignored with a note; no graph means null", () => {
  const bad = build({ "src/lib.ts": LIB, "src/use.ts": USE, "graphify-out/graph.json": graph({ graph: { schema_version: 7 } }) }, NAMED);
  assert.equal(bad.done.status, 0);
  assert.match(bad.done.stderr, /schema_version 7/);
  assert.equal(bad.map.sources.graphify, null);
  assert.equal(level(bad.map, "inferredOnly"), "certain");
  const none = build({ "src/lib.ts": LIB });
  assert.equal(none.map.sources.graphify, null);
  const unnamed = build({ "src/lib.ts": LIB, "src/use.ts": USE, "graphify-out/graph.json": graph() });
  assert.equal(unnamed.map.sources.graphify, null, "a graph that is not named is not read");
  assert.equal(level(unnamed.map, "inferredOnly"), "certain");
  const broken = build({ "src/lib.ts": LIB, "graphify-out/graph.json": "{not json" }, NAMED);
  assert.equal(broken.done.status, 0, "a malformed graph does not stop the build");
  assert.match(broken.done.stderr, /not valid JSON/);
  assert.equal(broken.map.sources.graphify, null);
  const missing = build({ "src/lib.ts": LIB }, ["--graphify", "nope.json"]);
  assert.equal(missing.done.status, 2);
});

test("a graph path outside the root is refused; edges from files newer than the graph are skipped", () => {
  const outside = build({ "src/lib.ts": LIB }, ["--graphify", "../elsewhere/graph.json"]);
  assert.equal(outside.done.status, 2);
  assert.match(outside.done.stderr, /outside the project root/);
  const root = project({ "src/lib.ts": LIB, "src/use.ts": USE, "graphify-out/graph.json": graph() });
  const old = new Date(Date.now() - 3_600_000);
  utimesSync(join(root, "graphify-out", "graph.json"), old, old);
  assert.equal(run(["build", "--root", root, ...NAMED]).status, 0);
  const map = JSON.parse(readFileSync(join(root, ".stalecut", "map.json"), "utf8"));
  assert.equal(map.refs.filter((r) => r.source === "graphify").length, 0);
});

test("relations and node shapes follow Graphify's own output", () => {
  const lib = `${LIB}export function viaRef() {\n  return 5;\n}\nexport function viaIndirect() {\n  return 6;\n}\n`;
  const nodes = [node("run", "runner()", "src\\use.ts", 1), node("r", "viaRef()", "src\\lib.ts", 13), node("d", '"viaIndirect"', "src/lib.ts", 16)];
  const links = [edge("r", "EXTRACTED", "references"), edge("d", "EXTRACTED", "indirect_call"), edge("r", "EXTRACTED", "method")];
  const { map, done } = build({ "src/lib.ts": lib, "src/use.ts": USE, "graphify-out/graph.json": graph({ nodes, links }) }, NAMED);
  assert.equal(done.status, 0, done.stderr);
  const g = map.refs.filter((r) => r.source === "graphify");
  assert.deepEqual(g.map((r) => [r.name, r.kind, r.resolution]).sort(), [["viaIndirect", "call", "inferred"], ["viaRef", "use", "inferred"]]);
  assert.equal(level(map, "viaRef"), "ask");
  assert.equal(level(map, "viaIndirect"), "ask");
});

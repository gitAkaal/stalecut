import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { moduleOfNode } from "../src/reports/jdeps.mjs";
import { tempDir, run } from "./helpers.mjs";

const SAMPLES = fileURLToPath(new URL("fixtures/reports/", import.meta.url));
const REPO = "java:java/src/main/java/com/acme/Repo.java#Repo";

function build(args = ["--reports", "reports"]) {
  const root = tempDir();
  cpSync(SAMPLES, root, { recursive: true });
  const done = run(["build", "--root", root, ...args]);
  const map = done.status === 0 ? JSON.parse(readFileSync(join(root, ".stalecut", "map.json"), "utf8")) : null;
  return { root, done, map };
}
const verdict = (map, id) => map.verdicts.find((v) => v.symbol === id);
const { map, done, root } = build();

test("each tool corroborates the symbols it names, and only those", () => {
  const tools = (id) => verdict(map, id).tools;
  assert.deepEqual(tools("ts:src/app.ts#deadExport"), ["knip"]);
  assert.deepEqual(tools("ts:src/orphan.ts#orphanFn"), ["knip"], "an unused file marks its symbols");
  assert.deepEqual(tools("go:go/util/util.go#Unused"), ["deadcode"]);
  assert.deepEqual(tools("py:py/tool.py#unused_func"), ["vulture"]);
  assert.deepEqual(tools(`${REPO}.cleanup`), ["errorprone", "pmd", "spotbugs"]);
  assert.deepEqual(tools(`${REPO}.legacy`), ["errorprone", "pmd", "spotbugs"]);
  assert.deepEqual(tools("ts:src/app.ts#usedFn"), []);
  assert.deepEqual(tools("py:py/tool.py#used"), [], "an unused import is not the function");
  assert.deepEqual(tools(`${REPO}.heavy`), [], "a local variable in a method does not flag the method");
});

test("tools never change a level; certain stays certain and still gets a card", () => {
  assert.equal(done.status, 0, done.stderr);
  assert.equal(verdict(map, "ts:src/app.ts#deadExport").level, "likely", "exported: a tool hit does not make it certain");
  assert.equal(verdict(map, `${REPO}.cleanup`).level, "certain");
  const queue = JSON.parse(run(["cards", "--root", root, "--budget", "100000"]).stdout);
  assert.equal(queue.listed, undefined, "no shortcut: a report can be forged");
  const card = queue.cards.find((c) => c.symbol?.id === `${REPO}.cleanup`);
  assert.ok(card?.verdict.tools.includes("pmd"), "a certain item a tool also flags still gets its card, with the tools on it");
  assert.equal(queue.cards[0].symbol?.id.startsWith("java:"), true, "corroborated certain items come first");
});

test("complexity, unused-local, duplicate and security findings sit on the enclosing symbol", () => {
  const on = (symbol) => map.findings.filter((f) => f.symbol === symbol).map((f) => `${f.tool}:${f.kind}`).sort();
  assert.deepEqual(on(`${REPO}.heavy`), ["cpd:duplicate", "pmd:complexity", "pmd:unused-local"]);
  assert.deepEqual(on("java:java/src/main/java/com/acme/Other.java#Other.twin"), ["cpd:duplicate", "spotbugs:security"]);
  const twin = verdict(map, "java:java/src/main/java/com/acme/Other.java#Other.twin");
  assert.equal(twin.level, "ask");
  assert.match(twin.reasons.join(" "), /security finding: spotbugs PATH_TRAVERSAL_IN/);
  const card = run(["refs", `${REPO}.heavy`, "--root", root, "--text"]).stdout;
  assert.match(card, /tool findings:/);
  assert.match(card, /cognitive complexity of 31/);
});

test("JaCoCo gives covered per symbol", () => {
  assert.equal(verdict(map, `${REPO}.cleanup`).covered, false);
  assert.equal(verdict(map, `${REPO}.heavy`).covered, true);
  assert.equal(verdict(map, `${REPO}.run`).covered, true);
  assert.equal(verdict(map, `${REPO}.legacy`).covered, null, "no executable line");
});

test("jdeps edges join the module graph; sources lists every report", () => {
  const app = map.modules.find((m) => m.id === "gradle:app");
  assert.deepEqual(app.deps, ["gradle:core"]);
  assert.equal(app.source, "jdeps");
  assert.deepEqual([...new Set(map.sources.reports.map((r) => r.tool))].sort(), ["cpd", "deadcode", "errorprone", "jacoco", "jdeps", "knip", "pmd", "spotbugs", "vulture"]);
  assert.ok(map.sources.reports.every((r) => r.file.startsWith("reports/")));
});

test("unknown and broken files are noted; an entity bomb is read as plain text; reports outside the root are refused", () => {
  assert.match(done.stderr, /skipped reports\/notes\.txt/);
  assert.match(done.stderr, /cannot read report reports\/bad\.json/);
  assert.ok(map.sources.reports.some((r) => r.file === "reports/evil.xml"));
  const outside = build(["--reports", "../elsewhere"]);
  assert.equal(outside.done.status, 2);
  assert.match(outside.done.stderr, /outside the project root/);
  assert.equal(build([]).map.sources.reports.length, 0);
});

test("jdeps package names map to the module of the files in that package folder", () => {
  const files = [{ path: "core/src/com/acme/data/A.java", module: "gradle:core" }, { path: "app/src/com/acme/web/B.java", module: "gradle:app" }, { path: "x/com/acme/mixed/C.java", module: "gradle:core" }, { path: "y/com/acme/mixed/D.java", module: "gradle:app" }];
  const modules = [{ id: "gradle:core" }, { id: "gradle:app" }];
  assert.equal(moduleOfNode("com.acme.data", files, modules), "gradle:core");
  assert.equal(moduleOfNode("com.acme.mixed", files, modules), undefined);
  assert.equal(moduleOfNode("com.other", files, modules), undefined);
  assert.equal(moduleOfNode("core-1.2.3.jar", files, modules), "gradle:core");
});

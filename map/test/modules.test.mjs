import test from "node:test";
import assert from "node:assert/strict";
import { analyseModules, mermaid } from "../src/module-graph.mjs";
import { buildMap, project, run } from "./helpers.mjs";

const mod = (map, id) => map.modules.find((m) => m.id === id);

test("gradle modules: project() deps, files get their module, leaf and Mermaid", () => {
  const root = project({
    "app/build.gradle.kts": 'dependencies {\n  implementation(project(":core"))\n  implementation(project(":feature:cart"))\n}\n',
    "core/build.gradle.kts": "plugins { }\n",
    "feature/cart/build.gradle": "dependencies {\n  api project(':core')\n}\n",
    "app/src/main/kotlin/App.kt": "package a\n\nfun appMain() {\n}\n",
    "core/src/main/kotlin/Core.kt": "package c\n\nfun coreFun() {\n}\n",
    "build.gradle.kts": "// root\n",
  });
  const map = buildMap(root);
  assert.deepEqual(mod(map, "gradle:app").deps, ["gradle:core", "gradle:feature/cart"]);
  assert.deepEqual(mod(map, "gradle:feature/cart").deps, ["gradle:core"]);
  assert.equal(mod(map, "gradle:app").source, "build-file");
  assert.equal(map.files.find((f) => f.path === "app/src/main/kotlin/App.kt").module, "gradle:app");
  assert.equal(map.files.find((f) => f.path === "core/src/main/kotlin/Core.kt").module, "gradle:core");
  const out = run(["modules", "--root", root, "--mermaid"]).stdout;
  assert.match(out, /^flowchart LR/);
  assert.match(out, /"gradle:app \(leaf\)"/);
  assert.doesNotMatch(out, /linkStyle/);
  const json = JSON.parse(run(["modules", "--root", root]).stdout);
  assert.deepEqual(json.cycles, []);
  assert.ok(json.leaves.includes("gradle:app") && !json.leaves.includes("gradle:core"));
});

test("npm, maven, go and python build files give module edges", () => {
  const map = buildMap(project({
    "package.json": JSON.stringify({ name: "web", dependencies: { "@acme/ui": "1", react: "18" } }),
    "packages/ui/package.json": JSON.stringify({ name: "@acme/ui" }),
    "pom.xml": "<project><artifactId>svc</artifactId><dependencies><dependency><artifactId>lib</artifactId></dependency><dependency><artifactId>junit</artifactId></dependency></dependencies></project>",
    "lib/pom.xml": "<project><artifactId>lib</artifactId></project>",
    "go.mod": "module example.com/a\n\nrequire (\n\texample.com/b v1.0.0\n\tgithub.com/x/y v2.0.0\n)\n",
    "b/go.mod": "module example.com/b\n",
    "py/pyproject.toml": '[project]\nname = "Svc_App"\ndependencies = ["core-lib>=1", "requests"]\n',
    "core/pyproject.toml": '[project]\nname = "core.lib"\n',
  }));
  assert.deepEqual(mod(map, "npm:web").deps, ["npm:@acme/ui"]);
  assert.deepEqual(mod(map, "maven:svc").deps, ["maven:lib"]);
  assert.deepEqual(mod(map, "go:example.com/a").deps, ["go:example.com/b"]);
  assert.deepEqual(mod(map, "python:svc-app").deps, ["python:core-lib"]);
});

test("imports across module borders add edges and mark them", () => {
  const map = buildMap(project({
    "a/package.json": JSON.stringify({ name: "a" }),
    "b/package.json": JSON.stringify({ name: "b" }),
    "a/src/x.ts": 'import { y } from "../../b/src/y";\nexport function x() {\n  return y();\n}\n',
    "b/src/y.ts": "export function y() {\n  return 1;\n}\n",
  }));
  assert.deepEqual(mod(map, "npm:a").deps, ["npm:b"]);
  assert.equal(mod(map, "npm:a").source, "imports");
  assert.equal(mod(map, "npm:b").source, "build-file");
});

test("cycles are found and drawn red; a bad build file does not stop the build", () => {
  const modules = [
    { id: "gradle:a", path: "a", build: "gradle", deps: ["gradle:b"], source: "build-file" },
    { id: "gradle:b", path: "b", build: "gradle", deps: ["gradle:c"], source: "build-file" },
    { id: "gradle:c", path: "c", build: "gradle", deps: ["gradle:b", "gradle:d"], source: "build-file" },
    { id: "gradle:d", path: "d", build: "gradle", deps: [], source: "build-file" },
  ];
  const { cycles, leaves } = analyseModules(modules);
  assert.deepEqual(cycles, [["gradle:b", "gradle:c"]]);
  assert.deepEqual(leaves, ["gradle:a"]);
  const text = mermaid(modules);
  assert.match(text, /linkStyle 1 stroke:#d00/);
  assert.match(text, /linkStyle 2 stroke:#d00/);
  assert.doesNotMatch(text, /linkStyle 0 /);
  const root = project({ "package.json": "{ not json", "src/a.ts": "export function a() {\n}\n" });
  const done = run(["build", "--root", root]);
  assert.equal(done.status, 0);
  assert.match(done.stderr, /cannot read package.json/);
});

test("module names from build files cannot break out of the Mermaid label", () => {
  const text = mermaid([{ id: 'npm:x"]\n  click m0 "javascript:alert(1)', path: ".", build: "npm", deps: [], source: "build-file" }]);
  assert.equal(text.split("\n").length, 5);
  assert.ok(text.split("\n").every((line) => !line.trim().startsWith("click")));
});

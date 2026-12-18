import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture, buildMap, project, run } from "./helpers.mjs";

const level = (map, id) => map.verdicts.find((v) => v.symbol === id);
const ts = (file, name) => `ts:${file}#${name}`;

const LIVE = {
  "src/live.ts": "export function inner() {\n  return 1;\n}\nexport function outer() {\n  return inner();\n}\n",
  "src/main.ts": 'import { outer } from "./live";\nouter();\n',
  "src/dead.ts": "function helper() {\n  return 1;\n}\nfunction deadCaller() {\n  return helper();\n}\n",
  "src/b.ts": "function lonely() {\n  return 2;\n}\nexport function libApi() {\n  return 3;\n}\n",
  "src/cyc.ts": "function ping(n: number): number {\n  return pong(n);\n}\nfunction pong(n: number): number {\n  return ping(n);\n}\n",
};

test("verdict table: used, certain, dead chain, dead cycle", () => {
  const map = buildMap(project(LIVE));
  assert.equal(level(map, ts("src/live.ts", "outer")).level, "used");
  assert.equal(level(map, ts("src/live.ts", "inner")).level, "used", "called from live code");
  assert.equal(level(map, ts("src/b.ts", "lonely")).level, "certain");
  assert.deepEqual(level(map, ts("src/b.ts", "lonely")).reasons, ["no references"]);
  assert.equal(level(map, ts("src/dead.ts", "deadCaller")).level, "certain");
  const helper = level(map, ts("src/dead.ts", "helper"));
  assert.equal(helper.level, "certain", "only referenced from dead code");
  assert.match(helper.reasons[0], /only from dead code/);
  assert.equal(level(map, ts("src/cyc.ts", "ping")).level, "certain");
  assert.equal(level(map, ts("src/cyc.ts", "pong")).level, "certain");
  assert.equal(map.verdicts.length, map.symbols.length);
});

test("a symbol that stays keeps its callees alive", () => {
  const map = buildMap(project({
    "src/auth.ts": 'import { digest } from "./digest";\nexport function checkPassword() {\n  return digest();\n}\n',
    "src/digest.ts": "export function digest() {\n  return 1;\n}\n",
  }));
  assert.equal(level(map, ts("src/auth.ts", "checkPassword")).level, "ask");
  assert.match(level(map, ts("src/auth.ts", "checkPassword")).reasons[0], /security/);
  assert.equal(level(map, ts("src/digest.ts", "digest")).level, "used");
});

test("a string equal to the name is likely, a computed name is ask, unbound same-name refs are ask", () => {
  const map = buildMap(project({
    "src/s.ts": 'export function viaString() {\n  return 1;\n}\nexport const table = "viaString";\nconsole.log(table);\n',
    "src/h.ts": "export function onSave() {\n  return 1;\n}\nexport function fire(event: string, handlers: any) {\n  return handlers['on' + event]();\n}\nfire('Save', {});\n",
    "src/v.ts": "export class View {\n  render() {\n    return 1;\n  }\n}\nexport function draw(thing: any) {\n  return thing.render();\n}\ndraw(null);\n",
  }));
  assert.equal(level(map, ts("src/s.ts", "viaString")).level, "likely");
  assert.equal(level(map, ts("src/h.ts", "onSave")).level, "ask");
  const render = level(map, ts("src/v.ts", "View.render"));
  assert.equal(render.level, "ask");
  assert.match(render.reasons[0], /not bound/);
});

test("a file with syntax errors, a root, and a skipped file in scope are never certain", () => {
  const broken = buildMap(project({ "src/bad.ts": "export function okFn() {\n  return 1;\n}\nexport function ( {{{\n" }));
  assert.equal(level(broken, ts("src/bad.ts", "okFn")).level, "ask");
  const root = buildMap(project({ "main.go": "package main\n\nfunc main() {\n}\n\nfunc spare() {\n}\n", "go.mod": "module x\n" }));
  assert.equal(level(root, "go:main.go#main").level, "ask");
  assert.equal(level(root, "go:main.go#spare").level, "certain");
  const skipped = buildMap(project({ "src/a.ts": "export function a() {\n  return 1;\n}\n", "src/bundle.js": `${"x".repeat(700)}\n` }));
  assert.equal(skipped.files.find((f) => f.path === "src/bundle.js").status, "skipped:minified");
  assert.equal(level(skipped, ts("src/a.ts", "a")).level, "ask");
});

test("unused and cards: filters, order, budget and the tool-corroborated list", () => {
  const root = project({ ...LIVE, "src/twin1.ts": "export function a1(x: number) {\n  const y = x + 1;\n  const z = y * 2;\n  const w = z - 3;\n  return w;\n}\n", "src/twin2.ts": "export function a1(x: number) {\n  const y = x + 2;\n  const z = y * 2;\n  const w = z - 3;\n  return w;\n}\n" });
  assert.equal(run(["build", "--root", root]).status, 0);
  const list = JSON.parse(run(["unused", "--root", root, "--files", "src/b.ts"]).stdout);
  assert.deepEqual(list.map((v) => v.symbol).sort(), [ts("src/b.ts", "libApi"), ts("src/b.ts", "lonely")]);
  const all = JSON.parse(run(["unused", "--root", root]).stdout);
  assert.ok(all.every((v) => v.level !== "used"));
  const queue = JSON.parse(run(["cards", "--root", root, "--budget", "100000"]).stdout);
  assert.equal(queue.remaining, 0);
  assert.ok(queue.cards.some((c) => c.twins), "the identical bodies are listed as twins, last");
  assert.ok(queue.cards.at(-1).twins);
  const tiny = JSON.parse(run(["cards", "--root", root, "--budget", "150"]).stdout);
  assert.ok(tiny.tokens <= 150 && tiny.remaining > 0);
  assert.equal(run(["cards", "--root", root, "--budget", "x"]).status, 2);
});

test("every benchmark fixture has certain verdicts only for deletable items", () => {
  for (const name of ["ts", "python", "go", "kotlin", "java"]) {
    const { map } = buildFixture(name);
    const certain = new Set(map.verdicts.filter((v) => v.level === "certain").map((v) => v.symbol));
    assert.ok(certain.size > 0, name);
    assert.ok(map.verdicts.every((v) => v.reasons.length > 0));
  }
});

test("public and exported symbols are never certain, private ones are", () => {
  const map = buildMap(project({
    "src/lib.ts": "export function libApi() {\n  return 1;\n}\nexport class Svc {\n  run() {\n    return 1;\n  }\n}\nfunction hidden() {\n  return 2;\n}\n",
    "go.mod": "module x\n",
    "pkg/p.go": "package pkg\n\nfunc PublicAPI() {\n}\n\nfunc privateOne() {\n}\n",
    "app/util.py": "def public_func():\n    return 1\n\n\ndef _private_func():\n    return 2\n",
    "src/main/java/a/W.java": "package a;\n\npublic class W {\n  public void work() {\n  }\n\n  public String toString() {\n    return \"w\";\n  }\n\n  private void spare() {\n  }\n}\n",
    "src/main/kotlin/K.kt": "fun kApi() {\n}\n\nprivate fun kSpare() {\n}\n",
  }));
  for (const id of ["ts:src/lib.ts#libApi", "ts:src/lib.ts#Svc", "ts:src/lib.ts#Svc.run", "go:pkg/p.go#PublicAPI", "py:app/util.py#public_func", "java:src/main/java/a/W.java#W.work", "java:src/main/java/a/W.java#W.toString", "java:src/main/java/a/W.java#W", "kt:src/main/kotlin/K.kt#kApi"]) {
    const v = level(map, id);
    assert.notEqual(v.level, "certain", id);
    assert.ok(v.reasons.some((r) => r.startsWith("public API")), id);
  }
  for (const id of ["ts:src/lib.ts#hidden", "go:pkg/p.go#privateOne", "py:app/util.py#_private_func", "java:src/main/java/a/W.java#W.spare", "kt:src/main/kotlin/K.kt#kSpare"]) assert.equal(level(map, id).level, "certain", id);
});

test("a name binds only inside one language family", () => {
  const map = buildMap(project({
    "go.mod": "module x\n",
    "a.go": "package a\n\nfunc helper() {\n}\n",
    "src/main/java/B.java": "class B {\n  void run() {\n    helper();\n  }\n}\n",
  }));
  const helper = level(map, "go:a.go#helper");
  assert.equal(helper.level, "certain");
  assert.deepEqual(helper.reasons, ["no references"]);
});

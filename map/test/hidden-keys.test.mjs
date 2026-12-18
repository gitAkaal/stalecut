import test from "node:test";
import assert from "node:assert/strict";
import { LANGS } from "../src/langs.mjs";
import { hiddenFor, makeHiddenWorld } from "../src/hidden/engine.mjs";
import { loadRules } from "../src/hidden/rules.mjs";
import { project } from "./helpers.mjs";

// hiddenFor reads the rest of the project through a recorder. Each read must leave a key, or an edit elsewhere would not reach this file.
const rules = loadRules();
const symbol = (path, name, code = "java") => ({ id: `${code}:${path}#${name}`, name, file: path, kind: "class", span: [1, 1], visibility: "public", roots: [], overrides: [], fingerprint: "f" });
const source = (path, lang, extracted = {}) => ({ path, lang: LANGS.find((l) => l.name === lang), extracted: { symbols: [], refs: [], bindings: [], defaultExport: null, namespace: null, strings: [], annotations: [], contracts: [], ...extracted } });
const foo = source("src/Foo.java", "java", { namespace: "p", symbols: [symbol("src/Foo.java", "Foo"), symbol("src/Foo.java", "Foo.run")] });

function hiddenOf(path, files, parsed, extraEntries = []) {
  const root = project(files);
  const world = makeHiddenWorld({ entries: [...parsed.map((f) => ({ path: f.path })), ...extraEntries.map((p) => ({ path: p }))], parsed, rules });
  return hiddenFor(path, world, root);
}

test("a config value that names a class records the name it looked up, found or not", () => {
  const xml = (target) => ({ "beans.xml": `<beans><bean class="${target}"/></beans>` });
  const found = hiddenOf("beans.xml", xml("p.Foo"), [foo], ["beans.xml"]);
  assert.deepEqual(found.hidden.map((h) => [h.name, h.to]), [["Foo", "java:src/Foo.java#Foo"]]);
  assert.ok(found.keys.has("N:Foo"));
  assert.ok(hiddenOf("beans.xml", xml("p.Ghost"), [foo], ["beans.xml"]).keys.has("N:Ghost"));
});

test("a path and a glob record the stem they tested, the top level they read, or the iteration", () => {
  const lib = source("web/lib.ts", "typescript", { symbols: [symbol("web/lib.ts", "helper", "ts")] });
  const manifest = (main) => ({ "web/package.json": JSON.stringify({ main }) });
  const exact = hiddenOf("web/package.json", manifest("lib.ts"), [lib], ["web/package.json"]);
  assert.ok(exact.keys.has("S:lib") && exact.keys.has("A:web/lib.ts"), [...exact.keys].join());
  assert.ok(hiddenOf("web/package.json", manifest("*.ts"), [lib], ["web/package.json"]).keys.has("*"));
});

test("a name pattern records the iteration, a class with members records the class, an annotation that skips generated code records GEN", () => {
  const props = hiddenOf("application.properties", { "application.properties": "a.b=p.*" }, [foo], ["application.properties"]);
  assert.ok(props.keys.has("*"));
  const entity = source("src/Foo.java", "java", { ...foo.extracted, annotations: [{ symbol: "java:src/Foo.java#Foo", name: "Component", args: "", line: 1 }] });
  assert.ok(hiddenOf("src/Foo.java", {}, [entity]).keys.has("GEN"));
  const keep = hiddenOf("proguard-rules.pro", { "proguard-rules.pro": "-keep class p.Foo { *; }" }, [foo], ["proguard-rules.pro"]);
  assert.ok(keep.keys.has("M:java:src/Foo.java#Foo"), [...keep.keys].join());
  assert.ok(keep.hidden.some((h) => h.to === "java:src/Foo.java#Foo.run"), "the members of the class are hit too");
});

test("a string in a source file records the name it looked up", () => {
  const caller = source("src/Caller.java", "java", { namespace: "p", strings: [{ text: "Foo", dynamic: false, line: 3, from: null, callee: null }] });
  const found = hiddenOf("src/Caller.java", {}, [foo, caller]);
  assert.ok(found.keys.has("N:Foo"));
  assert.deepEqual(found.hidden.map((h) => [h.name, h.via, h.line]), [["Foo", "string", 3]]);
});

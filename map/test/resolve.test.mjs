import test from "node:test";
import assert from "node:assert/strict";
import { LANGS } from "../src/langs.mjs";
import { makeWorld, resolveFile } from "../src/resolve.mjs";

// resolveFile reads the rest of the project through recorded views. Each read must leave a key, or an edit elsewhere would not reach this file.
const symbol = (path, name) => ({ id: `ts:${path}#${name}`, name, file: path, kind: "function", span: [1, 1], visibility: "public", roots: [], overrides: [], fingerprint: "f" });
const file = (path, lang, extracted = {}) => ({ path, lang: LANGS.find((l) => l.name === lang), extracted: { symbols: [], refs: [], bindings: [], defaultExport: null, namespace: null, ...extracted } });
const mention = (name, extra = {}) => ({ name, kind: "call", line: 1, from: null, ...extra });
const keysOf = (target, others) => {
  const files = [target, ...others];
  return resolveFile(target, makeWorld(files));
};

test("a mention records the name it looked up, found or not, and a unique top-level symbol resolves", () => {
  const lib = file("web/lib.ts", "typescript", { symbols: [symbol("web/lib.ts", "helper")] });
  const user = file("web/user.ts", "typescript", { refs: [mention("helper"), mention("ghost")] });
  const { refs, keys } = keysOf(user, [lib]);
  assert.ok(keys.has("N:ghost") && keys.has("N:helper"));
  assert.deepEqual(refs.map((r) => [r.name, r.resolution]), [["helper", "name"]], "a name some symbol bears is kept, one nobody bears is dropped");
  const scoped = file("web/lib.ts", "typescript", { symbols: [symbol("web/lib.ts", "helper")], refs: [mention("helper")] });
  assert.equal(keysOf(scoped, []).refs[0].to, "ts:web/lib.ts#helper");
});

test("an import records the files it tested, a default import the default export, a bare namespace the whole top level", () => {
  const lib = file("web/lib.ts", "typescript", { symbols: [symbol("web/lib.ts", "helper"), symbol("web/lib.ts", "other")], defaultExport: "helper" });
  const bind = (binding, refs = []) => keysOf(file("web/user.ts", "typescript", { bindings: [{ line: 1, ...binding }], refs }), [lib]);
  const named = bind({ local: "helper", name: "helper", spec: "./lib" });
  assert.ok(named.keys.has("P:web/lib") && named.keys.has("P:web/lib.ts") && named.keys.has("N:helper"));
  assert.equal(named.refs[0].to, "ts:web/lib.ts#helper");
  assert.deepEqual([...named.deps], ["web/lib.ts"], "the files the resolved refs point into");
  assert.ok(bind({ local: "d", name: "default", spec: "./lib" }).keys.has("D:web/lib.ts"));
  assert.ok(bind({ local: "ns", name: "*", spec: "./lib" }, [mention("ns", { kind: "use" })]).keys.has("A:web/lib.ts"));
});

test("a package scope records the package and the file's own package, a Go import path records the iteration", () => {
  const first = file("a/A.java", "java", { namespace: "p", symbols: [symbol("a/A.java", "A")], refs: [mention("A")] });
  const second = file("b/B.java", "java", { namespace: "p", symbols: [symbol("b/B.java", "B")] });
  const { keys } = keysOf(first, [second]);
  assert.ok(keys.has("NS:p") && keys.has("Of:a/A.java"));
  const go = file("svc/a.go", "go", { bindings: [{ local: "util", name: "*", spec: "x/util", line: 1 }] });
  assert.ok(keysOf(go, []).keys.has("*"));
});

import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { firstDifference, stateDifference } from "./mutate.mjs";
import { writeSeal } from "../src/seal.mjs";
import { project, run } from "./helpers.mjs";

// Each case builds a project, applies edits (text, or null to delete), updates with the edited files named, and compares with a fresh build of the same files.
function edit(root, changes) {
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) rmSync(join(root, path), { force: true });
    else {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  }
}

function equalAfter(files, changes, { list = Object.keys(changes), before = () => {}, args = [], first = [] } = {}) {
  const live = project(files);
  assert.equal(run(["build", "--root", live, ...first]).status, 0);
  before(live);
  edit(live, changes);
  const done = run(["update", "--root", live, "--files", list.join(",") || "none.txt", ...args]);
  assert.equal(done.status, 0, done.stderr);
  const fresh = project({ ...files });
  edit(fresh, changes);
  assert.equal(run(["build", "--fresh", "--root", fresh, ...args.filter((a) => a === "--shard")]).status, 0);
  assert.equal(firstDifference(live, fresh) ?? stateDifference(live, fresh), null);
  return live;
}

const java = (pkg, name, body = "", imports = "") => `package ${pkg};\n${imports}\npublic class ${name} {\n${body}\n}\n`;
const ts = (text) => `${text}\n`;

test("a renamed method that other files call is found by its name key", () => {
  const files = { "a/A.java": java("a", "A", "    public int run() { return 1; }"), "b/B.java": java("b", "B", "    int go(a.A x) { return x.run(); }", "import a.A;") };
  equalAfter(files, { "a/A.java": java("a", "A", "    public int go2() { return 1; }") });
  equalAfter(files, { "a/A.java": java("a", "A", "    public int run() { return 1; }\n    public int go() { return 2; }") });
});

test("a name that becomes ambiguous or unique again changes the refs of files that did not change", () => {
  const files = { "x/a.ts": ts("export function dup() {}"), "x/use.ts": ts("import { dup } from './a';\nexport const u = () => dup();") };
  equalAfter(files, { "x/b.ts": ts("export function dup() {}") });
  equalAfter(files, { "x/a.ts": ts("export function other() {}") });
});

test("a default export, a namespace import and a package change reach the importing files", () => {
  const files = { "m/a.ts": ts("export default function main() {}"), "m/b.ts": ts("import f from './a';\nexport const g = () => f();"), "m/n.ts": ts("import * as ns from './a';\nexport const h = () => ns.extra();") };
  equalAfter(files, { "m/a.ts": ts("export default function other() {}\nexport function extra() {}") });
  equalAfter(files, { "m/a.ts": ts("export function main() {}") });
  const jv = { "p/A.java": java("p", "A", "    void f() {}"), "p/B.java": java("p", "B", "    void g(A a) { a.f(); }"), "q/C.java": java("q", "C", "    void h() { new A().f(); }") };
  equalAfter(jv, { "p/A.java": java("q", "A", "    void f() {}") });
});

test("added, deleted and skipped files change the files that looked for them", () => {
  const files = { "s/a.ts": ts("import { v } from './b';\nexport const w = () => v;"), "s/b.ts": ts("export const v = 1;"), "s/c.ts": ts("export const k = 2;") };
  equalAfter(files, { "s/b.ts": null });
  equalAfter(files, { "s/d.ts": ts("export const v = 3;") });
  equalAfter(files, { "s/b.ts": `${"x".repeat(1_100_000)}\n` });
  equalAfter(files, { "s/b.ts": ts("export const v = 1;\n}}}{") });
});

test("config files are checked by content even when no one names them, and their names follow the code", () => {
  const files = { "src/A.java": java("p", "A", "    public void act() {}"), "src/B.java": java("p", "B", "    public void act() {}"), "app.properties": "handler=A\n" };
  const config = { "src/main/resources/application.properties": "spring.main.class=A\n" };
  equalAfter({ ...files, ...config }, { "src/main/resources/application.properties": "spring.main.class=B\n" }, { list: [] });
  equalAfter({ ...files, ...config }, { "src/A.java": java("p", "Z", "    public void act() {}") });
  equalAfter({ ...files, ...config }, { "src/main/resources/application.properties": null });
});

test("generated code appearing changes files that skip generated sources", () => {
  const mod = { "src/main/java/p/Mod.java": "package p;\n\n@Module\npublic class Mod { @Provides String s() { return \"\"; } }\n" };
  const gen = "build/generated/sources/annotationProcessor/java/main/p/Gen.java";
  equalAfter(mod, { [gen]: "package p;\n\npublic class Gen { public void made() {} }\n" });
  equalAfter({ ...mod, [gen]: "package p;\n\npublic class Gen { public void made() {} }\n" }, { [gen]: null });
});

test("files that did not change keep their result: a run that finds a changed project file but not the unchanged ones in the parse cache", () => {
  const live = project({ "r/a.ts": ts("export const a = 1;"), "r/c.ts": ts("export const c = 1;") });
  assert.equal(run(["build", "--root", live]).status, 0);
  const cache = join(live, ".stalecut", "cache");
  for (const folder of readdirSync(cache, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const entry of readdirSync(join(cache, folder.name))) rmSync(join(cache, folder.name, entry));
  }
  writeFileSync(join(live, "r/c.ts"), ts("export const c = 1;\nexport const later = 2;")); // not named: believed unchanged
  edit(live, { "r/a.ts": ts("export const a = 2;") });
  assert.equal(run(["update", "--root", live, "--files", "r/a.ts"]).status, 0);
  const map = JSON.parse(readFileSync(join(live, ".stalecut", "map.json"), "utf8"));
  assert.deepEqual(map.symbols.map((s) => s.name).sort(), ["a", "c"], "c.ts keeps what the earlier run found");
});

test("an update without a usable state does the same as a build: no state, an edited or foreign one, a graph, a seal that is gone", () => {
  const files = { "u/a.ts": ts("export function a() { return b(); }\nexport function b() {}"), "u/d.ts": ts("import { a } from './a';\nexport const d = () => a();") };
  const change = { "u/a.ts": ts("export function a() { return 2; }\nexport function b() {}") };
  equalAfter(files, change, { before: (root) => rmSync(join(root, ".stalecut", "state"), { recursive: true }) });
  equalAfter(files, change, { before: (root) => writeFileSync(join(root, ".stalecut", "state", "meta.json"), Buffer.from("not a state")) });
  equalAfter(files, change, { before: (root) => rmSync(join(root, ".stalecut", "seal.json")) });
  equalAfter(files, change, { args: ["--shard"] });
  const live = project(files);
  assert.equal(run(["build", "--root", live]).status, 0);
  writeFileSync(join(live, "graph.json"), JSON.stringify({ graph: { schema_version: 1 }, nodes: [], links: [] }));
  assert.equal(run(["update", "--root", live, "--files", "u/a.ts", "--graphify", "graph.json"]).status, 0);
  assert.ok(!existsSync(join(live, ".stalecut", "state")), "a run with a graph leaves no state behind");
});

// The inode and changed time of every file of the sharded map, to see which ones a save wrote again.
const stamps = (root) => Object.fromEntries(readdirSync(join(root, ".stalecut", "map")).map((name) => {
  const { ino, ctimeMs } = lstatSync(join(root, ".stalecut", "map", name));
  return [name, `${ino}:${ctimeMs}`];
}));
const written = (before, after) => Object.keys(after).filter((name) => before[name] !== after[name]).sort();

test("a sharded update writes only the files that differ: only the file list and meta for a comment, the refs buckets of the changed file for a new call", () => {
  const files = { "u/a.ts": ts("export function a() { return b(); }\nexport function b() { return 1; }"), "u/d.ts": ts("import { a } from './a';\nexport const d = () => a();"), "u/e.ts": ts("export const e = 1;") };
  const live = project(files);
  assert.equal(run(["build", "--root", live, "--shard"]).status, 0);
  let before = stamps(live);
  edit(live, { "u/e.ts": ts("export const e = 1; // a comment") });
  assert.equal(run(["update", "--root", live, "--files", "u/e.ts", "--shard"]).status, 0);
  assert.deepEqual(written(before, stamps(live)), ["files.jsonl", "meta.json"]);
  before = stamps(live);
  edit(live, { "u/e.ts": ts("import { a } from './a';\nexport const e = () => a();") });
  assert.equal(run(["update", "--root", live, "--files", "u/e.ts", "--shard"]).status, 0);
  const changed = written(before, stamps(live));
  assert.ok(changed.includes("meta.json") && changed.some((n) => n.startsWith("refs-")) && changed.every((n) => n === "meta.json" || /^(refs|symbols|verdicts|files|hidden)/.test(n)), changed.join());
  assert.ok(changed.length < 30, "most of the 256 files were left alone");
  equalAfter(files, { "u/e.ts": ts("import { a } from './a';\nexport const e = () => a();") }, { first: ["--shard"], args: ["--shard"] });
});

test("a sharded map that is not what the state says (a bucket edited and sealed again, a seal that is gone) is written whole, not spliced", () => {
  const files = { "u/a.ts": ts("export function a() { return b(); }\nexport function b() { return 1; }"), "u/d.ts": ts("import { a } from './a';\nexport const d = () => a();") };
  const change = { "u/d.ts": ts("import { a } from './a';\nexport const d = () => a() + a();") };
  equalAfter(files, change, { first: ["--shard"], args: ["--shard"], before: (root) => rmSync(join(root, ".stalecut", "seal.json")) });
  equalAfter(files, change, {
    first: ["--shard"], args: ["--shard"],
    before: (root) => {
      const bucket = readdirSync(join(root, ".stalecut", "map")).find((n) => n.startsWith("refs-") && readFileSync(join(root, ".stalecut", "map", n), "utf8").includes('"name":"a"'));
      writeFileSync(join(root, ".stalecut", "map", bucket), "");
      writeSeal(root, Object.keys(JSON.parse(readFileSync(join(root, ".stalecut", "seal.json"), "utf8"))));
    },
  });
});

test("a state that does not fit the project (a file that read a renamed symbol, with its keys lost) is dropped and the update redoes the run as a build would", () => {
  const files = { "u/a.ts": ts("export function a() { return 1; }"), "u/d.ts": ts("import { a } from './a';\nexport const d = () => a();") };
  equalAfter(files, { "u/a.ts": ts("export function a2() { return 1; }") }, {
    before: (root) => {
      const file = join(root, ".stalecut", "state", "meta.json");
      const meta = JSON.parse(readFileSync(file, "utf8"));
      for (const row of meta.rows.filter((r) => r.path === "u/d.ts")) row.keys = [];
      writeFileSync(file, JSON.stringify(meta));
      writeSeal(root, Object.keys(JSON.parse(readFileSync(join(root, ".stalecut", "seal.json"), "utf8"))));
    },
  });
});

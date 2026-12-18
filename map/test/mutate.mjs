import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { columnsFrom } from "../src/generation.mjs";
import { core, tempDir } from "./helpers.mjs";

// A generated project and random edits for the equivalence test: after any edits, `update` must leave the same map as a fresh `build`.
// A file is a small model (`world`), rendered to text; an edit changes a model, and the files whose text differs are the changed files.

/** A seeded random source (mulberry32), so a failing run can be replayed from its seed. */
export function random(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return { int, chance: (p) => next() < p, pick: (list) => list[int(list.length)] };
}

const NAMES = ["m0", "m1", "m2", "m3", "m4"];
const PKGS = ["p0", "p1", "p2"];
const BIG = `// ${"x".repeat(1_000_100)}\n`;
const lines = (count, text) => Array.from({ length: count }, () => text);

const jvmPath = (f) => `${f.root}/${f.pkg}/${f.cls}.${f.kind === "java" ? "java" : "kt"}`;

function java(f) {
  const imports = [...new Set(f.methods.flatMap((m) => m.calls).filter((c) => c.pkg !== f.pkg).map((c) => `import ${c.pkg}.${c.cls};`))];
  const methods = f.methods.map((m) => [`    ${m.vis} int ${m.name}(int x) {`, ...lines(m.pad, "        x += 1;"), ...(m.str ? [`        String s = "${m.str}";`] : []), ...m.calls.map((c) => `        x += new ${c.cls}().${c.method}(x);`), "        return x;", "    }"]).flat();
  return [`package ${f.pkg};`, ...imports, ...(f.ann ? [`@${f.ann}`] : []), `${f.vis}class ${f.cls} {`, ...methods, "}", ...(f.broken ? ["}}"] : []), ...(f.big ? [BIG] : [])].join("\n") + "\n";
}

function kotlin(f) {
  const imports = [...new Set(f.methods.flatMap((m) => m.calls).filter((c) => c.pkg !== f.pkg).map((c) => `import ${c.pkg}.${c.cls}`))];
  const methods = f.methods.map((m) => [`    ${m.vis} fun ${m.name}(x: Int): Int {`, "        var y = x", ...lines(m.pad, "        y += 1"), ...(m.str ? [`        val s = "${m.str}"`] : []), ...m.calls.map((c) => `        y += ${c.cls}().${c.method}(y)`), "        return y", "    }"]).flat();
  return [`package ${f.pkg}`, ...imports, ...(f.ann ? [`@${f.ann}`] : []), `${f.vis}class ${f.cls} {`, ...methods, "}", ...(f.broken ? ["}}"] : []), ...(f.big ? [BIG] : [])].join("\n") + "\n";
}

function typescript(f) {
  const calls = f.fns.flatMap((fn) => fn.calls);
  const named = new Map();
  for (const c of calls.filter((x) => x.how === "named")) named.set(c.stem, new Set([...(named.get(c.stem) ?? []), c.fn]));
  const imports = [
    ...[...named].map(([stem, names]) => `import { ${[...names].join(", ")} } from "./${stem}";`),
    ...[...new Set(calls.filter((c) => c.how === "ns").map((c) => c.stem))].map((stem) => `import * as ns_${stem} from "./${stem}";`),
    ...[...new Set(calls.filter((c) => c.how === "default").map((c) => c.stem))].map((stem) => `import d_${stem} from "./${stem}";`),
  ];
  const call = (c) => ({ ns: `ns_${c.stem}.${c.fn}`, default: `d_${c.stem}`, named: c.fn })[c.how];
  const fns = f.fns.map((fn) => [`${fn.exp ? "export " : ""}${f.def === fn.name ? "default " : ""}function ${fn.name}(x: number): number {`, ...lines(fn.pad, "  x += 1;"), ...fn.calls.map((c) => `  x += ${call(c)}(x);`), "  return x;", "}"]).flat();
  return [...imports, ...fns, ...(f.broken ? ["function (", "}}"] : []), ...(f.big ? [BIG] : [])].join("\n") + "\n";
}

function python(f) {
  const imports = [...new Set(f.funcs.flatMap((fn) => fn.calls).map((c) => `from py.${c.mod} import ${c.fn}`))];
  const funcs = f.funcs.flatMap((fn) => [`def ${fn.name}(x):`, ...lines(fn.pad, "    x += 1"), ...fn.calls.map((c) => `    x += ${c.fn}(x)`), "    return x", ""]);
  return [...imports, ...funcs, ...(f.broken ? ["def (:"] : [])].join("\n") + "\n";
}

function go(f) {
  const types = f.types.flatMap((t) => [`type ${t.name} struct{}`, ...t.methods.flatMap((m) => [`func (t ${t.name}) ${m}() int {`, "\treturn 1", "}"])]);
  const iface = f.iface ? [`type ${f.iface.name} interface {`, ...f.iface.methods.map((m) => `\t${m}() int`), "}"] : [];
  return ["package svc", ...types, ...iface, ...(f.broken ? ["func ("] : [])].join("\n") + "\n";
}

const TARGET_LINES = {
  spring: (t) => `  <bean class="${t}"/>`,
  manifest: (t) => `    <activity android:name="${t}"/>`,
  keep: (t) => `-keep class ${t} { *; }`,
  props: (t) => `app.class=${t}`,
};
const CONFIG_PATHS = { spring: "app/src/main/resources/beans.xml", manifest: "app/src/main/AndroidManifest.xml", keep: "lib/proguard-rules.pro", props: "app/src/main/resources/application.properties" };
const CONFIG_FRAME = {
  spring: (body) => `<?xml version="1.0"?>\n<beans>\n${body}\n</beans>\n`,
  manifest: (body) => `<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n  <application>\n${body}\n  </application>\n</manifest>\n`,
  keep: (body) => `${body}\n`,
  props: (body) => `${body}\n`,
};

const config = (f) => CONFIG_FRAME[f.flavor](f.targets.map(TARGET_LINES[f.flavor]).join("\n"));
const gradle = (f) => `dependencies {\n${f.deps ? "    implementation project(':lib')\n" : ""}}\n`;
const packageJson = (f) => `{\n  "name": "web"${f.main ? `,\n  "main": "src/${f.main}.ts"` : ""}\n}\n`;

const RENDER = {
  java: [java, jvmPath], kt: [kotlin, jvmPath], ts: [typescript, (f) => `web/src/${f.stem}.ts`], py: [python, (f) => `py/${f.mod}.py`], go: [go, (f) => `svc/${f.file}.go`],
  config: [config, (f) => CONFIG_PATHS[f.flavor]], gradle: [gradle, (f) => `${f.dir}/build.gradle`], npm: [packageJson, () => "web/package.json"],
};

/** @returns {Map<string, string>} path -> text of every file of the world (a later file with the same path wins) */
export const render = (world) => new Map(world.files.map((f) => [RENDER[f.kind][1](f), RENDER[f.kind][0](f)]));

const methodOf = (r, n, calls = []) => ({ name: NAMES[n % NAMES.length], vis: r.pick(["public", "private", "public"]), pad: r.int(3), str: null, calls });
const jvmFile = (r, kind, i) => ({
  kind, root: `${i % 2 ? "app" : "lib"}/src/main/${kind === "java" ? "java" : "kotlin"}`, pkg: `${kind === "java" ? "p" : "kp"}${i % 3}`, cls: `${kind === "java" ? "C" : "K"}${i}`,
  vis: kind === "java" ? "public " : "", ann: null, broken: false, big: false, methods: Array.from({ length: 1 + r.int(3) }, (_, n) => methodOf(r, r.int(5) + n)),
});
const tsFile = (r, i) => ({ kind: "ts", stem: `t${i}`, def: null, broken: false, big: false, fns: Array.from({ length: 1 + r.int(3) }, (_, n) => ({ name: `f${(i + n) % 4}`, exp: r.chance(0.7), pad: r.int(3), calls: [] })) });
const pyFile = (r, i) => ({ kind: "py", mod: `u${i}`, broken: false, funcs: Array.from({ length: 1 + r.int(2) }, (_, n) => ({ name: `${r.chance(0.3) ? "_" : ""}g${(i + n) % 3}`, pad: r.int(3), calls: [] })) });

/** The ids a call can name in a file of language `kind`: a method or function of some file (sometimes one that is not there). */
function callTo(r, world, kind) {
  const files = world.files.filter((f) => f.kind === kind);
  const f = r.pick(files);
  if (!f) return null;
  if (kind === "ts") return { stem: f.stem, fn: r.chance(0.9) ? r.pick(f.fns).name : "f9", how: r.pick(["named", "named", "ns", "default"]) };
  if (kind === "py") return { mod: f.mod, fn: r.pick(f.funcs).name };
  return { pkg: f.pkg, cls: f.cls, method: r.chance(0.9) ? r.pick(f.methods).name : "m9" };
}

const withCalls = (r, world, kind, holders) => holders.forEach((h) => Array.from({ length: r.int(3) }, () => callTo(r, world, kind)).filter(Boolean).forEach((c) => h.calls.push(c)));

/** A project of about 60 files in five languages, two Gradle modules, an npm package and four config files, with dead chains and cycles. */
export function makeWorld(r) {
  const world = { files: [], next: 100 };
  const add = (list) => list.forEach((f) => world.files.push(f));
  add(Array.from({ length: 18 }, (_, i) => jvmFile(r, "java", i)));
  add(Array.from({ length: 8 }, (_, i) => jvmFile(r, "kt", i)));
  add(Array.from({ length: 12 }, (_, i) => tsFile(r, i)));
  add(Array.from({ length: 6 }, (_, i) => pyFile(r, i)));
  for (const kind of ["java", "kt"]) world.files.filter((f) => f.kind === kind).forEach((f) => withCalls(r, world, kind, f.methods));
  withCalls(r, world, "ts", world.files.filter((f) => f.kind === "ts").flatMap((f) => f.fns));
  withCalls(r, world, "py", world.files.filter((f) => f.kind === "py").flatMap((f) => f.funcs));
  add([
    { kind: "go", file: "a", broken: false, types: [{ name: "Box", methods: ["Do", "Run"] }], iface: { name: "Doer", methods: ["Do"] } },
    { kind: "go", file: "b", broken: false, types: [{ name: "Cart", methods: ["Run", "Stop"] }], iface: null },
    { kind: "go", file: "c", broken: false, types: [{ name: "Pan", methods: ["Stop"] }], iface: { name: "Stopper", methods: ["Stop", "Run"] } },
    ...Object.keys(CONFIG_PATHS).map((flavor) => ({ kind: "config", flavor, targets: [`p${r.int(3)}.C${r.int(18)}`] })),
    { kind: "gradle", dir: "app", deps: false }, { kind: "gradle", dir: "lib", deps: false }, { kind: "npm", main: null },
  ]);
  return world;
}

const pickOf = (r, world, ...kinds) => r.pick(world.files.filter((f) => kinds.includes(f.kind)));
const holdersOf = (f) => f.methods ?? f.fns ?? f.funcs ?? [];

function fresh(r, world, kind) {
  const n = world.next++;
  if (kind === "ts") return tsFile(r, n);
  if (kind === "py") return pyFile(r, n);
  return { ...jvmFile(r, kind, n), pkg: `${kind === "java" ? "p" : "kp"}${r.int(3)}` };
}

// Each edit changes the world and returns what it did, or null when it did not apply.
const EDITS = {
  "body edit (lines shift)": (r, w) => { const h = r.pick(holdersOf(pickOf(r, w, "java", "kt", "ts", "py"))); if (!h) return null; h.pad += 1; return "body"; },
  "add method": (r, w) => { const f = pickOf(r, w, "java", "kt"); f.methods.push(methodOf(r, r.int(8), [])); withCalls(r, w, f.kind, [f.methods.at(-1)]); return `${f.cls}+${f.methods.at(-1).name}`; },
  "remove method": (r, w) => { const f = pickOf(r, w, "java", "kt", "ts", "py"); const list = f.methods ?? f.fns ?? f.funcs; if (list.length < 2) return null; return `${f.cls ?? f.stem ?? f.mod}-${list.splice(r.int(list.length), 1)[0].name}`; },
  "rename method": (r, w) => { const h = r.pick(holdersOf(pickOf(r, w, "java", "kt", "ts", "py"))); if (!h) return null; h.name = `${h.name}_${w.next++}`; return h.name; },
  "visibility": (r, w) => { const f = pickOf(r, w, "java", "kt", "ts"); const h = r.pick(holdersOf(f)); if (f.kind === "ts") h.exp = !h.exp; else if (r.chance(0.5)) f.vis = f.vis ? "" : f.kind === "java" ? "public " : "private "; else h.vis = h.vis === "private" ? "public" : "private"; return `vis ${f.cls ?? f.stem}`; },
  "add call (dead code becomes live)": (r, w) => { const f = pickOf(r, w, "java", "kt", "ts", "py"); const h = r.pick(holdersOf(f)); const c = callTo(r, w, f.kind); if (!c) return null; h.calls.push(c); return `call in ${f.cls ?? f.stem ?? f.mod}`; },
  "remove call": (r, w) => { const h = r.pick(holdersOf(pickOf(r, w, "java", "kt", "ts", "py")).filter((x) => x.calls.length)); if (!h) return null; h.calls.pop(); return "uncall"; },
  "second symbol with an existing name": (r, w) => { const f = pickOf(r, w, "java", "kt"); const name = r.pick(w.files.filter((x) => x.methods).flatMap((x) => x.methods)).name; f.methods.push({ ...methodOf(r, 0), name }); return `${f.cls} dup ${name}`; },
  "add file": (r, w) => { const f = fresh(r, w, r.pick(["java", "kt", "ts", "py"])); w.files.push(f); withCalls(r, w, f.kind, holdersOf(f)); return `new ${f.kind}`; },
  "delete file": (r, w) => { const f = pickOf(r, w, "java", "kt", "ts", "py", "go"); w.files.splice(w.files.indexOf(f), 1); return `delete ${f.cls ?? f.stem ?? f.mod ?? f.file}`; },
  "rename file": (r, w) => { const f = pickOf(r, w, "java", "kt", "ts", "py"); const n = w.next++; if (f.cls) f.cls = `${f.cls}x${n}`; else if (f.stem) f.stem = `${f.stem}x${n}`; else f.mod = `${f.mod}x${n}`; return `rename ${n}`; },
  "package change": (r, w) => { const f = pickOf(r, w, "java", "kt"); f.pkg = `${f.kind === "java" ? "p" : "kp"}${r.int(4)}`; return `${f.cls} -> ${f.pkg}`; },
  "default export": (r, w) => { const f = pickOf(r, w, "ts"); const fn = r.pick(f.fns); fn.exp = true; f.def = f.def === fn.name ? null : fn.name; return `default ${f.stem}`; },
  "annotation": (r, w) => { const f = pickOf(r, w, "java", "kt"); f.ann = f.ann ? null : r.pick(["Component", "Entity", "Test"]); return `ann ${f.cls}`; },
  "string naming a class": (r, w) => { const f = pickOf(r, w, "java", "kt"); const t = pickOf(r, w, "java", "kt"); const m = r.pick(f.methods); m.str = m.str ? null : `${t.pkg}.${t.cls}`; return `string ${f.cls}`; },
  "config target": (r, w) => { const f = pickOf(r, w, "config"); const t = pickOf(r, w, "java", "kt"); const fqn = `${t.pkg}.${t.cls}`; f.targets = f.targets.includes(fqn) ? f.targets.filter((x) => x !== fqn) : [...f.targets, fqn]; return `${f.flavor} ${fqn}`; },
  "syntax error": (r, w) => { const f = pickOf(r, w, "java", "kt", "ts", "py", "go"); f.broken = !f.broken; return `broken ${f.cls ?? f.stem ?? f.mod ?? f.file}`; },
  "file over 1 MB": (r, w) => { const f = pickOf(r, w, "java", "kt", "ts"); f.big = !f.big; return `big ${f.cls ?? f.stem}`; },
  "go method set": (r, w) => { const f = pickOf(r, w, "go"); const t = r.pick(f.types); const m = r.pick(["Do", "Run", "Stop"]); const holder = r.chance(0.5) && f.iface ? f.iface : t; holder.methods = holder.methods.includes(m) ? holder.methods.filter((x) => x !== m) : [...holder.methods, m]; return `go ${f.file} ${m}`; },
  "build file dependency": (r, w) => { const f = pickOf(r, w, "gradle"); f.deps = !f.deps; return `gradle ${f.dir}`; },
  "package.json main": (r, w) => { const f = pickOf(r, w, "npm"); const t = pickOf(r, w, "ts"); f.main = f.main ? null : t.stem; return `main ${f.main}`; },
  "generated folder": (r, w) => {
    const gen = w.files.find((f) => f.root === "app/build/generated");
    if (gen) w.files.splice(w.files.indexOf(gen), 1);
    else w.files.push({ ...jvmFile(r, "java", 99), root: "app/build/generated", pkg: "gen", cls: "Gen", ann: "Component" });
    return "generated";
  },
};
const TOUCH = "touch without change";

/** One round of 2-6 random edits. @returns {{log: string[], touch: string[]}} what was done; `touch` lists files to rewrite with the same text */
export function mutate(r, world) {
  const log = [];
  const touch = [];
  const names = [...Object.keys(EDITS), TOUCH];
  for (let n = 2 + r.int(5); n > 0; n--) {
    const name = r.pick(names);
    if (name === TOUCH) {
      touch.push(r.pick([...render(world).keys()]));
      log.push(`${name} ${touch.at(-1)}`);
      continue;
    }
    try {
      const done = EDITS[name](r, world);
      if (done) log.push(`${name}: ${done}`);
    } catch {
      // the edit needs a file kind the world no longer has: skipped
    }
  }
  return { log, touch };
}

/** Two folders that receive the same files: `live` is updated, `fresh` is built from scratch each round. */
export function folders() {
  return { live: tempDir(), fresh: tempDir(), disk: new Map() };
}

/** Writes the world to both folders and returns the changed paths (written, rewritten, deleted). */
export function sync(world, dirs, touch = []) {
  const next = render(world);
  const changed = new Set(touch);
  for (const [path, text] of next) {
    if (dirs.disk.get(path) === text && !touch.includes(path)) continue;
    changed.add(path);
    for (const dir of [dirs.live, dirs.fresh]) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
  }
  for (const path of dirs.disk.keys()) {
    if (next.has(path)) continue;
    changed.add(path);
    for (const dir of [dirs.live, dirs.fresh]) rmSync(join(dir, path));
  }
  dirs.disk = next;
  return [...changed];
}

const exec = promisify(execFile);

/** Runs the program (without the launcher) and fails with its message on a non-zero exit. */
export const runCore = (args) => exec(process.execPath, [core, ...args], { maxBuffer: 1 << 28 });

const MASK = /"builtAt":"[^"]*"/;
const filesOf = (dir) => readdirSync(join(dir, ".stalecut"), { recursive: true }).map((f) => f.replaceAll("\\", "/")).filter((f) => f === "map.json" || f.startsWith("map/")).sort();

/** The first difference between the maps in two folders, byte for byte except `builtAt`, or null. */
export function firstDifference(a, b) {
  const names = filesOf(a);
  if (JSON.stringify(names) !== JSON.stringify(filesOf(b))) return `map files differ: ${names.join(",")} vs ${filesOf(b).join(",")}`;
  for (const name of names.filter((n) => !n.endsWith("/"))) {
    const read = (dir) => { try { return readFileSync(join(dir, ".stalecut", name), "utf8").replace(MASK, '"builtAt":""'); } catch { return ""; } };
    const [x, y] = [read(a), read(b)];
    if (x === y) continue;
    if (name === "map.json") {
      const [mx, my] = [JSON.parse(x), JSON.parse(y)];
      const list = Object.keys(mx).find((k) => JSON.stringify(mx[k]) !== JSON.stringify(my[k]));
      const at = Array.isArray(mx[list]) ? mx[list].findIndex((v, i) => JSON.stringify(v) !== JSON.stringify(my[list][i])) : -1;
      return `${name} ${list}[${at}]: ${JSON.stringify(mx[list]?.[at])?.slice(0, 300)} vs ${JSON.stringify(my[list]?.[at])?.slice(0, 300)}`;
    }
    const [lx, ly] = [x.split("\n"), y.split("\n")];
    const i = lx.findIndex((l, n) => l !== ly[n]);
    return `${name} line ${i}: ${lx[i]?.slice(0, 300)} vs ${ly[i]?.slice(0, 300)}`;
  }
  return null;
}

// The state of a folder in a form that does not depend on how it was reached: per file, its facts, the keys (sorted), and its refs as objects.
function canonicalState(root) {
  const read = (name) => readFileSync(join(root, ".stalecut", "state", name));
  const meta = JSON.parse(read("meta.json").toString("utf8"));
  const refs = columnsFrom(read("refs.bin"), meta.count);
  const symbols = JSON.parse(read("symbols.json").toString("utf8"));
  const hidden = JSON.parse(read("hidden.json").toString("utf8"));
  const sources = meta.rows.filter((r) => r.lang);
  const idOf = (k) => (k < 0 ? null : symbols[k].id);
  return meta.rows.map(({ stat, keys, deps, symStart, symEnd, refStart, refEnd, hiddenStart, hiddenEnd, ...row }) => ({
    ...row, stat: stat !== null, keys: [...keys].sort(), deps: [...deps].sort(), symbols: symbols.slice(symStart, symEnd), hidden: hidden.slice(hiddenStart, hiddenEnd),
    refs: Array.from({ length: refEnd - refStart }, (_, j) => {
      const k = refStart + j;
      return [idOf(refs.from[k]), idOf(refs.to[k]), sources[refs.file[k]].path, meta.names[refs.name[k]], refs.line[k], refs.kind[k], refs.resolution[k], refs.source[k]];
    }),
  })).concat([{ sharded: meta.sharded, generated: meta.generated }]);
}

/** The first difference between the states of two folders (facts, dependency keys, refs), or null. */
export function stateDifference(a, b) {
  const [x, y] = [canonicalState(a), canonicalState(b)];
  if (x.length !== y.length) return `state rows: ${x.length} vs ${y.length}`;
  const at = x.findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(y[i]));
  if (at < 0) return null;
  const field = Object.keys(x[at]).find((k) => JSON.stringify(x[at][k]) !== JSON.stringify(y[at][k]));
  return `state row ${x[at].path} ${field}: ${JSON.stringify(x[at][field])?.slice(0, 300)} vs ${JSON.stringify(y[at][field])?.slice(0, 300)}`;
}

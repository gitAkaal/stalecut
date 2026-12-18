import { copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import test from "node:test";
import assert from "node:assert/strict";
import { buildMap, project, run, tempDir } from "./helpers.mjs";

// Everything under .stalecut/ can arrive with a pull request or an archive, so none of it is believed.
const LIB = "export function helper() {\n  return 1;\n}\n";
const USER = 'import { helper } from "./lib";\nexport function live() {\n  return helper();\n}\nlive();\n';
const FILES = { "src/lib.ts": LIB, "src/user.ts": USER };
const OLD = new Date(Date.now() - 3_600_000);

const entryFiles = (root) => readdirSync(join(root, ".stalecut", "cache"), { recursive: true }).filter((f) => f.endsWith(".gz")).map((f) => join(root, ".stalecut", "cache", f));
const level = (map, name) => map.verdicts.find((v) => v.symbol.endsWith(`#${name}`)).level;
const mapOf = (root) => JSON.parse(readFileSync(join(root, ".stalecut", "map.json"), "utf8"));

// A project built in one folder and moved to another, the way a shipped .stalecut arrives.
function shipped(files, tamper) {
  const from = project(files);
  buildMap(from);
  tamper(from);
  const to = tempDir();
  cpSync(from, to, { recursive: true, preserveTimestamps: true });
  return to;
}

test("a forged cache entry that arrives with the repository is not used", () => {
  const to = shipped(FILES, (root) => {
    for (const file of entryFiles(root)) {
      const entry = JSON.parse(gunzipSync(readFileSync(file)));
      if (entry.extracted) entry.extracted.refs = [];
      writeFileSync(file, gzipSync(JSON.stringify(entry)));
    }
  });
  const map = buildMap(to);
  assert.equal(level(map, "helper"), "used", "the real refs are parsed again");
});

test("a stat index that arrives with the repository is not believed, even with the old time and size", () => {
  const to = shipped(FILES, (root) => {
    for (const path of ["src/lib.ts", "src/user.ts"]) utimesSync(join(root, path), OLD, OLD);
    buildMap(root);
  });
  const edited = USER.replace('import { helper } from "./lib";', '//import { helper } from "./lib"').replace("return helper();", "return 1;").padEnd(USER.length);
  assert.equal(edited.length, USER.length, "same size as before");
  writeFileSync(join(to, "src/user.ts"), edited);
  utimesSync(join(to, "src/user.ts"), OLD, OLD);
  const map = buildMap(to);
  assert.ok(map.symbols.some((s) => s.name === "live"));
  assert.equal(map.files.find((f) => f.path === "src/user.ts").sha256, sha(readFileSync(join(to, "src/user.ts"))), "the file was read again");
  assert.equal(level(map, "helper"), "likely", "helper lost its caller");
});

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("an entry of the wrong shape, or one that inflates past the cap, is dropped and parsed again", () => {
  const root = project(FILES);
  buildMap(root);
  const [bad, bomb] = entryFiles(root);
  writeFileSync(bad, gzipSync(JSON.stringify({ status: "parsed", extracted: { symbols: "x" } })));
  writeFileSync(bomb, gzipSync(Buffer.alloc(80 * 1024 * 1024)));
  const map = buildMap(root);
  assert.equal(level(map, "helper"), "used");
  assert.ok(entryFiles(root).every((f) => readFileSync(f).length < 100_000), "the bad entries were replaced");
});

test("a map this checkout did not write is refused, whatever it says: a rewritten copy, an edit in place, a copied folder, no seal", () => {
  const root = project(FILES);
  const map = buildMap(root);
  const file = join(root, ".stalecut", "map.json");
  const refused = (why) => {
    const done = run(["unused", "--root", root]);
    assert.equal(done.status, 2, why);
    assert.match(done.stderr, /was not written by a build in this checkout/, why);
  };
  assert.equal(run(["unused", "--root", root]).status, 0);
  map.verdicts.forEach((v) => Object.assign(v, { level: "certain", reasons: ["no references"] }));
  writeFileSync(file, JSON.stringify(map));
  refused("edited in place");
  assert.equal(run(["build", "--root", root]).status, 0);
  const kept = readFileSync(file);
  rmSync(file);
  writeFileSync(file, kept);
  refused("same bytes, new file");
  assert.equal(run(["build", "--root", root]).status, 0);
  rmSync(join(root, ".stalecut", "seal.json"));
  refused("no seal");
  assert.equal(run(["build", "--root", root]).status, 0);
  const copy = project(FILES);
  mkdirSync(join(copy, ".stalecut"));
  for (const name of ["map.json", "seal.json"]) copyFileSync(join(root, ".stalecut", name), join(copy, ".stalecut", name));
  assert.equal(run(["unused", "--root", copy]).status, 2);
});

test("a map whose files changed is refused", () => {
  const root = project(FILES);
  buildMap(root);
  writeFileSync(join(root, "src/lib.ts"), `${LIB}// edited\n`);
  const stale = run(["unused", "--root", root]);
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, /src\/lib\.ts is gone, a link, or changed since the map was built/);
});

test(".stalecut gets a .gitignore that keeps everything but the baseline out of commits", () => {
  const root = project(FILES);
  buildMap(root);
  assert.equal(readFileSync(join(root, ".stalecut", ".gitignore"), "utf8"), "*\n!baseline.json\n");
});

test("build --fresh drops the cache first", () => {
  const root = project(FILES);
  buildMap(root);
  const before = entryFiles(root);
  for (const file of before) writeFileSync(file, "junk");
  assert.equal(run(["build", "--fresh", "--root", root]).status, 0);
  assert.ok(entryFiles(root).every((f) => readFileSync(f).length > 10 && gunzipSync(readFileSync(f))));
});

test("a sharded card of a symbol that is not used refuses when an unrelated file changed, a used one only checks the files it shows", () => {
  const files = { "src/a.ts": "function spare() {\n  return 1;\n}\nfunction busy() {\n  return 2;\n}\nbusy();\n", "src/c.ts": "export function other() {\n  return 3;\n}\n" };
  const root = project(files);
  assert.equal(run(["build", "--shard", "--root", root]).status, 0);
  writeFileSync(join(root, "src/c.ts"), `import { spare } from "./a";\nexport function other() {\n  return spare();\n}\n`);
  const dead = run(["refs", "ts:src/a.ts#spare", "--root", root]);
  assert.equal(dead.status, 2, "a certain card must not be shown while another file may call it now");
  assert.match(dead.stderr, /src\/c\.ts/);
  assert.equal(run(["refs", "ts:src/a.ts#busy", "--root", root]).status, 0, "a used symbol cannot become a wrong deletion");
});

test("a config file edited after the build makes unused and refs refuse, single or sharded, like a changed source file", () => {
  const files = { "app/src/main/java/x/Hid.java": "package x;\n\npublic class Hid {\n  void run() {}\n}\n", "app/src/main/AndroidManifest.xml": '<manifest package="x"><application/></manifest>\n' };
  for (const shard of [[], ["--shard"]]) {
    const root = project(files);
    assert.equal(run(["build", "--root", root, ...shard]).status, 0);
    assert.equal(run(["unused", "--root", root]).status, 0);
    writeFileSync(join(root, "app/src/main/AndroidManifest.xml"), '<manifest package="x"><application><activity android:name="x.Hid"/></application></manifest>\n');
    for (const command of [["unused"], ["refs", "java:app/src/main/java/x/Hid.java#Hid"]]) {
      const stale = run([...command, "--root", root]);
      assert.equal(stale.status, 2, command.join(" "));
      assert.match(stale.stderr, /AndroidManifest\.xml is gone, a link, or changed since the map was built/);
    }
    assert.equal(run(["update", "--root", root, "--files", "none.txt"]).status, 0);
    assert.equal(run(["unused", "--root", root]).status, 0, "an update takes the new manifest in");
  }
});

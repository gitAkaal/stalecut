import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { writeEntry } from "../src/cache.mjs";
import { buildMap, core, link, project, run, tempDir } from "./helpers.mjs";

const SRC = { "src/a.ts": "function spare() {\n  return 1;\n}\n" };
const GRAPH = JSON.stringify({ graph: { schema_version: 1 }, nodes: [], links: [] });

// A folder outside the project that must stay untouched, with a marker file inside.
function outside() {
  const dir = project({ "keep/marker.txt": "mine", "secret.json": GRAPH, "cache/ab/x.gz": "data" });
  return { dir, listing: () => readdirSync(dir, { recursive: true }).sort() };
}

test("a .stalecut that is a link is refused by the launcher and by the program, and nothing is written through it", () => {
  for (const launcher of [undefined, core]) {
    const far = outside();
    const before = far.listing();
    const root = project(SRC);
    link(far.dir, join(root, ".stalecut"));
    const done = run(["build", "--root", root], { launcher });
    assert.equal(done.status, 2, done.stderr);
    assert.match(done.stderr, /\.stalecut is a link or not a directory/);
    assert.deepEqual(far.listing(), before);
  }
});

test("a .stalecut that is a plain file is refused", () => {
  const root = project({ ...SRC, ".stalecut": "x" });
  assert.equal(run(["build", "--root", root]).status, 2);
});

test("a cache or map folder that is a link is refused, and the files behind it are not deleted", () => {
  for (const sub of ["cache", "map"]) {
    const far = outside();
    const before = far.listing();
    const root = project(SRC);
    mkdirSync(join(root, ".stalecut"));
    link(far.dir, join(root, ".stalecut", sub));
    const done = run(["build", "--root", root]);
    assert.equal(done.status, 2, done.stderr);
    assert.match(done.stderr, new RegExp(`${sub} is a link`));
    assert.deepEqual(far.listing(), before);
  }
});

test("a graph or report folder that is a link to the outside is refused", () => {
  const far = outside();
  const root = project(SRC);
  link(far.dir, join(root, "linked"));
  for (const flags of [["--graphify", "linked/secret.json"], ["--reports", "linked"]]) {
    const done = run(["build", "--root", root, ...flags]);
    assert.equal(done.status, 2, flags.join(" "));
    assert.match(done.stderr, /outside the project root/);
  }
});

test("a folder link inside the project is not followed when listing, and a map entry through it is refused when reading", () => {
  const far = project({ "leak.ts": "export const leaked = 1;\n" });
  const root = project(SRC);
  link(far, join(root, "linked"));
  const map = buildMap(root);
  assert.deepEqual(map.files.map((f) => f.path), ["src/a.ts"]);
  const forged = { ...map, symbols: map.symbols.map((s) => ({ ...s, file: "linked/leak.ts" })) };
  writeFileSync(join(root, ".stalecut", "map.json"), JSON.stringify(forged));
  const card = run(["refs", forged.symbols[0].id, "--root", root]);
  assert.equal(card.status, 2);
  assert.doesNotMatch(card.stdout, /leaked/);
});

test("a root given as a link works, and the map lands in the real folder", () => {
  const root = project(SRC);
  const via = join(tempDir(), "via");
  link(root, via);
  const done = run(["build", "--root", via]);
  assert.equal(done.status, 0, done.stderr);
  assert.ok(existsSync(join(root, ".stalecut", "map.json")));
});

test("a filesystem root or the home folder as --root is refused before anything is read", () => {
  for (const root of [homedir(), join(homedir(), "..", "..", "..").slice(0, 3)]) {
    const done = run(["build", "--root", root]);
    assert.equal(done.status, 2, root);
    assert.match(done.stderr, /filesystem root or the home folder/);
  }
});

test("a baseline.json that is a file link is replaced, not written through", (t) => {
  const far = project({ "target.txt": "mine" });
  const root = project(SRC);
  mkdirSync(join(root, ".stalecut"));
  try {
    symlinkSync(join(far, "target.txt"), join(root, ".stalecut", "baseline.json"), "file");
  } catch {
    return t.skip("file links need a privilege on this machine");
  }
  buildMap(root);
  assert.equal(run(["baseline", "write", "--root", root]).status, 0);
  assert.equal(readFileSync(join(far, "target.txt"), "utf8"), "mine");
});

test("a cache/<xx> folder that is a link is refused before anything is created, written or deleted, with and without --fresh", () => {
  for (const flags of [[], ["--fresh"]]) {
    const far = outside();
    const before = far.listing();
    const root = project(SRC);
    mkdirSync(join(root, ".stalecut", "cache"), { recursive: true });
    link(far.dir, join(root, ".stalecut", "cache", "ab"));
    const done = run(["build", "--root", root, ...flags]);
    assert.equal(done.status, 2, done.stderr);
    assert.match(done.stderr, /cache\/ab is a link/);
    assert.deepEqual(far.listing(), before);
    assert.ok(lstatSync(join(root, ".stalecut", "cache", "ab")).isSymbolicLink(), "--fresh must not delete anything before the link check");
    assert.ok(!existsSync(join(root, ".stalecut", "map.json")));
  }
});

test("a cache bucket that turns into a link after the start is refused when an entry is written", () => {
  const far = outside();
  const root = project(SRC);
  const write = () => writeEntry(root, "src/a.ts", "ab".repeat(32), 1, { status: "skipped:big", extracted: null });
  write();
  const bucket = join(root, ".stalecut", "cache", readdirSync(join(root, ".stalecut", "cache"))[0]);
  rmSync(bucket, { recursive: true });
  link(far.dir, bucket);
  const before = far.listing();
  assert.throws(write, /is a link/);
  assert.deepEqual(far.listing(), before);
});

test("a folder swapped for a link while the program runs is refused at its next read", async () => {
  const far = outside();
  const root = project({ "d/x.txt": "inside" });
  const { realpathSync } = await import("node:fs");
  const { regularFile } = await import("../src/inputs.mjs");
  const real = realpathSync(root);
  assert.equal(regularFile(real, "d/x.txt").rel, "d/x.txt");
  rmSync(join(real, "d"), { recursive: true });
  link(far.dir, join(real, "d"));
  writeFileSync(join(far.dir, "x.txt"), "outside");
  assert.throws(() => regularFile(real, "d/x.txt"), /outside the project root/);
});

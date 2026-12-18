// Measures the map on a generated Java project: cold build, warm build, three updates (a comment appended to 20 files, a line added at the top of 20 files, one widely used method renamed) and two `refs` cards.
// Usage: node perf.mjs [--files 10000] [--keep]   (about 100 lines a file, so 10000 files is about 1M lines)
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const launcher = fileURLToPath(new URL("../skills/stalecut/map/stalecut-map.mjs", import.meta.url));
const PACKAGES = 50;
const METHODS = 10;
const UPDATE_FILES = 20;

const packageOf = (i) => `com.acme.p${i % PACKAGES}`;

/** One class: ten methods that call methods of the next three classes. */
function source(i, count) {
  const calls = [1, 2, 3].map((d) => (i + d) % count);
  const imports = calls.map((c) => `import ${packageOf(c)}.C${c};`).join("\n");
  const methods = Array.from({ length: METHODS }, (_, m) => `
    /** Method ${m} of class ${i}. */
    public int m${m}(int x) {
        int total = x;
        for (int k = 0; k < ${m + 2}; k++) {
            total += k * ${i % 7};
        }
        ${calls.map((c) => `total += new C${c}().m${m}(total);`).join("\n        ")}
        return total;
    }`).join("\n");
  return `package ${packageOf(i)};\n\n${imports}\n\npublic class C${i} {${methods}\n}\n`;
}

/** Writes `count` Java files under `root`. */
function generate(root, count) {
  for (let i = 0; i < count; i++) {
    const dir = join(root, "src", "main", "java", ...packageOf(i).split("."));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `C${i}.java`), source(i, count));
  }
  return [...Array(count).keys()].map((i) => `src/main/java/${packageOf(i).replaceAll(".", "/")}/C${i}.java`);
}

/** Runs the launcher and returns { seconds, stdout }. `ok` is the exit status that counts as success. */
function timed(args, ok = 0) {
  const start = process.hrtime.bigint();
  const done = spawnSync(process.execPath, [launcher, ...args], { encoding: "utf8", maxBuffer: 1 << 30 });
  if (done.status !== ok) throw new Error(done.stderr);
  return { seconds: Number(process.hrtime.bigint() - start) / 1e9, stdout: done.stdout };
}

/**
 * @returns {{files: number, floor: number, cold: number, warm: number, update: number, shift: number, rename: number, refs: number, refsUnused: number}}
 *   seconds for each step. `update` appends a comment to 20 files, `shift` adds a line at the top of 20 files so every line number
 *   in them moves, `rename` renames one method that other files call by name. `refs` is the card of a used class, which checks only
 *   the files it shows, `refsUnused` the card of a method that is not used, which checks every file of the map. `floor` is a command
 *   that does nothing (usage error, exit 2): the launcher and two Node starts every command pays.
 */
export function measure(root, files) {
  const paths = generate(root, files);
  const base = ["--root", root];
  const floor = timed(["usage"], 2).seconds;
  const cold = timed(["build", ...base]).seconds;
  const warm = timed(["build", ...base]).seconds;
  const step = Math.max(1, Math.floor(paths.length / UPDATE_FILES));
  const changed = paths.filter((_, i) => i % step === 0).slice(0, UPDATE_FILES);
  for (const path of changed) appendFileSync(join(root, path), "// edited\n");
  const update = timed(["update", ...base, "--files", changed.join(",")]).seconds;
  for (const path of changed) {
    const file = join(root, path);
    const text = readFileSync(file, "utf8");
    const second = text.indexOf("\n") + 1; // a new second line moves every line below it
    writeFileSync(file, `${text.slice(0, second)}// shifted\n${text.slice(second)}`);
  }
  const shift = timed(["update", ...base, "--files", changed.join(",")]).seconds;
  const refs = timed(["refs", `java:${paths[1]}#C1`, ...base]).seconds;
  const refsUnused = timed(["refs", `java:${paths[1]}#C1.m1`, ...base]).seconds;
  writeFileSync(join(root, paths[1]), readFileSync(join(root, paths[1]), "utf8").replace("int m1(", "int renamed("));
  const rename = timed(["update", ...base, "--files", paths[1]]).seconds;
  return { files, floor, cold, warm, update, shift, rename, refs, refsUnused };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { files: { type: "string", default: "10000" }, keep: { type: "boolean" } } });
  const root = mkdtempSync(join(tmpdir(), "stalecut-perf-"));
  try {
    console.log(JSON.stringify(measure(root, Number(values.files))));
  } finally {
    if (!values.keep) rmSync(root, { recursive: true, force: true });
  }
}

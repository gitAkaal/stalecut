// Starts stalecut-map under Node's permission model, after checking the bundle against SHA256SUMS.
// The program itself can read only the project and this folder, write only <root>/.stalecut, and spawn nothing.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const { values } = parseArgs({ args: argv, strict: false, options: { root: { type: "string" } } });
const root = resolve(typeof values.root === "string" ? values.root : ".");

for (const line of readFileSync(join(here, "SHA256SUMS"), "utf8").split("\n").filter(Boolean)) {
  const [sum, file] = line.split("  ");
  if (createHash("sha256").update(readFileSync(join(here, file))).digest("hex") !== sum) {
    console.error(`stalecut-map: ${file} does not match SHA256SUMS. Reinstall Stalecut.`);
    process.exit(2);
  }
}

mkdirSync(join(root, ".stalecut"), { recursive: true });
const run = spawnSync(process.execPath, [
  "--permission",
  "--allow-worker",
  "--disable-warning=PERM0006",
  "--disable-warning=ExperimentalWarning",
  `--allow-fs-read=${root}`,
  `--allow-fs-read=${here}`,
  `--allow-fs-write=${join(root, ".stalecut")}`,
  join(here, "stalecut-map.core.mjs"),
  ...argv,
], { stdio: "inherit" });
process.exit(run.status ?? 2);

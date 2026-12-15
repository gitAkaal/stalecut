// Starts stalecut-map under Node's permission model, after checking the bundle against SHA256SUMS.
// The program itself can read only the project and this folder, write only <root>/.stalecut, and spawn nothing.
// Every path handed to the permission model is a real path, and a `.stalecut` that is a link is refused.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const refuse = (message) => {
  console.error(`stalecut-map: ${message}`);
  process.exit(2);
};

/** Node versions with the permission-model fix for CVE-2025-55130 (symlink bypass; nodejs.org December 2025 security releases): 22.22.0, 24.13.0, 25.3.0 and later. */
export function supportedNode(version) {
  const [major, minor] = version.split(".").map(Number);
  if (major === 22) return minor >= 22;
  if (major === 24) return minor >= 13;
  if (major === 25) return minor >= 3;
  return major > 25;
}

function main() {
  if (!supportedNode(process.versions.node)) refuse(`Node ${process.versions.node} has a permission-model bypass (CVE-2025-55130). Update to Node 22.22, 24.13, 25.3 or newer.`);
  const here = realpathSync(dirname(fileURLToPath(import.meta.url)));
  const argv = process.argv.slice(2);
  const { values } = parseArgs({ args: argv, strict: false, options: { root: { type: "string" } } });
  const asked = resolve(typeof values.root === "string" ? values.root : ".");
  const root = realpathSync(asked);
  if (root === parse(root).root || root === realpathSync(homedir())) refuse(`${asked} is a filesystem root or the home folder; run it inside a project.`);

  for (const line of readFileSync(join(here, "SHA256SUMS"), "utf8").split("\n").filter(Boolean)) {
    const [sum, file] = line.split("  ");
    if (createHash("sha256").update(readFileSync(join(here, file))).digest("hex") !== sum) refuse(`${file} does not match SHA256SUMS. Reinstall Stalecut.`);
  }

  const store = join(root, ".stalecut");
  let found = null;
  try {
    found = lstatSync(store);
  } catch {
    mkdirSync(store);
  }
  if (found && !found.isDirectory()) refuse(`${store} is a link or not a directory. Remove it and run again.`);

  const run = spawnSync(process.execPath, [
    "--permission",
    "--allow-worker",
    "--disable-warning=PERM0006",
    "--disable-warning=ExperimentalWarning",
    `--allow-fs-read=${root}`,
    `--allow-fs-read=${here}`,
    `--allow-fs-write=${store}`,
    join(here, "stalecut-map.core.mjs"),
    ...argv,
    "--root",
    root,
  ], { stdio: "inherit" });
  process.exit(run.status ?? 2);
}

if (realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) main();

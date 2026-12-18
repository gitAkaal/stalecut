import { lstatSync } from "node:fs";
import { join } from "node:path";
import { readInput, writeStore } from "./inputs.mjs";
import { validSeal } from "./validate.mjs";

const SEAL = join(".stalecut", "seal.json");

// The seal is what makes a map this checkout's own: the inode and changed time of each file of it, taken right after the write.
// A copy of the folder, an archive or a repository does not carry them (they are hard to guess, not secret), and an edit in place changes the changed time.
export function writeSeal(root, rels) {
  const stamp = (rel) => {
    const { ino, ctimeMs } = lstatSync(join(root, rel));
    return [rel, [ino, ctimeMs]];
  };
  writeStore(root, SEAL, JSON.stringify(Object.fromEntries(rels.map(stamp))));
}

export function checkSeal(root, rels) {
  let seal = null;
  try {
    seal = JSON.parse(readInput(root, SEAL).text);
  } catch {
    // no seal, or not readable: the map is refused below
  }
  for (const rel of rels) {
    const { ino, ctimeMs } = lstatSync(join(root, rel));
    const known = validSeal(seal) && Object.hasOwn(seal, rel) ? seal[rel] : null;
    if (known?.[0] !== ino || known[1] !== ctimeMs) throw new Error(`${rel} was not written by a build in this checkout, or was edited since. Run build again (build --fresh for a branch that is not yours).`);
  }
}


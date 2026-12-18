import test from "node:test";
import assert from "node:assert/strict";
import { firstDifference, stateDifference, folders, makeWorld, mutate, random, runCore, sync } from "./mutate.mjs";

// After any edits, `update --files <changed files>` must leave exactly the map a fresh `build` of the same files gives.
// Rounds chain on one folder, so drift accumulates. STALECUT_FUZZ_ROUNDS and STALECUT_FUZZ_SEED replay or lengthen a run.
const ROUNDS = Number(process.env.STALECUT_FUZZ_ROUNDS ?? 25);
const SEED = Number(process.env.STALECUT_FUZZ_SEED ?? 20261218);

test(`update equals a fresh build after ${ROUNDS} rounds of random edits (seed ${SEED})`, async () => {
  const r = random(SEED);
  const world = makeWorld(r);
  const dirs = folders();
  sync(world, dirs);
  let edits = ["initial build"];
  let sharded = r.chance(0.5);
  for (let round = 0; round <= ROUNDS; round++) {
    if (r.chance(0.15)) sharded = !sharded; // mostly the same layout twice in a row, which is what an incremental save needs
    const shard = sharded ? ["--shard"] : [];
    const changed = round === 0 ? [] : sync(world, dirs, edits.touch);
    const live = round === 0 ? runCore(["build", "--root", dirs.live, ...shard]) : runCore(["update", "--root", dirs.live, "--files", changed.join(",") || "nothing-changed.txt", ...shard]);
    const fresh = runCore(["build", "--fresh", "--root", dirs.fresh, ...shard]);
    await Promise.all([live, fresh]);
    const same = firstDifference(dirs.live, dirs.fresh) ?? stateDifference(dirs.live, dirs.fresh);
    assert.equal(same, null, `seed ${SEED}, round ${round}, ${shard.length ? "sharded" : "single file"}, edits: ${edits.log?.join("; ")}, changed: ${changed.join(",")}\n${same}`);
    edits = mutate(r, world);
  }
});

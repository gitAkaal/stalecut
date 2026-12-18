import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { measure } from "../perf.mjs";

// Times are not compared with fixed limits (CI machines differ). The checks catch what breaks scaling: work that grows with
// the square of the project, a cache that does not help, and an update that costs as much as a cold build.
const SMALL = 300;
const LARGE = 1200;
const timesFor = (files) => {
  const root = mkdtempSync(join(tmpdir(), "stalecut-perf-"));
  try {
    return measure(root, files);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

test("build time grows about in step with the project, and the cache and update pay off", () => {
  const small = timesFor(SMALL);
  const large = timesFor(LARGE);
  const growth = LARGE / SMALL;
  console.log(JSON.stringify({ small, large }));
  assert.ok(large.cold < small.cold * growth * 2.5, `cold build grew ${(large.cold / small.cold).toFixed(1)}x for ${growth}x the files`);
  assert.ok(large.warm < large.cold * 0.8, "a warm build is not clearly faster than a cold one");
  for (const kind of ["update", "shift"]) assert.ok(large[kind] < large.cold * 0.8, `an update (${kind}) is not clearly faster than a cold build`);
  assert.ok(large.refs < 2, `refs took ${large.refs} s`);
});

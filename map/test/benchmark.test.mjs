import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const fixtures = new URL("../../benchmark/map-fixtures/", import.meta.url);
const score = new URL("../../benchmark/map-score.mjs", import.meta.url);

for (const name of readdirSync(fixtures)) {
  const dir = new URL(`${name}/`, fixtures);
  const key = JSON.parse(readFileSync(new URL("answer-key.json", dir), "utf8"));
  const items = [...key.deletable, ...key.mustKeep];

  test(`${name}: every answer-key id points at a real name in a real file`, () => {
    assert.ok(key.deletable.length > 0 && key.mustKeep.length > 0);
    assert.equal(new Set(items.map((i) => i.id)).size, items.length);
    for (const { id } of items) {
      const [file, qualified] = id.slice(id.indexOf(":") + 1).split("#");
      assert.ok(existsSync(new URL(file, dir)), `${id}: no such file`);
      const bare = qualified.split(".").pop();
      assert.ok(readFileSync(new URL(file, dir), "utf8").includes(bare), `${id}: name not in file`);
    }
    for (const { trap } of key.mustKeep) assert.ok(trap);
  });

  test(`${name}: a whole-word grep baseline makes wrong deletions`, () => {
    const out = execFileSync(process.execPath, [fileURLToPath(score), fileURLToPath(dir)], { encoding: "utf8" });
    assert.match(out, /Wrong deletions: [1-9]/);
  });
}

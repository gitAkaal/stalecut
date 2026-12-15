import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { supportedNode } from "../launcher.mjs";

test("the launcher refuses Node versions with the permission-model symlink bypass (CVE-2025-55130)", () => {
  for (const old of ["20.20.0", "22.13.0", "22.21.1", "23.11.0", "24.12.0", "25.2.1"]) assert.equal(supportedNode(old), false, old);
  for (const fixed of ["22.22.0", "22.23.1", "24.13.0", "24.14.0", "25.3.0", "25.9.9", "26.0.0"]) assert.equal(supportedNode(fixed), true, fixed);
  assert.equal(supportedNode(process.versions.node), true, "the Node running the tests is supported");
});

test("package.json engines and package-lock.json say the same as the launcher", () => {
  const engines = "^22.22.0 || ^24.13.0 || >=25.3.0";
  assert.equal(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).engines.node, engines);
  assert.equal(JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8")).packages[""].engines.node, engines);
});

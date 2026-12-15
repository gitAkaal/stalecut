import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const refs = new URL("../../skills/stalecut/references/", import.meta.url);
const text = (url) => readFileSync(url, "utf8");

test("every command and option the reviewer is told to use exists in the program", () => {
  const usage = text(new URL("../src/cli.mjs", import.meta.url));
  const told = text(new URL("reviewer.md", refs)) + text(new URL("../SKILL.md", refs));
  for (const word of ["build", "update --files", "unused --files", "refs", "cards --budget", "--dir", "--resume", "--keep", "--delete", "--skip", "baseline check", "baseline write", "modules --mermaid", "--reports"]) {
    assert.ok(told.includes(word), `reviewer.md or SKILL.md does not mention ${word}`);
    const [command, option] = word.split(" ");
    assert.ok(usage.includes(command.startsWith("--") ? command : `  ${command}`) && (!option || usage.includes(option.replace(/^--/, "--"))), `the program has no ${word}`);
  }
});

test("the map's fallback and every profile are written down", () => {
  assert.match(text(new URL("../SKILL.md", refs)), /Reference map not used/);
  assert.match(text(new URL("core.md", refs)), /reference map/);
  const profiles = readdirSync(refs).filter((f) => f.startsWith("profile-"));
  assert.equal(profiles.length, 5);
  for (const file of profiles) assert.match(text(new URL(file, refs)), /## If the reference map is available/, file);
});

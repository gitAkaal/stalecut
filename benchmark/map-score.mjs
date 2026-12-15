// Scores "certain" deletions against a map fixture's answer key.
// Usage: node benchmark/map-score.mjs <fixture-dir> [certain.json]
// certain.json is a JSON array of symbol ids marked certain. Without it, a whole-word grep
// baseline is scored: a symbol with no mention besides its declaration counts as certain.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, certainPath] = process.argv.slice(2);
if (!dir) throw new Error("Usage: node benchmark/map-score.mjs <fixture-dir> [certain.json]");

const key = JSON.parse(readFileSync(join(dir, "answer-key.json"), "utf8"));
const bareName = (id) => id.split("#")[1].replace(/~\d+$/, "").split(".").pop();

function grepBaseline() {
  const texts = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name !== "answer-key.json")
    .map((e) => readFileSync(join(e.parentPath, e.name), "utf8"));
  const mentions = (name) => texts.reduce((n, t) => n + (t.match(new RegExp(`\\b${name}\\b`, "g"))?.length ?? 0), 0);
  return [...key.deletable, ...key.mustKeep].map((i) => i.id).filter((id) => mentions(bareName(id)) <= 1);
}

const certain = new Set(certainPath ? JSON.parse(readFileSync(certainPath, "utf8")) : grepBaseline());
const wrong = key.mustKeep.filter((i) => certain.has(i.id));
const caught = key.deletable.filter((i) => certain.has(i.id));

console.log(`Fixture: ${dir} (${certainPath ?? "grep baseline"})`);
console.log(`Wrong deletions: ${wrong.length}  (${wrong.map((i) => `${i.id} [${i.trap}]`).join("; ") || "-"})`);
console.log(`Recall at certain: ${caught.length}/${key.deletable.length}`);

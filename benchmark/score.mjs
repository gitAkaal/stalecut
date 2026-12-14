// Scores a review report against the answer key.
// Usage: node benchmark/score.mjs <report.md> [answer-key.json]
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [reportPath, keyPath = join(dirname(fileURLToPath(import.meta.url)), "answer-key.json")] = process.argv.slice(2);
if (!reportPath) throw new Error("Usage: node benchmark/score.mjs <report.md> [answer-key.json]");

const key = JSON.parse(readFileSync(keyPath, "utf8"));
// Findings are table rows or list items; skip table header separators.
const lines = readFileSync(reportPath, "utf8")
  .split(/\r?\n/)
  .filter((l) => /^\s*(\||[-*]|\d+\.)/.test(l) && !/^\s*\|[\s|:-]+\|\s*$/.test(l))
  .map((l) => l.toLowerCase());

const hits = (item) => lines.filter((l) => item.match.every((group) => group.some((w) => l.includes(w.toLowerCase()))));

const found = key.mustFlag.filter((i) => hits(i).length > 0);
const sprung = key.traps.filter((t) => hits(t).length > 0);
const missed = key.mustFlag.filter((i) => !found.includes(i));

console.log(`Report: ${reportPath}`);
console.log(`Caught: ${found.length}/${key.mustFlag.length}  (${found.map((i) => i.id).join(" ") || "-"})`);
console.log(`Missed: ${missed.map((i) => `${i.id} ${i.what}`).join("; ") || "-"}`);
console.log(`Traps fallen into: ${sprung.length}/${key.traps.length}  (${sprung.map((t) => t.id).join(" ") || "-"})`);
console.log("Keyword matching is approximate: read the report to confirm each hit.");

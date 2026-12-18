// Stalecut GitHub Action: the diff-aware report. It reuses the reference map (skills/stalecut/map) for every
// verdict and only decides which findings belong to this pull request and how to print them safely.
// Usage: node report.mjs --root DIR --base SHA --comment-out FILE --summary-out FILE [--max N]
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const MARKER = "<!-- stalecut-report -->";
const HOME = "https://github.com/gitAkaal/stalecut";
const LEVELS = ["certain", "likely", "ask"];
const HEAD = { certain: "Certain: nothing refers to these", likely: "Likely: public code nothing in the project uses", ask: "Ask: check by hand before changing" };
const WHY = { added: "added or changed in this PR", orphaned: "no longer used after this PR" };
const launcher = join(dirname(fileURLToPath(import.meta.url)), "..", "skills", "stalecut", "map", "stalecut-map.mjs");

/** One line of plain text, at most `max` characters, with control characters turned into spaces. */
const flat = (text, max = 160) => {
  const one = String(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
  return one.length > max ? `${one.slice(0, max - 3)}...` : one;
};

/** Outside text as markdown text: every ASCII punctuation mark is escaped, so no link, mention, tag or image can form. */
export const escapeText = (text) => flat(text).replace(/[!-/:-@[-`{-~]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "@": "&#64;" })[c] ?? `\\${c}`);

/** Outside text as an inline code span; the fence is longer than any backtick run inside. */
export const codeSpan = (text) => {
  const body = flat(text);
  const fence = "`".repeat(Math.max(0, ...(body.match(/`+/g) ?? []).map((r) => r.length)) + 1);
  return `${fence} ${body} ${fence}`;
};

/** Added line ranges per file from `git diff -U0` text: { path: [[first, last], ...] }. Quoted paths are skipped. */
export function parseDiff(diff) {
  const changed = {};
  let file = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) file = line.startsWith("+++ b/") ? line.slice(6) : null;
    const hunk = file && /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const [first, count] = [Number(hunk[1]), hunk[2] === undefined ? 1 : Number(hunk[2])];
    if (count > 0) (changed[file] ??= []).push([first, first + count - 1]);
  }
  return changed;
}

/** The unused symbols that belong to the PR: they overlap an added line, or they were in use on the base branch. */
export function pick(headUnused, baseUnused, changed) {
  const wasUnused = baseUnused && new Set(baseUnused.map((u) => u.symbol));
  const found = [];
  for (const u of headUnused) {
    const touched = (changed[u.file] ?? []).some(([a, b]) => a <= u.span[1] && b >= u.span[0]);
    if (touched) found.push({ ...u, why: "added" });
    else if (wasUnused && !wasUnused.has(u.symbol)) found.push({ ...u, why: "orphaned" });
  }
  return found;
}

const item = (f) => `- ${codeSpan(`${f.file}:${f.span[0]}`)} ${codeSpan(f.symbol.slice(f.symbol.indexOf("#") + 1))}: ${escapeText(f.reasons.join("; "))} (${WHY[f.why]})`;

/** The markdown: one marker line, the findings capped per level, a note if any, and the credit line. `cap` is per level. */
export function formatReport(found, { cap = 10, note = "", failed = false } = {}) {
  const credit = `_Found by [Stalecut](${HOME})_`;
  const extra = note ? `\n${escapeText(note)}\n` : "";
  if (!found.length) return `${MARKER}\n${failed ? "Stalecut could not check this PR." : "Stalecut found no new unused code in this PR."}\n${extra}\n${credit}\n`;
  const groups = LEVELS.map((level) => [level, found.filter((f) => f.level === level)]).filter(([, list]) => list.length);
  const counts = groups.map(([level, list]) => `${list.length} ${level}`).join(", ");
  const body = groups.map(([level, list]) => {
    const lines = list.slice(0, cap).map(item);
    if (list.length > cap) lines.push(`- and ${list.length - cap} more (full list in the job summary)`);
    const all = lines.join("\n");
    return level === "ask" ? `<details><summary>${HEAD.ask} (${list.length})</summary>\n\n${all}\n\n</details>` : `**${HEAD[level]}** (${list.length})\n\n${all}`;
  });
  return `${MARKER}\n### Stalecut: ${counts}\n\n${body.join("\n\n")}\n${extra}\n${credit}\n`;
}

const git = (root, args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
const unusedOf = (root) => {
  const map = (args) => execFileSync(process.execPath, [launcher, ...args, "--root", root], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  map(["build", "--fresh"]);
  return JSON.parse(map(["unused"]));
};

/** Builds the map for the PR checkout, and for the base commit when it can be had; returns { found, note }. */
export function analyse(root, base) {
  const head = unusedOf(root);
  const changed = parseDiff(git(root, ["-c", "core.quotepath=false", "diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "-U0", base, "HEAD"]));
  let baseUnused = null;
  let note = "";
  const tree = mkdtempSync(join(tmpdir(), "stalecut-base-"));
  try {
    try { git(root, ["cat-file", "-e", `${base}^{commit}`]); } catch { git(root, ["fetch", "--no-tags", "--depth=1", "origin", base]); }
    git(root, ["worktree", "add", "--detach", "--force", tree, base]);
    baseUnused = unusedOf(tree);
  } catch {
    note = "The base commit was not available (use fetch-depth: 0 in checkout), so code that lost its last caller was not checked.";
  } finally {
    try { git(root, ["worktree", "remove", "--force", tree]); } catch { rmSync(tree, { recursive: true, force: true }); }
  }
  const order = (f) => LEVELS.indexOf(f.level);
  return { found: pick(head, baseUnused, changed).sort((a, b) => order(a) - order(b) || a.file.localeCompare(b.file) || a.span[0] - b.span[0]), note };
}

function main() {
  const { values } = parseArgs({ options: { root: { type: "string" }, base: { type: "string" }, "comment-out": { type: "string" }, "summary-out": { type: "string" }, max: { type: "string", default: "10" } } });
  if (!/^[0-9a-f]{40,64}$/.test(values.base ?? "")) throw new Error("--base must be a full commit SHA");
  let result;
  try {
    result = analyse(values.root, values.base);
  } catch (error) {
    result = { found: [], failed: true, note: flat(error.stderr || error.message, 300) };
  }
  const max = Math.min(Math.max(Number.parseInt(values.max, 10) || 10, 1), 100);
  writeFileSync(values["comment-out"], formatReport(result.found, { cap: max, note: result.note, failed: result.failed }));
  writeFileSync(values["summary-out"], formatReport(result.found, { cap: 100, note: result.note, failed: result.failed }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

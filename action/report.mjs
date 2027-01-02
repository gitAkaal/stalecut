// Stalecut GitHub Action: the diff-aware report. It reuses the reference map (skills/stalecut/map) for every
// verdict and only decides which findings belong to this pull request and how to print them safely.
// Usage: node report.mjs --root DIR --base SHA --comment-out FILE --summary-out FILE [--json-out FILE --outputs-out FILE] [--max N]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { detectLicenses } from "./license.mjs";

export const MARKER = "<!-- stalecut-report -->";
const HOME = "https://github.com/gitAkaal/stalecut";
const LEVELS = ["certain", "likely", "ask"];
const HEAD = { certain: "Certain: nothing refers to these", likely: "Likely: public code nothing in the project uses", ask: "Ask: check by hand before changing" };
const WHY = { added: "added or changed in this PR", orphaned: "no longer used after this PR" };
const NEXT_STEP = {
  certain: "Review the removal and run the project's tests before accepting it.",
  likely: "Check for consumers outside this repository before removing or changing this public symbol.",
  ask: "Check framework entry points, reflection, configuration and other indirect references before changing this symbol.",
};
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

/** A path from a `+++` line: git quotes odd paths in C style (octal escapes are UTF-8 bytes) and ends a path with a space in it with a TAB. */
function unquote(path) {
  if (!path.startsWith('"')) return path.replace(/\t$/, "");
  const bytes = [];
  const named = { t: 9, n: 10, r: 13, a: 7, b: 8, f: 12, v: 11 };
  const body = path.slice(1, path.lastIndexOf('"'));
  for (let i = 0; i < body.length; i++) {
    const octal = body[i] === "\\" && /^[0-3][0-7]{2}/.exec(body.slice(i + 1));
    if (octal) { bytes.push(Number.parseInt(octal[0], 8)); i += 3; }
    else if (body[i] === "\\") bytes.push(named[body[++i]] ?? body.charCodeAt(i));
    else bytes.push(...Buffer.from(body[i]));
  }
  return Buffer.from(bytes).toString("utf8");
}

/** Added line ranges per file from `git diff -U0` text: { path: [[first, last], ...] }. */
export function parseDiff(diff) {
  const changed = {};
  let file = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) file = /^\+\+\+ "?b\//.test(line) ? unquote(line.slice(4)).slice(2) : null;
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
export function formatLicenseContext(licenses) {
  const lines = ["### License context", ""];
  if (!licenses.declarations.length) {
    lines.push("No supported license declaration was detected.");
  } else {
    for (const declaration of licenses.declarations) {
      lines.push(`- ${codeSpan(declaration.expression)} — ${declaration.sources.map(codeSpan).join(", ")}`);
    }
    for (const license of licenses.licenses) {
      lines.push(`  - ${codeSpan(license.id)} (${escapeText(license.category)}): ${escapeText(license.summary)}`);
    }
  }
  if (licenses.review_required) {
    lines.push("", `**Manual review recommended:** ${licenses.review_reasons.map(escapeText).join(" ")}`);
  } else {
    lines.push("", "No human-review flag was raised by this scan. Confirm notices and obligations for your use.");
  }
  if (licenses.warnings.length) lines.push("", `**Scan notes:** ${licenses.warnings.map(escapeText).join(" ")}`);
  lines.push("", "_High-level information only; not legal advice. Check the complete license text and how the software is used._");
  return lines.join("\n");
}

export function formatReport(found, { cap = 10, note = "", failed = false, licenses = null } = {}) {
  const credit = `_Found by [Stalecut](${HOME})_`;
  const extra = note ? `\n${escapeText(note)}\n` : "";
  const licenseContext = licenses ? `\n${formatLicenseContext(licenses)}\n` : "";
  if (!found.length) return `${MARKER}\n${failed ? "Stalecut could not check this PR." : "Stalecut found no new unused code in this PR."}\n${extra}${licenseContext}\n${credit}\n`;
  const groups = LEVELS.map((level) => [level, found.filter((f) => f.level === level)]).filter(([, list]) => list.length);
  const counts = groups.map(([level, list]) => `${list.length} ${level}`).join(", ");
  const body = groups.map(([level, list]) => {
    const lines = list.slice(0, cap).map(item);
    if (list.length > cap) lines.push(`- and ${list.length - cap} more (full list in the job summary)`);
    const all = lines.join("\n");
    return level === "ask" ? `<details><summary>${HEAD.ask} (${list.length})</summary>\n\n${all}\n\n</details>` : `**${HEAD[level]}** (${list.length})\n\n${all}`;
  });
  return `${MARKER}\n### Stalecut: ${counts}\n\n${body.join("\n\n")}\n${extra}${licenseContext}\n${credit}\n`;
}

/** A versioned machine-readable report for workflow and agent consumers. */
export function toJsonReport({ found, note = "", failed = false, licenses = null }) {
  const counts = Object.fromEntries(LEVELS.map((level) => [level, found.filter((f) => f.level === level).length]));
  return {
    schema_version: 1,
    tool: "stalecut",
    status: failed ? "failed" : "complete",
    summary: { total: found.length, ...counts },
    note: note || null,
    license_context: licenses,
    findings: found.map((f) => ({
      id: createHash("sha256").update(JSON.stringify([f.level, f.file, f.span[0], f.span[1], f.symbol])).digest("hex"),
      category: "unused_code",
      confidence: f.level,
      file: f.file,
      line: f.span[0],
      end_line: f.span[1],
      symbol: f.symbol,
      change: f.why,
      evidence: f.reasons,
      suggested_next_step: NEXT_STEP[f.level],
    })),
  };
}

/** GitHub Action outputs stay small; the full report is available at `report_path` and as an artifact. */
export function formatOutputs(report, reportPath) {
  if (/[\r\n]/.test(reportPath)) throw new Error("report path cannot contain a newline");
  const license = report.license_context ?? { status: "not_detected", review_required: true, licenses: [] };
  const summary = JSON.stringify({
    schema_version: report.schema_version,
    status: report.status,
    summary: report.summary,
    license_context: { status: license.status, review_required: license.review_required, identifiers: license.licenses.map((item) => item.id) },
  });
  return [
    `report_path=${reportPath}`,
    `report_status=${report.status}`,
    `finding_count=${report.summary.total}`,
    `certain_count=${report.summary.certain}`,
    `likely_count=${report.summary.likely}`,
    `ask_count=${report.summary.ask}`,
    `license_status=${license.status}`,
    `license_review_required=${license.review_required}`,
    `license_ids_json=${JSON.stringify(license.licenses.map((item) => item.id))}`,
    `summary_json=${summary}`,
    "",
  ].join("\n");
}

const LIMIT = 60000;

/** The comment cut to fit GitHub's 65,536-character limit, at a line boundary, with the credit kept. */
export function fit(text, max = LIMIT) {
  if (text.length <= max) return text;
  const credit = `_Found by [Stalecut](${HOME})_\n`;
  const kept = text.slice(0, max - 400);
  let head = kept.slice(0, kept.lastIndexOf("\n- ") + 1);
  if (head.lastIndexOf("<details>") > head.lastIndexOf("</details>")) head += "\n</details>\n";
  return `${head}\n_Cut to fit GitHub's comment size limit. The full list is in the job summary._\n\n${credit}`;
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
  const { values } = parseArgs({ options: { root: { type: "string" }, base: { type: "string" }, "comment-out": { type: "string" }, "summary-out": { type: "string" }, "json-out": { type: "string" }, "outputs-out": { type: "string" }, max: { type: "string", default: "10" } } });
  if (!/^[0-9a-f]{40,64}$/.test(values.base ?? "")) throw new Error("--base must be a full commit SHA");
  let result;
  try {
    result = analyse(values.root, values.base);
  } catch (error) {
    console.error(String(error.stderr || error.message));
    result = { found: [], failed: true, note: "The map could not be built; the job log has the details." };
  }
  const max = Math.min(Math.max(Number.parseInt(values.max, 10) || 10, 1), 100);
  const licenses = detectLicenses(values.root);
  const reportResult = { ...result, licenses };
  writeFileSync(values["comment-out"], fit(formatReport(result.found, { cap: max, note: result.note, failed: result.failed, licenses })));
  writeFileSync(values["summary-out"], formatReport(result.found, { cap: 100, note: result.note, failed: result.failed, licenses }));
  if (values["json-out"]) {
    const report = toJsonReport(reportResult);
    writeFileSync(values["json-out"], `${JSON.stringify(report, null, 2)}\n`);
    if (values["outputs-out"]) appendFileSync(values["outputs-out"], formatOutputs(report, values["json-out"]));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

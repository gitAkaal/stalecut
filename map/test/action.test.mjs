import { execFileSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { MARKER, codeSpan, escapeText, fit, formatOutputs, formatReport, parseDiff, pick, toJsonReport } from "../../action/report.mjs";
import { findOwn } from "../../action/post.mjs";
import { fixture, project, tempDir } from "./helpers.mjs";

const report = fileURLToPath(new URL("../../action/report.mjs", import.meta.url));
const unused = (symbol, level, file, span, reasons = ["no references"]) => ({ symbol, level, file, span, reasons, tools: [], covered: null });

test("the diff gives added line ranges, and a pure deletion gives none", () => {
  const diff = ["+++ b/src/a.ts", "@@ -1,2 +1,3 @@", "@@ -9 +10 @@", "@@ -20,2 +22,0 @@", "+++ /dev/null", "@@ -1 +1 @@", '+++ "b/odd\\tname\\303\\251.ts"', "@@ -1 +5 @@", "+++ b/with space.ts\t", "@@ -2 +2 @@"].join("\n");
  assert.deepEqual(parseDiff(diff), { "src/a.ts": [[1, 3], [10, 10]], "odd\tname\u00e9.ts": [[5, 5]], "with space.ts": [[2, 2]] });
});

test("a symbol belongs to the PR when it overlaps an added line or was in use on the base", () => {
  const touched = unused("ts:a.ts#new", "certain", "a.ts", [3, 5]);
  const orphan = unused("ts:b.ts#lost", "likely", "b.ts", [1, 2]);
  const old = unused("ts:c.ts#old", "certain", "c.ts", [1, 2]);
  const head = [touched, orphan, old];
  assert.deepEqual(pick(head, [old], { "a.ts": [[5, 6]] }).map((f) => [f.symbol, f.why]), [["ts:a.ts#new", "added"], ["ts:b.ts#lost", "orphaned"]]);
  assert.deepEqual(pick(head, null, { "a.ts": [[1, 2]] }), [], "without a base only the changed lines count");
});

test("outside text cannot make a link, a mention, a tag or a second line", () => {
  const evil = "x](http://evil.test) @octocat <img src=x onerror=1> www.evil.test a@b.test\n## heading ![i](u) | cell";
  const out = escapeText(evil);
  assert.doesNotMatch(out, /[^\\]\[|[^\\]<|[^\\]!|[^\\]\||[^\\]@|\n/);
  assert.ok(out.includes("&lt;img") && out.includes("&#64;octocat"));
  assert.equal(escapeText("a‮\u0000b\r\nc"), "a b c");
  assert.ok(escapeText("a".repeat(500)).length < 200);
});

test("a code span survives backticks in a file name", () => {
  assert.equal(codeSpan("a`b"), "`` a`b ``");
  assert.equal(codeSpan("a``b`\n"), "``` a``b` ```");
});

test("the comment: one marker, grouped by level, capped, escaped, credited", () => {
  const evil = unused("ts:src/`x`@o.ts#f", "certain", "src/`x`@o.ts", [1, 2], ["named in <b>x</b> [a](http://e.test)"]);
  const many = Array.from({ length: 12 }, (_, i) => ({ ...unused(`ts:m.ts#f${i}`, "likely", "m.ts", [i + 1, i + 1]), why: "added" }));
  const ask = { ...unused("ts:n.ts#g", "ask", "n.ts", [1, 1], ["named by reflection"]), why: "orphaned" };
  const text = formatReport([{ ...evil, why: "added" }, ...many, ask], { cap: 10 });
  assert.equal(text.split(MARKER).length, 2);
  assert.ok(text.startsWith(`${MARKER}\n### Stalecut: 1 certain, 12 likely, 1 ask`));
  assert.ok(text.includes("`` src/`x`@o.ts:1 ``") && text.includes("&lt;b&gt;x&lt;\\/b&gt;") && !text.includes("<b>"));
  assert.ok(text.includes("- and 2 more (full list in the job summary)"));
  assert.equal(text.match(/^- /gm).length, 1 + 10 + 1 + 1);
  assert.ok(text.includes("<details><summary>Ask") && text.includes("no longer used after this PR"));
  assert.ok(text.trimEnd().endsWith("_Found by [Stalecut](https://github.com/gitAkaal/stalecut)_"));
});

test("a clean PR gets one quiet line, and a failure says so", () => {
  const clean = formatReport([]);
  assert.match(clean, /^<!-- stalecut-report -->\nStalecut found no new unused code in this PR\.\n\n_Found by/);
  const failed = formatReport([], { failed: true, note: "boom <script>" });
  assert.match(failed, /could not check this PR/);
  assert.ok(failed.includes("boom &lt;script&gt;"));
});

test("the machine report has a stable versioned schema and safe action outputs", () => {
  const found = [
    { ...unused("ts:src/a.ts#old", "certain", "src/a.ts", [3, 4], ["no references"]), why: "orphaned" },
    { ...unused("py:src/b.py#public", "likely", "src/b.py", [8, 8], ["public API"]), why: "added" },
    { ...unused("go:src/c.go#reflected", "ask", "src/c.go", [11, 12], ["may be reached by reflection"]), why: "orphaned" },
  ];
  const report = toJsonReport({ found });
  assert.deepEqual(report.summary, { total: 3, certain: 1, likely: 1, ask: 1 });
  assert.equal(report.schema_version, 1);
  assert.equal(report.status, "complete");
  assert.equal(report.findings[0].category, "unused_code");
  assert.equal(report.findings[0].confidence, "certain");
  assert.equal(report.findings[0].line, 3);
  assert.deepEqual(report.findings[0].evidence, ["no references"]);
  assert.match(report.findings[0].suggested_next_step, /run the project's tests/);
  assert.equal(report.findings[0].id, toJsonReport({ found }).findings[0].id);
  assert.notEqual(report.findings[0].id, toJsonReport({ found: [{ ...found[0], span: [4, 5] }] }).findings[0].id);
  const outputs = formatOutputs(report, "/tmp/stalecut-report.json");
  assert.match(outputs, /^report_path=\/tmp\/stalecut-report\.json$/m);
  assert.match(outputs, /^finding_count=3$/m);
  const summary = JSON.parse(outputs.match(/^summary_json=(.*)$/m)[1]);
  assert.deepEqual(summary, {
    schema_version: 1,
    status: "complete",
    summary: report.summary,
    license_context: { status: "not_detected", review_required: true, identifiers: [] },
  });
  assert.throws(() => formatOutputs(report, "/tmp/report\ninjected=value"), /cannot contain a newline/);
  assert.equal(toJsonReport({ found: [], failed: true }).status, "failed");
});

test("only the token's own account's comment that starts with the marker is updated", () => {
  const body = `${MARKER}\nx`;
  const bot = "github-actions[bot]";
  const comments = [{ id: 1, user: { login: "someone" }, body }, { id: 2, user: { login: "other[bot]", type: "Bot" }, body }, { id: 3, user: { login: bot }, body: `hi ${body}` }, { id: 4, user: { login: bot }, body }];
  assert.equal(findOwn(comments, bot), 4);
  assert.equal(findOwn([], bot), undefined);
});

test("a long comment is cut under GitHub's limit at a line, keeps the credit, and closes the fold", () => {
  const lines = Array.from({ length: 2000 }, (_, i) => `- ${"x".repeat(60)} ${i}`).join("\n");
  const text = `${MARKER}\n<details><summary>Ask</summary>\n\n${lines}\n\n</details>\n\n_Found by [Stalecut](https://github.com/gitAkaal/stalecut)_\n`;
  const cut = fit(text);
  assert.ok(cut.length < 65000 && cut.length < text.length);
  assert.ok(cut.includes("</details>") && cut.includes("job summary") && cut.trimEnd().endsWith("stalecut)_"));
  assert.equal(fit("short"), "short");
});

test("end to end on a real checkout: the PR's new function is found, an old one is not, nothing is left behind", () => {
  const root = tempDir();
  cpSync(fixture("ts"), root, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t.test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  execFileSync(process.execPath, ["-e", `require("fs").appendFileSync(${JSON.stringify(join(root, "src", "greet.ts"))}, "\\nfunction addedByPr() {\\n  return 1;\\n}\\n")`]);
  git("commit", "-qam", "pr");
  const [comment, summary, json, outputs] = ["comment.md", "summary.md", "report.json", "outputs.txt"].map((f) => join(tempDir(), f));
  execFileSync(process.execPath, [report, "--root", root, "--base", base, "--comment-out", comment, "--summary-out", summary, "--json-out", json, "--outputs-out", outputs], { stdio: "ignore" });
  const text = readFileSync(comment, "utf8");
  assert.match(text, /addedByPr/);
  assert.doesNotMatch(text, /unusedHelper|legacyFormat/);
  assert.equal(text, readFileSync(summary, "utf8"));
  const machine = JSON.parse(readFileSync(json, "utf8"));
  assert.equal(machine.schema_version, 1);
  assert.equal(machine.status, "complete");
  assert.equal(machine.summary.total, 1);
  assert.equal(machine.license_context.status, "not_detected");
  assert.match(machine.findings[0].symbol, /addedByPr/);
  assert.match(text, /No supported license declaration was detected/);
  assert.match(readFileSync(outputs, "utf8"), new RegExp(`^report_path=${json.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
  assert.equal(git("worktree", "list").split("\n").length, 1);
  assert.equal(git("status", "--porcelain", "--untracked-files=no"), "");
});

test("the action keeps its safety rules", () => {
  const yml = readFileSync(new URL("../../action.yml", import.meta.url), "utf8");
  const dogfood = readFileSync(new URL("../../.github/workflows/stalecut.yml", import.meta.url), "utf8");
  for (const text of [yml, dogfood]) {
    assert.doesNotMatch(text, /^\s*pull_request_target:/m);
    for (const [, ref] of text.matchAll(/^\s*- uses: (?!\.\/)\S+@(\S+)/gm)) assert.match(ref, /^[0-9a-f]{40}$/, "third-party actions are pinned by full SHA");
  }
  for (const line of yml.split("\n").filter((l) => l.includes("${{"))) assert.match(line, /^\s+[\w-]+: /, `an expression only as a value, never in a script: ${line}`);
  assert.match(yml, /report_path:\s*\n\s+description:/);
  assert.match(yml, /actions\/upload-artifact@[0-9a-f]{40}/);
  assert.match(yml, /retention-days: 7/);
  assert.doesNotMatch(dogfood, /pull-requests: write/, "PR code never gets a write token");
});

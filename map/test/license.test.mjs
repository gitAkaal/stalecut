import assert from "node:assert/strict";
import test from "node:test";
import { formatOutputs, formatReport, toJsonReport } from "../../action/report.mjs";
import { detectLicenses } from "../../action/license.mjs";
import { project } from "./helpers.mjs";

const mitText = `MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files, to deal in the Software
without restriction, including without limitation the rights to use, copy,
modify, merge, publish, distribute, sublicense, and/or sell copies.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
`;

test("recognizes an MIT license file and matching package declaration", () => {
  const root = project({ LICENSE: mitText, "package.json": JSON.stringify({ name: "example", license: "MIT" }) });
  const result = detectLicenses(root);
  assert.equal(result.status, "recognized");
  assert.equal(result.review_required, false);
  assert.deepEqual(result.licenses.map((license) => license.id), ["MIT"]);
  assert.deepEqual(result.declarations[0].sources.sort(), ["LICENSE", "package.json"]);
  assert.match(result.licenses[0].summary, /copyright and license notices/);
});

test("reads SPDX declarations in REUSE-style LICENSES files", () => {
  const root = project({
    "LICENSES/AGPL-3.0-only.txt": "SPDX-License-Identifier: AGPL-3.0-only\n",
  });
  const result = detectLicenses(root);
  assert.equal(result.licenses[0].id, "AGPL-3.0-only");
  assert.deepEqual(result.declarations[0].sources, ["LICENSES/AGPL-3.0-only.txt"]);
  assert.equal(result.review_required, true);
});

test("flags GPL and AGPL declarations for human review with distinct context", () => {
  const gpl = detectLicenses(project({ LICENSE: "GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991\n" }));
  const agpl = detectLicenses(project({ LICENSE: "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007\n" }));
  assert.equal(gpl.licenses[0].id, "GPL-2.0");
  assert.equal(gpl.review_required, true);
  assert.equal(agpl.licenses[0].id, "AGPL-3.0");
  assert.equal(agpl.licenses[0].category, "network-copyleft");
  assert.equal(agpl.review_required, true);
  assert.match(agpl.licenses[0].summary, /network/i);
});

test("flags compound and unknown SPDX expressions without declaring them conflicting", () => {
  const root = project({
    "package.json": JSON.stringify({ name: "example", license: "MIT OR GPL-3.0-only" }),
    "pyproject.toml": '[project]\nname = "example"\nlicense = "LicenseRef-Custom"\n',
    "composer.json": JSON.stringify({ name: "example/invalid", license: "MIT OR" }),
  });
  const result = detectLicenses(root);
  assert.equal(result.review_required, true);
  assert.equal(result.licenses.find((license) => license.id === "MIT").category, "permissive");
  assert.equal(result.licenses.find((license) => license.id === "GPL-3.0-only").category, "copyleft");
  assert.equal(result.licenses.find((license) => license.id === "LicenseRef-Custom").category, "unknown");
  assert.equal(result.licenses.find((license) => license.id === "UNKNOWN").category, "unknown");
  assert.ok(result.review_reasons.some((reason) => reason.includes("may be dual licensing or inconsistent")));
  assert.ok(result.review_reasons.some((reason) => reason.toLowerCase().includes("compound")));
});

test("parses parenthesized SPDX expressions and keeps exceptions separate from license IDs", () => {
  const root = project({
    "package.json": JSON.stringify({ name: "example", license: "(MIT OR Apache-2.0) AND GPL-3.0-only WITH Classpath-exception-2.0" }),
  });
  const result = detectLicenses(root);
  assert.deepEqual(result.licenses.map((license) => license.id).sort(), ["Apache-2.0", "GPL-3.0-only", "MIT"]);
  assert.deepEqual(result.declarations[0].exceptions, ["Classpath-exception-2.0"]);
  assert.equal(result.review_required, true);
});

test("flags differing root declarations and recognizes Cargo metadata", () => {
  const root = project({
    LICENSE: mitText,
    "Cargo.toml": '[package]\nname = "example"\nlicense = "Apache-2.0"\n',
  });

  test("keeps SPDX only-or-later variants explicit rather than inferring them from license text", () => {
    const root = project({
      "LICENSE": "GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991\n",
      "package.json": JSON.stringify({ name: "example", license: "GPL-2.0-or-later" }),
    });
    const result = detectLicenses(root);
    assert.ok(result.licenses.some((license) => license.id === "GPL-2.0"));
    assert.ok(result.licenses.some((license) => license.id === "GPL-2.0-or-later"));
    assert.equal(result.review_required, true);
  });
  const result = detectLicenses(root);
  assert.equal(result.review_required, true);
  assert.ok(result.review_reasons.some((reason) => reason.includes("Different declarations")));
  assert.deepEqual(result.licenses.map((license) => license.id).sort(), ["Apache-2.0", "MIT"]);
});

test("reports missing license data as not detected and requiring manual review", () => {
  const result = detectLicenses(project({ "README.md": "No license declared here." }));
  assert.equal(result.status, "not_detected");
  assert.equal(result.review_required, true);
  assert.equal(result.licenses.length, 0);
});

test("PR comments and machine outputs include license context without turning it into a gate", () => {
  const licenses = detectLicenses(project({ "package.json": JSON.stringify({ name: "example", license: "AGPL-3.0-or-later" }) }));
  const markdown = formatReport([], { licenses });
  const report = toJsonReport({ found: [], licenses });
  const outputs = formatOutputs(report, "/tmp/report.json");
  assert.match(markdown, /### License context/);
  assert.match(markdown, /Manual review recommended/);
  assert.match(markdown, /not legal advice/);
  assert.equal(report.license_context.review_required, true);
  assert.equal(report.license_context.licenses[0].category, "network-copyleft");
  assert.match(outputs, /^license_status=review_required$/m);
  assert.match(outputs, /^license_review_required=true$/m);
  assert.deepEqual(JSON.parse(outputs.match(/^license_ids_json=(.*)$/m)[1]), ["AGPL-3.0-or-later"]);
  assert.equal(report.status, "complete", "license guidance is informational and does not fail the analysis");
});

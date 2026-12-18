import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import Ajv from "ajv";

const schema = JSON.parse(readFileSync(new URL("../../docs/reference-map.schema.json", import.meta.url), "utf8"));
const validate = new Ajv({ strict: true }).compile(schema);

const sample = () => ({
  schema: 2,
  tool: "stalecut-map@0.5.0",
  root: ".",
  builtAt: "2026-12-15T00:00:00.000Z",
  sources: { parser: ["typescript@0.23.2"], graphify: null, reports: [] },
  files: [{ id: "a.ts", path: "a.ts", lang: "typescript", sha256: "0".repeat(64), module: null, status: "parsed" }],
  configs: [{ path: "AndroidManifest.xml", sha256: "0".repeat(64) }],
  symbols: [{ id: "ts:a.ts#f", name: "f", kind: "function", file: "a.ts", span: [1, 2], visibility: "public", roots: [], overrides: [], fingerprint: "0".repeat(16) }],
  refs: [{ from: null, to: "ts:a.ts#f", name: "f", kind: "call", file: "b.ts", line: 3, resolution: "resolved", source: "parser" }],
  hidden: [],
  modules: [],
  findings: [],
  verdicts: [],
});

test("a well-formed map passes", () => {
  assert.equal(validate(sample()), true, JSON.stringify(validate.errors));
});

test("bad records are rejected", () => {
  const badKind = sample();
  badKind.refs[0].kind = "guess";
  const extra = sample();
  extra.files[0].extra = 1;
  const noSymbols = sample();
  delete noSymbols.symbols;
  for (const bad of [badKind, extra, noSymbols]) assert.equal(validate(bad), false);
});

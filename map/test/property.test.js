// Property tests: random input instead of examples. The extension is .js because the OpenSSF Scorecard looks for fast-check only in .js and .ts files.
import { resolve } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { cardText } from "../src/card.mjs";
import { columnsBytes, columnsFrom } from "../src/generation.mjs";
import { insideRoot } from "../src/inputs.mjs";
import * as validate from "../src/validate.mjs";

const textOf = (...parts) => fc.array(fc.oneof(fc.constantFrom(...parts), fc.string()), { maxLength: 12 }).map((list) => list.join(""));
// fast-check 5 returns a promise: a test must return it, or a failure is not tied to the test.
const holds = (property) => fc.assert(property, { numRuns: 1000 });

test("insideRoot returns a path inside the root or throws", () => {
  const root = resolve("project");
  return holds(fc.property(textOf("..", ".", "/", "\\", "a", "C:", root), (path) => {
    let rel;
    try {
      rel = insideRoot(root, path);
    } catch (error) {
      assert.match(error.message, /is outside the project root$/);
      return;
    }
    assert.ok(!rel.includes("\\") && !rel.startsWith("/") && !rel.split("/").includes(".."), rel);
    assert.equal(insideRoot(root, rel), rel);
  }));
});

test("ref columns survive a round trip, and any other size is refused", () => {
  const int32 = fc.integer({ min: -(2 ** 31), max: 2 ** 31 - 1 });
  const byte = fc.nat(255);
  const row = fc.record({ from: int32, to: int32, file: int32, name: int32, line: int32, kind: byte, resolution: byte, source: byte });
  return holds(fc.property(fc.array(row), fc.nat(500), (rows, size) => {
    const column = (Type, name) => Type.from(rows, (r) => r[name]);
    const refs = { count: rows.length };
    for (const name of ["from", "to", "file", "name", "line"]) refs[name] = column(Int32Array, name);
    for (const name of ["kind", "resolution", "source"]) refs[name] = column(Uint8Array, name);
    const bytes = columnsBytes(refs);
    assert.deepEqual(columnsFrom(bytes, rows.length), refs);
    if (size !== bytes.length) assert.throws(() => columnsFrom(Buffer.alloc(size), rows.length), /wrong size/);
  }));
});

test("card text has no control or bidi characters, and its fence is longer than any backtick run in the body", () => {
  const unsafe = ["\u0000", "\u001b", "\r", "\u007f", "\u009b", "\u061c", "\u200e", "\u202e", "\u2066"];
  const symbol = { id: "ts:a.ts#f", kind: "function", file: "a.ts", span: [1, 1], visibility: "public", roots: [] };
  return holds(fc.property(textOf("`", "```", "\n", ...unsafe), textOf(...unsafe), (body, text) => {
    const ref = { file: "b.ts", line: 1, kind: "call", resolution: "resolved", text };
    const shown = cardText({ symbol, body, refs: [ref], refsTotal: 1, hidden: [], findings: [], verdict: null });
    assert.ok(!unsafe.some((char) => shown.includes(char)), JSON.stringify(shown));
    const [, fence, ...rest] = shown.split("\n");
    assert.match(fence, /^`{3,}$/);
    const inside = rest.slice(0, rest.lastIndexOf(fence)).join("\n");
    assert.ok(!inside.includes(fence), JSON.stringify(shown));
  }));
});

test("the shape checks answer true or false for any JSON, and never throw", () => {
  // Keys the checks look at, so the random objects get past the first level.
  const key = fc.constantFrom("status", "extracted", "symbols", "refs", "schema", "items", "decisions", "files", "at", "key", "rows", "span");
  const leaf = fc.oneof(fc.jsonValue(), fc.constantFrom(1, "parsed", "skipped:size"));
  const { value } = fc.letrec((tie) => ({
    value: fc.oneof({ maxDepth: 4 }, leaf, fc.array(tie("value"), { maxLength: 4 }), fc.dictionary(key, tie("value"), { maxKeys: 6 })),
  }));
  return holds(fc.property(value, (json) => {
    for (const [name, check] of Object.entries(validate)) assert.equal(typeof check(json, "a.ts"), "boolean", name);
  }));
});

import { MAX_LINE } from "../inputs.mjs";

/**
 * Parsers for text reports: vulture, Error Prone (from the compiler log) and jdeps `.dot`. Items as in json-tools.mjs,
 * plus `{ type: "edge", from, to }` for jdeps. Lines are length-capped; patterns have no nested quantifiers.
 */
const VULTURE = /^(.+?):(\d+): unused (function|method|class|variable|attribute|property|import) '([^']+)' \((\d+)% confidence\)/;
const ERROR_PRONE = /^(.+?\.(?:java|kt)):(\d+)(?::\d+)?: (?:warning|error): \[(UnusedMethod|UnusedVariable|UnusedClass)\] (.*)/;
const DOT_EDGE = /"([^"]{1,300})"\s*->\s*"([^"]{1,300})"/;

const lines = (text) => text.split(/\r?\n/).map((l) => l.slice(0, MAX_LINE));

/** Unused imports are not symbols, so they are left out. */
export function vulture(text) {
  return lines(text).map((l) => VULTURE.exec(l)).filter((m) => m && m[3] !== "import").map(([, file, line, kind, name, confidence]) => (
    { type: "finding", tool: "vulture", rule: `unused ${kind}`, kind: "unused", file, line: Number(line), name, detail: `unused ${kind} ${name} (${confidence}% confidence)` }));
}

export function errorProne(text) {
  return lines(text).map((l) => ERROR_PRONE.exec(l)).filter(Boolean).map(([, file, line, rule, message]) => (
    { type: "finding", tool: "errorprone", rule, kind: "unused", file, line: Number(line), name: /'([^']+)'/.exec(message)?.[1], detail: message }));
}

const archive = (node) => node.replace(/ \(.*\)$/, "");

/** jdeps `-dotoutput`: one `"a" -> "b"` edge per line; names are jars, packages or JDK modules. */
export function jdeps(text) {
  return lines(text).map((l) => DOT_EDGE.exec(l)).filter(Boolean).map((m) => ({ type: "edge", tool: "jdeps", from: archive(m[1]), to: archive(m[2]) }));
}

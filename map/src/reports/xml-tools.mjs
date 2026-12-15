import { XMLParser } from "fast-xml-parser";
import { XML_OPTIONS } from "../hidden/config.mjs";
import { pmdFinding } from "./json-tools.mjs";

/**
 * Parsers for XML reports: PMD, CPD, SpotBugs and JaCoCo. Items as in json-tools.mjs, plus
 *  { type: "duplicate", file, line, other: "file:line", detail }   (CPD)
 *  { type: "coverage", file, line, covered }                        (JaCoCo; `file` is package path + source file name)
 * XML has entities off (see XML_OPTIONS); the text is only parsed.
 */
const REPEATED = new Set(["file", "violation", "duplication", "BugInstance", "SourceLine", "package", "sourcefile", "line", "Method", "Field"]);
const xml = new XMLParser({ ...XML_OPTIONS, preserveOrder: false, isArray: (tag) => REPEATED.has(tag) });
const plain = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const all = (value) => (Array.isArray(value) ? value.map(plain) : []);

export function pmd(root) {
  return all(plain(root.pmd).file).flatMap((file) => all(file.violation).map((v) => (
    pmdFinding(String(v.rule), file.name, v.beginline, v.variable ?? v.method, String(v["#text"] ?? v.rule)))).filter(Boolean));
}

export function cpd(root) {
  return all(plain(root["pmd-cpd"]).duplication).flatMap((dup) => {
    const places = all(dup.file).map((f) => `${f.path}:${f.line}`);
    return all(dup.file).map((f, i) => ({ type: "duplicate", tool: "cpd", rule: "duplicate", kind: "duplicate", file: String(f.path), line: Number(f.line) || 1, other: places[(i + 1) % places.length], detail: `${dup.lines} duplicated lines also at ${places[(i + 1) % places.length]}` }));
  });
}

const SPOTBUGS_UNUSED = new Set(["UPM_UNCALLED_PRIVATE_METHOD", "URF_UNREAD_FIELD", "UUF_UNUSED_FIELD"]);

// SpotBugs names the place with SourceLine children of the bug, its Method or its Field.
function bugPlace(bug) {
  const named = [...all(bug.Method), ...all(bug.Field)].find((m) => all(m.SourceLine).length);
  const source = all((named ?? bug).SourceLine)[0] ?? all(bug.SourceLine)[0];
  return source ? { file: String(source.sourcepath), line: Number(source.start) || 1, name: named?.name } : null;
}

export function spotbugs(root) {
  return all(plain(root.BugCollection).BugInstance).map((bug) => {
    const place = bugPlace(bug);
    if (!place) return null;
    const base = { type: "finding", tool: "spotbugs", rule: String(bug.type), ...place, detail: String(bug.type) };
    if (SPOTBUGS_UNUSED.has(bug.type)) return { ...base, kind: "unused" };
    return bug.category === "SECURITY" ? { ...base, kind: "security", name: undefined } : null;
  }).filter(Boolean);
}

export function jacoco(root) {
  return all(plain(root.report).package).flatMap((pkg) => all(pkg.sourcefile).flatMap((src) => all(src.line).map((l) => (
    { type: "coverage", tool: "jacoco", file: `${pkg.name}/${src.name}`, line: Number(l.nr), covered: Number(l.ci) > 0 }))));
}

const ROOTS = [["pmd-cpd", "cpd", cpd], ["pmd", "pmd", pmd], ["BugCollection", "spotbugs", spotbugs], ["report", "jacoco", jacoco]];

/** @returns {{tool: string, items: object[]} | null} the tool and its items, by the document's root element */
export function readXml(text) {
  const head = /<([A-Za-z][\w-]*)[\s>]/.exec(text.slice(0, 4096).replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, ""))?.[1];
  const found = ROOTS.find(([tag]) => tag === head);
  return found ? { tool: found[1], items: found[2](xml.parse(text)) } : null;
}

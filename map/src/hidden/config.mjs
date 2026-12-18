import { XMLParser } from "fast-xml-parser";
import { parse as parseToml } from "smol-toml";
import { parseAllDocuments } from "yaml";
import { MAX_LINE } from "../inputs.mjs";

/**
 * Extractors that read the text of a file for a rule and return mentions:
 * { value, kind, line, members?, accessors? } where `kind` says how to bind the value (fqn, name, path, property, bean).
 * Every input is untrusted: XML has entities off, YAML has no custom tags and a small alias cap,
 * lines are length-capped, and every walk is iterative with a node cap.
 */
const MAX_NODES = 100_000;
const MAX_STRINGS = 10_000;

/** Options for every XML parse in the program: entities and DTD processing off. */
export const XML_OPTIONS = {
  preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", processEntities: false, htmlEntities: false,
  parseTagValue: false, parseAttributeValue: false, allowBooleanAttributes: true, ignoreDeclaration: true, ignorePiTags: true,
};
const xml = new XMLParser(XML_OPTIONS);

/** Returns `line(value)`: the line of the next occurrence of `value`, searching forward from the last hit. */
function locator(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  let cursor = 0;
  return (value) => {
    let at = text.indexOf(value, cursor);
    if (at === -1) at = text.indexOf(value);
    if (at === -1) return 1;
    cursor = at;
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= at) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}

const split = (value, rule) => (rule.split ? value.split(rule.split === "space" ? /\s+/ : rule.split) : [value]).map((v) => v.trim()).filter(Boolean);
const mentionsOf = (values, rule, line) => values.flatMap((v) => split(v, rule)).map((value) => ({ value, kind: rule.target, line: line(value), accessors: rule.accessors }));

// Document order: every element as { tag, attrs }, and its text as { text, parent }.
function* xmlNodes(text) {
  const stack = xml.parse(text).reverse().map((item) => ({ item, parent: null }));
  for (let seen = 0; stack.length && seen < MAX_NODES; seen++) {
    const { item, parent } = stack.pop();
    for (const [key, value] of Object.entries(item)) {
      if (key === ":@") continue;
      if (key === "#text") {
        yield { text: value, parent };
        continue;
      }
      yield { tag: key, attrs: item[":@"] ?? {} };
      for (let i = value.length - 1; i >= 0; i--) stack.push({ item: value[i], parent: key });
    }
  }
}

function xmlAttr(rule, text) {
  const line = locator(text);
  const found = [];
  for (const { tag, attrs } of xmlNodes(text)) {
    if (!tag || (rule.elements && !rule.elements.includes(tag))) continue;
    found.push(...(rule.attrs ?? []).flatMap((name) => (attrs[name] ? [attrs[name]] : [])));
  }
  return mentionsOf(found, rule, line);
}

function xmlElement(rule, text) {
  const line = locator(text);
  const tags = [];
  for (const { tag } of xmlNodes(text)) if (tag?.includes(".")) tags.push(tag);
  return mentionsOf(tags, rule, line);
}

function xmlText(rule, text) {
  const line = locator(text);
  const values = [];
  for (const { text: content, parent } of xmlNodes(text)) if (content && rule.elements.includes(parent)) values.push(content);
  return mentionsOf(values, rule, line);
}

function parseTree(text, path) {
  if (path.endsWith(".json")) return [JSON.parse(text)];
  if (path.endsWith(".toml")) return [parseToml(text)];
  return parseAllDocuments(text, { schema: "core", maxAliasCount: 10 }).filter((d) => d.errors.length === 0).map((d) => d.toJS({ maxAliasCount: 10 }));
}

const pathMatches = (patterns, path) => patterns.some((pattern) => {
  const parts = pattern.split(".");
  return parts.length <= path.length && parts.every((part, i) => part === "*" || part === path[path.length - parts.length + i]);
});

// JSON, YAML and TOML as one tree. A rule names key paths (`scripts`, `project.scripts`, `*.main`; a bare name
// matches at any depth) and takes every string under a matching key, or the key names themselves when `keys` is set.
function tree(rule, text, path) {
  const line = locator(text);
  const values = [];
  const stack = parseTree(text, path).map((value) => ({ value, path: [], take: false }));
  for (let seen = 0; stack.length && seen < MAX_NODES && values.length < MAX_STRINGS; seen++) {
    const { value, path: here, take } = stack.pop();
    if (typeof value === "string") {
      if (take) values.push(value);
    } else if (value && typeof value === "object") {
      const list = Array.isArray(value);
      for (const [key, child] of Object.entries(value)) {
        const next = list ? here : [...here, key];
        const hit = !list && pathMatches(rule.paths, next);
        if (hit && rule.keys) values.push(key);
        stack.push({ value: child, path: next, take: take || (hit && !rule.keys) });
      }
    }
  }
  return mentionsOf(values, rule, line);
}

// `.properties` and `.cfg` style: key=value or key: value, with `\` continuation lines.
function properties(rule, text) {
  const line = locator(text);
  const joined = text.replace(/\\\r?\n\s*/g, "");
  const values = [];
  for (const raw of joined.split(/\r?\n/)) {
    const entry = raw.trim();
    const at = entry.search(/[=:]/);
    if (!entry || at < 1 || /^[#!;[]/.test(entry) || entry.length > MAX_LINE) continue;
    const key = entry.slice(0, at).trim();
    if (rule.only && !rule.only.includes(key)) continue;
    values.push(rule.keys ? key : entry.slice(at + 1));
  }
  return mentionsOf(values, rule, line);
}

function lineList(rule, text) {
  const line = locator(text);
  const values = text.split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim().split(/\s+/)[0]).filter((v) => v && v.length < MAX_LINE);
  return mentionsOf(values, { ...rule, split: null }, line);
}

const KEEP_NOISE = new Set(["class", "interface", "enum", "public", "private", "protected", "static", "final", "abstract", "extends", "implements", "!public", "!final", "!abstract", "!static"]);
const MEMBER_ALL = /(^|[\s;])(\*|<fields>|<methods>|<init>)\s*(;|$)/;

// A statement starts on a line that begins with `-word` and runs to the next such line. Split by line: a regular
// expression with a lookahead at every line start is quadratic on a file of blank lines.
function keepStatements(text) {
  const statements = [];
  for (const content of text.split(/\r?\n/)) {
    if (/^\s*-\w/.test(content) || !statements.length) statements.push(content);
    else statements[statements.length - 1] += `\n${content}`;
  }
  return statements.filter((s) => /^\s*-keep/.test(s));
}

// ProGuard / R8: each `-keep...` statement names classes (`members` is true for `*`, `<methods>` and the like,
// else the member names) and may extend or be annotated by other classes, which stay too.
function keepRules(rule, text) {
  const line = locator(text);
  const found = [];
  const statements = keepStatements(text.replace(/#[^\n]*/g, ""));
  for (const statement of statements.slice(0, MAX_NODES)) {
    const [head, ...rest] = statement.replace(/^\s*-keep\w*(?:,\w+)*/, "").split("{");
    const body = rest.join("{").split("}")[0];
    const members = MEMBER_ALL.test(body) ? true : [...body.matchAll(/([A-Za-z_$][\w$]*)\s*(?:\(|;)/g)].map((m) => m[1]);
    const classes = head.replace(/@/g, " ").split(/[\s,]+/).filter((t) => t && !KEEP_NOISE.has(t) && !/^-/.test(t));
    classes.forEach((value, i) => found.push({ value, kind: "fqn", line: line(value), members: i === 0 ? members : false }));
  }
  return found;
}

// A regular expression with one group over each line, e.g. a directive that names a function.
function linePattern(rule, text) {
  const found = [];
  const lines = text.split("\n");
  lines.forEach((content, i) => {
    if (content.length > MAX_LINE) return;
    for (const match of content.matchAll(rule.regex)) found.push({ value: match[1], kind: rule.target, line: i + 1, accessors: rule.accessors });
  });
  return found;
}

// Template expressions (`${user.name}`, `{{ .Method }}`): the `.name` parts inside each span are properties or members.
function expression(rule, text) {
  const found = [];
  const member = new RegExp(rule.member ?? "\\.\\s*([A-Za-z_]\\w*)", "g");
  text.split("\n").forEach((content, i) => {
    if (content.length > MAX_LINE) return;
    for (const span of content.matchAll(rule.regex)) {
      for (const part of span[1].matchAll(member)) found.push({ value: part[1], kind: rule.target, line: i + 1, accessors: rule.accessors });
    }
  });
  return found;
}

const EXTRACTORS = {
  "xml-attr": xmlAttr, "xml-element": xmlElement, "xml-text": xmlText, tree, properties, "line-list": lineList,
  "keep-rules": keepRules, "line-pattern": linePattern, expression,
};

/** Runs one text rule over one file. A file the parser refuses yields null (not []): its mentions are unknown, not absent. */
export function extractText(rule, text, path) {
  try {
    return EXTRACTORS[rule.extractor](rule, text, path);
  } catch {
    return null;
  }
}

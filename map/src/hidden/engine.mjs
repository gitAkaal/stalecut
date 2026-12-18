import { posix } from "node:path";
import { makeIndex, recordedIndex } from "../resolve.mjs";
import { readSource } from "../scan.mjs";
import { makeBinder, makeBinderWorld } from "./bind.mjs";
import { extractText } from "./config.mjs";

const GENERATED = /(^|\/)(build\/generated|target\/generated-(test-)?sources)\//;
const IDENT = /^[A-Za-z_$][\w$]*$/;
const DOTTED = /^[A-Za-z_$][\w$]*(?:[.:][A-Za-z_$][\w$]*)+$/;
const NAME_GLOB = /^[\w$]*\*[\w$]*$/;
const PATH_LIKE = /^[\w$@.*/-]*\/[\w$@.*/-]*$/;
const MIN_GLOB_TEXT = 2;

const codeOf = (symbol) => symbol.id.slice(0, symbol.id.indexOf(":"));
const addRoot = (symbol, reason) => {
  if (!symbol.roots.includes(reason)) symbol.roots.push(reason);
};

const last = (dotted) => dotted.slice(dotted.lastIndexOf(".") + 1);
const qualifiedOf = (s) => s.id.slice(s.id.indexOf("#") + 1).replace(/~\d+$/, "");
const parentOf = (q) => (q.includes(".") ? q.slice(0, q.lastIndexOf(".")) : "");
const ACCESSOR = /^(?:get|set|is)([A-Z]\w*)$/;
const decap = (word) => word[0].toLowerCase() + word.slice(1);

// A file's symbols by qualified name, and the annotation names of each symbol.
function factsOf({ symbols, annotations, refs }) {
  const byQualified = new Map(symbols.map((s) => [qualifiedOf(s), s]));
  const marks = new Map();
  for (const a of annotations) (marks.get(a.symbol) ?? marks.set(a.symbol, new Set()).get(a.symbol)).add(last(a.name));
  return {
    symbols,
    ownerOf: (s) => byQualified.get(parentOf(qualifiedOf(s))),
    supers: (s) => refs.filter((r) => r.kind === "inherit" && r.from === s.id).map((r) => r.name),
    has: (s, names) => names.some((n) => marks.get(s.id)?.has(n)),
  };
}

// The fields a JPA or JAXB class persists and the accessors that read or write them. Static and transient fields are not persisted.
function properties(owner, facts) {
  const members = facts.symbols.filter((s) => facts.ownerOf(s) === owner);
  const fields = members.filter((s) => s.kind === "field" && !facts.has(s, ["static", "transient", "Transient"]));
  const names = new Set(fields.map((f) => f.name));
  const accessors = members.filter((s) => s.kind === "method" && !facts.has(s, ["static"]) && names.has(decap(ACCESSOR.exec(s.name)?.[1] ?? "-")));
  return [...fields, ...accessors];
}

// Where a framework rule's evidence holds: no excepted annotation, an owner that a framework manages, only supertypes outside the project.
function holds(rule, symbol, facts, { rules, binder }) {
  for (let s = symbol; rule.except && s; s = facts.ownerOf(s)) if (facts.has(s, rule.except)) return false;
  const owner = facts.ownerOf(symbol);
  const managers = rules.filter((r) => rule.in?.includes(r.id)).flatMap((r) => r.names);
  if (rule.in && !(owner && facts.has(owner, managers))) return false;
  return !rule.external || !owner || facts.supers(owner).every((name) => binder.bind({ value: name, kind: "name" }, symbol.file).length === 0);
}

// Annotations either root a symbol (something outside the code calls it) or, for a framework rule where its evidence holds, prove it used:
// a hidden reference to the symbol, to its enclosing types (`up`) or to the properties of the annotated class (`properties`).
function annotationRoots({ path, lang, extracted }, { rules, world, record, emit, binder }) {
  const candidates = rules.filter((r) => r.extractor === "annotation" && r.langs.includes(lang.code));
  if (candidates.some((r) => r.unlessGenerated)) record("GEN");
  const mine = candidates.filter((r) => !(r.unlessGenerated && world.generated) && r.matches(path));
  const byId = new Map(extracted.symbols.map((s) => [s.id, s]));
  const facts = factsOf(extracted);
  for (const note of extracted.annotations) {
    for (const rule of mine.filter((r) => (r.names.includes(note.name) || r.names.includes(last(note.name))) && (!r.argsInclude || note.args.includes(r.argsInclude)))) {
      const target = byId.get(note.symbol);
      const prove = (s) => emit([{ to: s.id, name: s.name, match: "exact", note: `${rule.note} (@${last(note.name)})` }], rule.via, note.line);
      if (rule.properties) properties(target, facts).forEach(prove);
      if (rule.via && !rule.properties && holds(rule, target, facts, { rules, binder })) {
        for (let s = target; s; s = rule.up ? facts.ownerOf(s) : null) prove(s);
      } else if (rule.roots) {
        addRoot(target, rule.roots);
        if (rule.members) extracted.symbols.filter((x) => x.id.startsWith(`${target.id}.`)).forEach((x) => addRoot(x, rule.roots));
      }
    }
  }
}

// Names inside a query annotation (JPQL, SQL) point at entities, fields and tables.
function queryWords({ path, lang, extracted }, rules, binder, emit) {
  for (const rule of rules.filter((r) => r.extractor === "annotation-words" && r.langs.includes(lang.code))) {
    for (const note of extracted.annotations.filter((n) => rule.names.includes(n.name.slice(n.name.lastIndexOf(".") + 1)))) {
      for (const word of new Set(note.args.match(/[A-Za-z_]\w*/g))) emit(binder.bind({ value: word, kind: "name" }, path), rule.via, note.line);
    }
  }
}

function symbolRoots(rules, symbols) {
  for (const rule of rules.filter((r) => r.extractor === "symbol")) {
    for (const s of symbols) {
      const fits = rule.langs.includes(codeOf(s)) && rule.matches(s.file) && (!rule.kinds || rule.kinds.includes(s.kind)) &&
        (!rule.visibility || s.visibility === rule.visibility) && (!rule.nameTest || rule.nameTest.test(s.name));
      if (fits) addRoot(s, rule.roots);
    }
  }
}

/**
 * A method whose name set covers an interface's methods (the interface is declared in the project or listed
 * in the rule) may be called through it: Go types satisfy interfaces without saying so. Looks at every Go file, so it runs
 * on its own after the per-file stages.
 * @returns {Map<string, string[]>} symbol id -> roots to add
 */
export function implicitRoots(rules, parsed) {
  const goFiles = parsed.filter((f) => f.lang.code === "go");
  const methods = new Map();
  for (const s of goFiles.flatMap((f) => f.extracted.symbols).filter((x) => x.kind === "method")) {
    const key = `${posix.dirname(s.file)}|${s.id.split("#")[1].split(".")[0]}`;
    (methods.get(key) ?? methods.set(key, new Map()).get(key)).set(s.name, s);
  }
  const added = new Map();
  const add = (symbol, reason) => added.set(symbol.id, [...(added.get(symbol.id) ?? []), reason]);
  for (const rule of rules.filter((r) => r.extractor === "implicit-interface")) {
    const declared = goFiles.flatMap((f) => f.extracted.contracts.map((c) => [f.extracted.symbols.find((s) => s.id === c.symbol).name, c.methods]));
    for (const [name, wanted] of [...Object.entries(rule.known), ...declared]) {
      for (const set of methods.values()) {
        if (wanted.length && wanted.every((m) => set.has(m))) wanted.forEach((m) => add(set.get(m), `${rule.roots} ${name}`));
      }
    }
  }
  return added;
}

/** The symbols with the roots of `implicitRoots` added (a new object for each symbol that gets one). */
export const withImplicitRoots = (symbols, added) => symbols.map((s) => {
  const roots = [...s.roots];
  for (const reason of added.get(s.id) ?? []) if (!roots.includes(reason)) roots.push(reason);
  return roots.length === s.roots.length ? s : { ...s, roots };
});

const calleeFits = (callee, list) => list.some((c) => callee === c || callee?.endsWith(`.${c}`));
const ruleFits = (rule, s) =>
  (!rule.callees || calleeFits(s.callee, rule.callees)) && (!rule.inSymbol || s.from?.endsWith(`#${rule.inSymbol}`));

// Python writes a module as dots; everything else already writes a path.
const asPath = (text, lang) => (lang.code === "py" ? text.replace(/^(\.+)/, (dots) => (dots.length === 1 ? "./" : "../".repeat(dots.length - 1))).replaceAll(".", "/").replace(/^\/+/, "") : text);

function importHits(s, path, lang, index, binder) {
  const glob = s.text.includes("*");
  const files = glob ? binder.filesFor(asPath(s.text, lang), path).files : lang.adapter.targets(s.text, path, index);
  return binder.topHits(files, glob ? "pattern" : "exact");
}

function literalHits(s, rule, path, binder) {
  if (!s.text.includes("*")) return binder.bind({ value: s.text, kind: rule.target }, path);
  if (rule.target === "name") return binder.glob(s.text);
  return rule.target === "fqn" ? binder.bind({ value: s.text.replaceAll("*", "**"), kind: "fqn" }, path) : binder.bind({ value: s.text, kind: "path" }, path);
}

// A string no rule claims: a name, a dotted name or a path equal to something in the project is a "string" hit.
function stringHits({ text }, path, binder) {
  const bind = (kind) => binder.bind({ value: text, kind }, path);
  if (text.includes("*")) return NAME_GLOB.test(text) && text.length > MIN_GLOB_TEXT ? binder.glob(text) : PATH_LIKE.test(text) ? bind("path") : [];
  if (IDENT.test(text)) return bind("name");
  if (DOTTED.test(text)) return bind("fqn");
  return PATH_LIKE.test(text) ? bind("path") : [];
}

/** True when the project has generated code (annotation processors write sources into those folders). */
export const hasGenerated = (entries) => entries.some((e) => GENERATED.test(e.path));

/** What the per-file stage reads of the project: the parsed files (a Map by path), the binder's indexes, the file index, and whether generated code exists. */
export function makeHiddenWorld({ entries, parsed, rules }) {
  return { rules, parsed: new Map(parsed.map((f) => [f.path, f])), binder: makeBinderWorld(parsed), index: makeIndex(parsed), generated: hasGenerated(entries) };
}

const order = (h) => [h.file, String(h.line).padStart(8, "0"), h.name, h.via, h.to ?? ""].join("\0");

/**
 * Finds what the code search misses for one file and returns its `hidden` records: names that config files, markup,
 * framework annotations, reflection and strings point at. It also adds `roots` to the symbols of the file that something
 * outside the code calls. Rules come from the packs in map/hidden (see rules.mjs). `keys` are what it read of the rest of the project.
 * @returns {{hidden: object[], keys: Set<string>}} the records of this file, in map order
 */
export function hiddenFor(path, world, root) {
  const { rules } = world;
  const keys = new Set();
  const record = (key) => keys.add(key);
  const binder = makeBinder(world.binder, record);
  const file = world.parsed.get(path);
  const hidden = [];
  const seen = new Set();
  const emit = (hits, via, line) => {
    for (const hit of hits) {
      const key = `${line}:${via}:${hit.to}:${hit.name}:${hit.langs ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hidden.push({ to: hit.to, name: hit.name, via, file: path, line, match: hit.match, ...(hit.langs && { langs: hit.langs }), ...(hit.note && { note: hit.note }) });
    }
  };

  const mine = rules.text.filter((r) => r.matches(path));
  const source = mine.length ? readSource(root, path) : {};
  for (const rule of source.text === undefined ? [] : mine) {
    const mentions = extractText(rule, source.text, path);
    if (mentions === null) emit([{ to: null, name: "", match: "unreadable", langs: rule.langs }], rule.via, 1);
    else for (const m of mentions) emit(binder.bind(m, path), rule.via, m.line);
  }
  if (file) {
    annotationRoots(file, { rules: rules.source, world, record, emit, binder });
    queryWords(file, rules.source, binder, emit);
    symbolRoots(rules.source, file.extracted.symbols);
    const strings = rules.source.filter((r) => (r.extractor === "string-literal" || r.extractor === "dynamic-import") && r.langs.includes(file.lang.code) && r.matches(path));
    for (const s of file.extracted.strings) {
      const rule = strings.find((r) => ruleFits(r, s));
      if (!rule) emit(stringHits(s, path, binder), "string", s.line);
      else emit(rule.extractor === "dynamic-import" ? importHits(s, path, file.lang, recordedIndex(world.index, record), binder) : literalHits(s, rule, path, binder), rule.via, s.line);
    }
  }
  return { hidden: hidden.sort((a, b) => (order(a) < order(b) ? -1 : 1)), keys };
}

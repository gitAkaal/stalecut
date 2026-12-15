import { posix } from "node:path";
import { makeIndex } from "../resolve.mjs";
import { readSource } from "../scan.mjs";
import { makeBinder } from "./bind.mjs";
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

function annotationRoots(rules, parsed, byId, generated) {
  for (const { path, lang, extracted } of parsed) {
    const mine = rules.filter((r) => r.extractor === "annotation" && r.langs.includes(lang.code) && !(r.unlessGenerated && generated) && r.matches(path));
    for (const note of extracted.annotations) {
      const last = note.name.slice(note.name.lastIndexOf(".") + 1);
      for (const rule of mine.filter((r) => (r.names.includes(note.name) || r.names.includes(last)) && (!r.argsInclude || note.args.includes(r.argsInclude)))) {
        const target = byId.get(note.symbol);
        addRoot(target, rule.roots);
        if (rule.members) extracted.symbols.filter((s) => s.id.startsWith(`${target.id}.`)).forEach((s) => addRoot(s, rule.roots));
      }
    }
  }
}

// Names inside a query annotation (JPQL, SQL) point at entities, fields and tables.
function queryWords(rules, parsed, binder, emit) {
  for (const { path, lang, extracted } of parsed) {
    for (const rule of rules.filter((r) => r.extractor === "annotation-words" && r.langs.includes(lang.code))) {
      for (const note of extracted.annotations.filter((n) => rule.names.includes(n.name.slice(n.name.lastIndexOf(".") + 1)))) {
        for (const word of new Set(note.args.match(/[A-Za-z_]\w*/g))) emit(binder.bind({ value: word, kind: "name" }, path), rule.via, path, note.line);
      }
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

// A method whose name set covers an interface's methods (the interface is declared in the project or listed
// in the rule) may be called through it: Go types satisfy interfaces without saying so.
function implicitRoots(rules, symbols, parsed) {
  const methods = new Map();
  for (const s of symbols.filter((x) => codeOf(x) === "go" && x.kind === "method")) {
    const key = `${posix.dirname(s.file)}|${s.id.split("#")[1].split(".")[0]}`;
    (methods.get(key) ?? methods.set(key, new Map()).get(key)).set(s.name, s);
  }
  const names = new Map(parsed.flatMap((f) => f.extracted.symbols.map((s) => [s.id, s.name])));
  for (const rule of rules.filter((r) => r.extractor === "implicit-interface")) {
    const declared = parsed.flatMap((f) => f.extracted.contracts.map((c) => [names.get(c.symbol), c.methods]));
    for (const [name, wanted] of [...Object.entries(rule.known), ...declared]) {
      for (const set of methods.values()) {
        if (wanted.length && wanted.every((m) => set.has(m))) wanted.forEach((m) => addRoot(set.get(m), `${rule.roots} ${name}`));
      }
    }
  }
}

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

/**
 * Finds what the code search misses and returns `hidden` records: names that config files, markup, framework
 * annotations, reflection and strings point at. It also adds `roots` to symbols that something outside the
 * code calls. Rules come from the packs in map/hidden (see rules.mjs).
 * @param {{root: string, entries: {path: string}[], parsed: object[], symbols: object[], rules: object}} input
 */
export function findHidden({ root, entries, parsed, symbols, rules }) {
  const binder = makeBinder(symbols, parsed);
  const index = makeIndex(parsed);
  const generated = entries.some((e) => GENERATED.test(e.path));
  const hidden = [];
  const seen = new Set();
  const emit = (hits, via, file, line) => {
    for (const hit of hits) {
      const key = `${file}:${line}:${via}:${hit.to}:${hit.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hidden.push({ to: hit.to, name: hit.name, via, file, line, match: hit.match });
    }
  };

  for (const { path } of entries) {
    const mine = rules.text.filter((r) => r.matches(path));
    const source = mine.length ? readSource(root, path) : {};
    for (const rule of source.text === undefined ? [] : mine) {
      for (const m of extractText(rule, source.text, path)) emit(binder.bind(m, path), rule.via, path, m.line);
    }
  }

  annotationRoots(rules.source, parsed, new Map(symbols.map((s) => [s.id, s])), generated);
  queryWords(rules.source, parsed, binder, emit);
  symbolRoots(rules.source, symbols);
  implicitRoots(rules.source, symbols, parsed);

  for (const { path, lang, extracted } of parsed) {
    const mine = rules.source.filter((r) => (r.extractor === "string-literal" || r.extractor === "dynamic-import") && r.langs.includes(lang.code) && r.matches(path));
    for (const s of extracted.strings) {
      const rule = mine.find((r) => ruleFits(r, s));
      if (!rule) emit(stringHits(s, path, binder), "string", path, s.line);
      else emit(rule.extractor === "dynamic-import" ? importHits(s, path, lang, index, binder) : literalHits(s, rule, path, binder), rule.via, path, s.line);
    }
  }
  const order = (h) => [h.file, String(h.line).padStart(8, "0"), h.name, h.via, h.to ?? ""].join("\0");
  return hidden.sort((a, b) => (order(a) < order(b) ? -1 : 1));
}

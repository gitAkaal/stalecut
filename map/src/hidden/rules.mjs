import go from "../../hidden/go.json" with { type: "json" };
import java from "../../hidden/java.json" with { type: "json" };
import kotlin from "../../hidden/kotlin-android.json" with { type: "json" };
import python from "../../hidden/python.json" with { type: "json" };
import typescript from "../../hidden/typescript.json" with { type: "json" };

/** Rules that read a file's text (config, markup, and source files alike). */
const TEXT = new Set(["xml-attr", "xml-element", "xml-text", "tree", "properties", "line-list", "keep-rules", "line-pattern", "expression"]);
/** Rules that read what the parsers found in source files. */
const SOURCE = new Set(["annotation", "annotation-words", "symbol", "string-literal", "dynamic-import", "implicit-interface"]);
const VIA = new Set(["manifest", "route", "di", "keep", "i18n", "config", "reflection", "services", "template", "serialization", "string", "framework"]);
const KINDS = new Set(["fqn", "name", "path", "property", "bean"]);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Turns a glob (`**`, `*`, `?`, `{a,b}`, `[rR]`) into an anchored regular expression. Globs come from the shipped packs. */
export function globToRegExp(glob) {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    if (glob.startsWith("**/", i)) {
      source += "(?:[^/]+/)*";
      i += 2;
    } else if (glob.startsWith("**", i)) {
      source += ".*";
      i += 1;
    } else if (glob[i] === "*") source += "[^/]*";
    else if (glob[i] === "?") source += "[^/]";
    else if (glob[i] === "[") {
      const end = glob.indexOf("]", i);
      source += glob.slice(i, end + 1);
      i = end;
    } else if (glob[i] === "{") {
      const end = glob.indexOf("}", i);
      source += `(?:${glob.slice(i + 1, end).split(",").map(escape).join("|")})`;
      i = end;
    } else source += escape(glob[i]);
  }
  return new RegExp(`^${source}$`);
}

function compile(rule, pack) {
  const where = `${pack.profile}/${rule.id ?? "?"}`;
  if (!rule.id || (!TEXT.has(rule.extractor) && !SOURCE.has(rule.extractor))) throw new Error(`${where}: unknown extractor ${rule.extractor}`);
  if (rule.via && !VIA.has(rule.via)) throw new Error(`${where}: unknown via ${rule.via}`);
  if (rule.via === "framework" && (rule.extractor !== "annotation" || !rule.note)) throw new Error(`${where}: a framework rule is an annotation rule with a note`);
  if (rule.target && !KINDS.has(rule.target)) throw new Error(`${where}: unknown target ${rule.target}`);
  if (TEXT.has(rule.extractor) && !rule.files) throw new Error(`${where}: a text rule needs files`);
  if (rule.extractor === "string-literal" && !(rule.files || rule.callees || rule.inSymbol)) throw new Error(`${where}: a string-literal rule needs files, callees or inSymbol`);
  const globs = (rule.files ?? []).map(globToRegExp);
  const seen = new Map(); // a path is tested once per rule: symbol rules ask again for every symbol of a file
  return {
    ...rule,
    langs: pack.langs,
    profile: pack.profile,
    matches: (path) => seen.get(path) ?? seen.set(path, globs.length === 0 || globs.some((g) => g.test(path))).get(path),
    regex: rule.pattern ? new RegExp(rule.pattern, "g") : null,
    nameTest: rule.name ? new RegExp(rule.name) : null,
  };
}

/** Compiles the five rule packs. Throws on a rule with an unknown extractor, via or target. */
export function loadRules(packs = [kotlin, typescript, python, go, java]) {
  const rules = packs.flatMap((pack) => pack.rules.map((rule) => compile(rule, pack)));
  for (const rule of rules) {
    const missing = (rule.in ?? []).find((id) => !rules.some((r) => r.id === id && r.profile === rule.profile));
    if (missing) throw new Error(`${rule.profile}/${rule.id}: unknown rule ${missing} in "in"`);
  }
  const text = rules.filter((r) => TEXT.has(r.extractor));
  return { rules, text, source: rules.filter((r) => SOURCE.has(r.extractor)), wants: (path) => text.some((r) => r.matches(path)) };
}

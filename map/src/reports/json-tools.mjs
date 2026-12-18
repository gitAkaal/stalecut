/**
 * Parsers for JSON reports. Each returns items:
 *  { type: "finding", tool, rule, kind, file, line, name?, detail }  kind "unused" corroborates a dead symbol
 * `file` is the path as the tool wrote it (matched to the map later). Input is untrusted data.
 */
const plain = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const list = (value) => (Array.isArray(value) ? value : []);
const KNIP_KINDS = ["exports", "types", "classMembers", "enumMembers"];

const unusedItem = (tool, rule, file, line, name, detail) => ({ type: "finding", tool, rule, kind: "unused", file: String(file), line: Number(line) || 1, name, detail });

/** knip `--reporter json`: unused files (every symbol in them) and unused exports, types and members. */
export function knip(data) {
  const items = list(data.files).map((file) => ({ type: "unused-file", tool: "knip", file: String(file) }));
  for (const issue of list(data.issues).map(plain)) {
    for (const key of KNIP_KINDS) {
      const found = Array.isArray(issue[key]) ? issue[key] : Object.values(plain(issue[key])).flat();
      items.push(...found.map(plain).filter((e) => typeof e.name === "string").map((e) => unusedItem("knip", `unused ${key}`, issue.file, e.line, e.name, `unused ${key.replace(/s$/, "")} ${e.name}`)));
    }
  }
  return items;
}

/** Go `deadcode -json`: one `{Name, Path, Funcs: [{Name, Posn}]}` per package. */
export function deadcode(data) {
  return list(data).flatMap((pkg) => list(plain(pkg).Funcs).map(plain)).map((fn) => {
    const [, file, line] = /^(.*):(\d+):\d+$/.exec(String(fn.Posn)) ?? [];
    const name = String(fn.RelName ?? fn.Name).split(".").at(-1);
    return file ? unusedItem("deadcode", "unreachable function", file, line, name, `unreachable ${fn.Name}`) : null;
  }).filter(Boolean);
}

const PMD_UNUSED = new Set(["UnusedPrivateMethod", "UnusedPrivateField"]);
const PMD_OTHER = { UnusedLocalVariable: "unused-local", CognitiveComplexity: "complexity", CyclomaticComplexity: "complexity" };

/** What PMD's rule means for the map: an unused symbol, a note on the enclosing symbol, or nothing. */
export function pmdFinding(rule, file, line, name, message) {
  if (PMD_UNUSED.has(rule)) return unusedItem("pmd", rule, file, line, name, message);
  return PMD_OTHER[rule] ? { type: "finding", tool: "pmd", rule, kind: PMD_OTHER[rule], file: String(file), line: Number(line) || 1, detail: message } : null;
}

const quoted = (message) => /'([A-Za-z_$][\w$]*)/.exec(String(message))?.[1];

/** PMD SARIF: `runs[].results[]` with ruleId, a message and a physical location. */
export function pmdSarif(data) {
  return list(data.runs).flatMap((run) => list(plain(run).results)).map(plain).map((result) => {
    const place = plain(plain(list(result.locations)[0]).physicalLocation);
    const message = String(plain(result.message).text ?? "");
    return pmdFinding(String(result.ruleId), plain(place.artifactLocation).uri ?? "", plain(place.region).startLine, quoted(message), message);
  }).filter(Boolean);
}

/** Tells the JSON reports apart by shape. */
export function classifyJson(data) {
  if (Array.isArray(data) && data.some((p) => Array.isArray(plain(p).Funcs))) return ["deadcode", deadcode];
  if (Array.isArray(plain(data).runs)) return ["pmd", pmdSarif];
  if (Array.isArray(plain(data).issues) || Array.isArray(plain(data).files)) return ["knip", knip];
  return null;
}

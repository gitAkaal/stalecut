import { posix } from "node:path";

/**
 * Maps what a report says (a path as the tool wrote it, a line, maybe a name) onto the map's files and symbols.
 * Report paths may be absolute or relative to another folder, so a path matches a map file when one ends with the
 * other, and only when exactly one file fits.
 */
const KINDS_BY_RULE = {
  UnusedPrivateMethod: ["method", "function"], UnusedMethod: ["method", "function"], UPM_UNCALLED_PRIVATE_METHOD: ["method", "function"],
  UnusedPrivateField: ["field", "variable"], UnusedVariable: ["field", "variable"], URF_UNREAD_FIELD: ["field", "variable"], UUF_UNUSED_FIELD: ["field", "variable"],
  UnusedClass: ["class"],
};
const normal = (path) => path.split("\\").join("/").replace(/^\.\//, "");
const size = (symbol) => symbol.span[1] - symbol.span[0];

export function makeLocator(files, symbols) {
  const byBase = new Map();
  for (const f of files) byBase.set(posix.basename(f.path), [...(byBase.get(posix.basename(f.path)) ?? []), f.path]);
  const byFile = new Map();
  for (const s of symbols) byFile.set(s.file, [...(byFile.get(s.file) ?? []), s]);
  const fileOf = (path) => {
    const n = normal(String(path));
    const fits = (byBase.get(posix.basename(n)) ?? []).filter((p) => p === n || n.endsWith(`/${p}`) || p.endsWith(`/${n}`));
    return fits.length === 1 ? fits[0] : undefined;
  };
  const inFile = (file) => byFile.get(file) ?? [];
  const around = (file, line) => inFile(file).filter((s) => s.span[0] <= line && line <= s.span[1]).sort((a, b) => size(a) - size(b));
  return {
    fileOf,
    inFile,
    /** The symbol a finding is about: same name, whose span holds the line, of a kind the rule allows. */
    named: (file, line, name, rule) => around(file, line).find((s) => s.name === name && (!KINDS_BY_RULE[rule] || KINDS_BY_RULE[rule].includes(s.kind))),
    /** The innermost symbol that holds the line. */
    innermost: (file, line) => around(file, line)[0],
  };
}

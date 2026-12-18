/**
 * What a change to one file does to the rest of the project, as the dependency keys (docs/reference-map.md) that other
 * files may have read: a file whose keys meet the delta of a run is resolved and searched again, any other keeps its
 * result. A file is described by its parse as `{ symbols, namespace, defaultExport }`, or null when it is not part of
 * the parsed set (absent, or skipped). The keys are on the safe side: reading one that no file recorded costs nothing.
 */
const stemOf = (path) => path.replace(/\.[A-Za-z0-9]+$/, "");
const dirOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/"))) || ".";

// The ids of the symbols a symbol sits inside (`p#A.b.c` sits inside `p#A` and `p#A.b`): the keys `M:` of hidden member lookups.
function ancestors(id) {
  const at = id.indexOf("#");
  return [...id.slice(at).matchAll(/\./g)].map((m) => id.slice(0, at + m.index));
}

const sameIds = (a, b) => a.length === b.length && a.every((s, i) => s.id === b[i].id);

/** @returns {Set<string>} the keys that this file's change touches (empty when nothing other files can see changed) */
export function fileDelta(path, before, after) {
  const keys = new Set();
  const was = before?.symbols ?? [];
  const now = after?.symbols ?? [];
  if (!sameIds(was, now)) {
    keys.add(`A:${path}`);
    const ids = (list) => new Set(list.map((s) => s.id));
    const [oldIds, newIds] = [ids(was), ids(now)];
    for (const s of [...was.filter((x) => !newIds.has(x.id)), ...now.filter((x) => !oldIds.has(x.id))]) {
      keys.add(`N:${s.name}`);
      ancestors(s.id).forEach((id) => keys.add(`M:${id}`));
    }
  }
  if (!before !== !after) {
    for (const ns of [before?.namespace, after?.namespace].filter(Boolean)) keys.add(`NS:${ns}`);
    const parts = stemOf(path).split("/");
    parts.forEach((_, i) => keys.add(`S:${parts.slice(i).join("/")}`));
    [`P:${path}`, `Dir:${dirOf(path)}`, `Of:${path}`, `A:${path}`].forEach((k) => keys.add(k));
  } else if (before && before.namespace !== after.namespace) {
    for (const ns of [before.namespace, after.namespace].filter(Boolean)) keys.add(`NS:${ns}`);
    keys.add(`Of:${path}`);
    for (const s of [...was, ...now]) keys.add(`N:${s.name}`);
  }
  if (before && after && JSON.stringify(before.defaultExport) !== JSON.stringify(after.defaultExport)) keys.add(`D:${path}`);
  return keys;
}

/** The keys of a whole run: those of every changed file, `GEN` when generated code appeared or went, and `*` (any iteration over the project) for any change at all. */
export function runDelta(fileDeltas, generatedChanged) {
  const keys = new Set(fileDeltas.flatMap((d) => [...d]));
  if (generatedChanged) keys.add("GEN");
  if (keys.size) keys.add("*");
  return keys;
}

import { dirname } from "node:path/posix";
import { stemOf } from "./resolve.mjs";

// What a change to a file does to the dependency keys (docs/reference-map.md) that other files read. Keys err on the safe side: an extra key costs a redo, never a wrong result.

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
    [`P:${path}`, `Dir:${dirname(path)}`, `Of:${path}`, `A:${path}`].forEach((k) => keys.add(k));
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

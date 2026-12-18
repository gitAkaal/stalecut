/** What Java and Kotlin share: packages are namespaces, and an import names a class or a member of a class. */

/**
 * Import bindings for `a.b.Cls.member` (an alias, or `*` for a wildcard).
 * A capitalised segment before the last is a class that is mentioned too, so it gets a binding of its own.
 */
export function importBindings(spec, { alias = null, wildcard = false } = {}) {
  const parts = spec.split(".");
  const classes = parts.flatMap((part, i) => (/^[A-Z]/.test(part) && (wildcard || i < parts.length - 1) ? [{ local: null, name: part, spec: parts.slice(0, i + 1).join(".") }] : []));
  const last = parts.at(-1);
  return wildcard ? classes : [...classes, { local: alias ?? last, name: last, spec }];
}

/** The files of the package an import's last segment lives in. */
export const targets = (spec, _from, { namespaces }) => namespaces.get(spec.slice(0, spec.lastIndexOf("."))) ?? [];

/** Top-level names are shared by every file of a package. */
export const scopeFiles = (file, { namespaces, nsOf }) => namespaces.get(nsOf.get(file)) ?? [file];

/** The words of a `modifiers` node that matter later, as annotation-like entries. */
export const wordEntries = (words, wanted) => wanted.filter((w) => words.has(w)).map((name) => ({ name, args: "" }));

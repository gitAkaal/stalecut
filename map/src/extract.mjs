import { createHash } from "node:crypto";

/**
 * What a language adapter must provide (see langs/*.mjs):
 * @typedef {object} Decl           one symbol a node declares
 * @property {string} kind          function, method, class, interface, type, enum, variable or field
 * @property {object} name          the node holding the name
 * @property {object} [outer]       the node whose lines and text make up the symbol (default: the declaring node)
 * @property {boolean} [scope]      members declared inside it get "<name>." as prefix
 * @property {string} [prefix]      overrides the scope prefix (a Go method's receiver type)
 * @property {string} [visibility]  public (default) or private
 * @property {string[]} [roots]     reasons something outside the code calls it
 * @property {object[]} [skip]      nodes that are not refs (a Go receiver type)
 * @property {{name: string, args: string}[]} [annotations]  annotations, decorators and modifiers such as `override`
 * @property {string[]} [contract]  method names an interface type requires (Go)
 *
 * @typedef {object} Adapter
 * @property {Set<string>} identTypes                         node types that mention a name
 * @property {(node, level: string, path: string) => Decl[]} declare   level is "top", "class" or "inner"
 * @property {(parentType: string, field: string, node) => boolean} isDeclName   an identifier that only declares
 * @property {(node) => {member: object, object: object|null}|null} access   the parts when this node is an `a.b` access
 * @property {(node) => object|null} callee                   the callee node when this node is a call
 * @property {boolean} [selfScope]                            a bare name or `this.name` in a class means a member of that class or one around it (Java, Kotlin); the file then lists its `locals`
 * @property {(node) => string|null} special                  "type", "inherit" or "annotation" for a mention, else null
 * @property {(node) => string|null} [namespace]              the package of a file (Kotlin, Java)
 * @property {(node) => {text: string, dynamic?: boolean}|null} [string]  a string literal; `dynamic` when it has interpolations (shown as *)
 * @property {(node) => {name: string}[]} [mentions]          names mentioned inside a node the walk cannot split (Kotlin `$name`)
 * @property {(out) => void} [finish]                         last pass over a file's result (Lombok members)
 * @property {(node) => object[]|null} [imports]              import bindings, which stops the walk below that node
 * @property {(node) => string|null} [exportDefault]          name made the default export by this node
 * @property {(spec: string, from: string, index) => string[]} targets   files an import names; index is { paths, dirs }
 * @property {(file: string, index) => string[]} scopeFiles   files sharing this file's top-level names
 */

const MAX_STRING = 200;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** Access and callee readers for grammars that name the parts of `a.b` and `f(x)` as fields. */
export const fieldAccess = (type, member, object) => (node) =>
  node.type === type ? { member: node.childForFieldName(member), object: node.childForFieldName(object) } : null;
export const fieldCallee = (fields) => (node) => (fields[node.type] ? node.childForFieldName(fields[node.type]) : null);

function accessOf(node, access) {
  const parts = node.parent && access(node.parent);
  if (parts?.member?.id === node.id) return { member: true, qualifier: parts.object?.type === "identifier" || parts.object?.text === "this" ? parts.object.text : null, ...(parts.object ? {} : { bare: true }) };
  return parts?.object?.id === node.id ? { qualifies: true } : {};
}

function isCallee(node, { access, callee }) {
  if (node.parent && callee(node.parent)?.id === node.id) return true;
  const target = node.parent && access(node.parent)?.member?.id === node.id ? node.parent : node;
  return Boolean(target.parent && callee(target.parent)?.id === target.id);
}

const STRING_UP = 5;

// The call a string is an argument of, as { callee text, partial }: partial is "left" or "right" when
// the string is one side of a concatenation, so only that part of the value is known.
function stringContext(node, adapter) {
  let partial = null;
  let child = node;
  for (let up = node.parent, hops = 0; up && hops < STRING_UP; child = up, up = up.parent, hops++) {
    const callee = adapter.callee(up);
    if (callee) return { callee: callee.text.slice(0, 100), partial };
    if (up.type.includes("binary") && !partial) partial = up.child(0)?.id === child.id ? "left" : "right";
  }
  return { callee: null, partial };
}

function symbolFor(decl, node, qualified, ctx) {
  const base = `${ctx.code}:${ctx.path}#${qualified}`;
  const seen = (ctx.ids.get(base) ?? 0) + 1;
  ctx.ids.set(base, seen);
  const outer = decl.outer ?? node;
  return {
    id: seen === 1 ? base : `${base}~${seen}`,
    name: decl.name.text,
    kind: decl.kind,
    file: ctx.path,
    span: [outer.startPosition.row + 1, outer.endPosition.row + 1],
    visibility: decl.visibility ?? "public",
    roots: decl.roots ?? [],
    overrides: [],
    fingerprint: sha256(outer.text.replace(/\s+/g, " ")).slice(0, 16),
  };
}

// Records one declaration (symbol, annotations, contract) and returns the scope its children are walked in.
function declare(decl, { node, scope, line, ctx, out, notRefs }) {
  const qualified = [decl.prefix ?? scope.prefix, decl.name.text].filter(Boolean).join(".");
  const symbol = symbolFor(decl, node, qualified, ctx);
  out.symbols.push(symbol);
  for (const { name, args } of decl.annotations ?? []) out.annotations.push({ symbol: symbol.id, name, args, line });
  if (decl.contract) out.contracts.push({ symbol: symbol.id, methods: decl.contract });
  notRefs.add(decl.name.id);
  decl.skip?.forEach((skipped) => notRefs.add(skipped.id));
  return decl.scope ? { level: "class", prefix: qualified, from: symbol.id } : { level: "inner", prefix: scope.prefix, from: symbol.id };
}

/**
 * Walks one syntax tree and returns its symbols, raw refs (names as written, not yet bound),
 * import bindings, default export name, string literals, annotations and the file's namespace.
 * Comments never yield refs; strings yield `strings` records, not refs.
 * @returns {{symbols: object[], refs: object[], bindings: object[], defaultExport: string|null, strings: object[],
 *   annotations: object[], contracts: object[], locals: string[], namespace: string|null}}
 */
export function extract(tree, adapter, ctx) {
  const out = { symbols: [], refs: [], bindings: [], defaultExport: null, strings: [], annotations: [], contracts: [], locals: [], namespace: adapter.namespace?.(tree.rootNode) ?? null };
  const notRefs = new Set();
  const stack = [{ node: tree.rootNode, field: null, scope: { level: "top", prefix: "", from: null } }];
  while (stack.length) {
    const { node, field, scope } = stack.pop();
    const line = node.startPosition.row + 1;
    const bindings = adapter.imports?.(node);
    if (bindings) {
      out.bindings.push(...bindings.map((binding) => ({ ...binding, line })));
      continue;
    }
    out.defaultExport = adapter.exportDefault?.(node) ?? out.defaultExport;
    let inner = scope;
    for (const decl of adapter.declare(node, scope.level, ctx.path)) inner = declare(decl, { node, scope, line, ctx, out, notRefs });
    const isName = adapter.identTypes.has(node.type) && !notRefs.has(node.id);
    const declares = isName && adapter.isDeclName(node.parent?.type, field, node);
    if (declares && adapter.selfScope) out.locals.push(`${scope.from}\0${node.text}`);
    if (isName && !declares) {
      const kind = adapter.special(node) ?? (isCallee(node, adapter) ? "call" : "use");
      out.refs.push({ name: node.text, kind, line, from: scope.from, ...accessOf(node, adapter.access) });
    }
    adapter.mentions?.(node).forEach(({ name }) => out.refs.push({ name, kind: "use", line, from: scope.from }));
    const string = adapter.string?.(node);
    if (string && string.text.length <= MAX_STRING && /^\S+$/.test(string.text)) {
      const { callee, partial } = stringContext(node, adapter);
      const text = partial ? (partial === "left" ? `${string.text}*` : `*${string.text}`) : string.text;
      out.strings.push({ text, dynamic: Boolean(string.dynamic || partial), line, from: scope.from, callee });
    }
    for (let i = node.childCount - 1; i >= 0; i--) {
      stack.push({ node: node.child(i), field: node.fieldNameForChild(i), scope: inner });
    }
  }
  adapter.finish?.(out);
  return out;
}

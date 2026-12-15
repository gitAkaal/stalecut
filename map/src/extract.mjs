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
 *
 * @typedef {object} Adapter
 * @property {Set<string>} identTypes                         node types that mention a name
 * @property {(node, level: string, path: string) => Decl[]} declare   level is "top", "class" or "inner"
 * @property {(parentType: string, field: string) => boolean} isDeclName   an identifier that only declares
 * @property {{type: string, member: string, object: string}} access       the `a.b` node
 * @property {Record<string, string>} calls                   call node type -> field holding the callee
 * @property {(node) => string|null} special                  "type", "inherit" or "annotation" for a mention, else null
 * @property {(node) => object[]|null} [imports]              import bindings, which stops the walk below that node
 * @property {(node) => string|null} [exportDefault]          name made the default export by this node
 * @property {(spec: string, from: string, index) => string[]} targets   files an import names; index is { paths, dirs }
 * @property {(file: string, index) => string[]} scopeFiles   files sharing this file's top-level names
 */

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function accessOf(node, field, access) {
  const parent = node.parent;
  if (parent?.type !== access.type) return {};
  if (field === access.member) {
    const object = parent.childForFieldName(access.object);
    return { member: true, qualifier: object?.type === "identifier" ? object.text : null };
  }
  return field === access.object ? { qualifies: true } : {};
}

function isCallee(node, adapter) {
  const { access, calls } = adapter;
  let target = node;
  if (node.parent?.type === access.type && node.parent.childForFieldName(access.member)?.id === node.id) target = node.parent;
  const call = target.parent;
  return Boolean(call && calls[call.type] && call.childForFieldName(calls[call.type])?.id === target.id);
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

/**
 * Walks one syntax tree and returns its symbols, raw refs (names as written, not yet bound),
 * import bindings and default export name. Comments and strings never yield refs.
 * @returns {{symbols: object[], refs: object[], bindings: object[], defaultExport: string|null}}
 */
export function extract(tree, adapter, ctx) {
  const out = { symbols: [], refs: [], bindings: [], defaultExport: null };
  const notRefs = new Set();
  const stack = [{ node: tree.rootNode, field: null, scope: { level: "top", prefix: "", from: null } }];
  while (stack.length) {
    const { node, field, scope } = stack.pop();
    const bindings = adapter.imports?.(node);
    if (bindings) {
      out.bindings.push(...bindings.map((binding) => ({ ...binding, line: node.startPosition.row + 1 })));
      continue;
    }
    out.defaultExport = adapter.exportDefault?.(node) ?? out.defaultExport;
    let inner = scope;
    for (const decl of adapter.declare(node, scope.level, ctx.path)) {
      const qualified = [decl.prefix ?? scope.prefix, decl.name.text].filter(Boolean).join(".");
      const symbol = symbolFor(decl, node, qualified, ctx);
      out.symbols.push(symbol);
      notRefs.add(decl.name.id);
      decl.skip?.forEach((skipped) => notRefs.add(skipped.id));
      inner = decl.scope
        ? { level: "class", prefix: qualified, from: symbol.id }
        : { level: "inner", prefix: scope.prefix, from: symbol.id };
    }
    if (adapter.identTypes.has(node.type) && !notRefs.has(node.id) && !adapter.isDeclName(node.parent?.type, field)) {
      const kind = adapter.special(node) ?? (isCallee(node, adapter) ? "call" : "use");
      out.refs.push({ name: node.text, kind, line: node.startPosition.row + 1, from: scope.from, ...accessOf(node, field, adapter.access) });
    }
    for (let i = node.childCount - 1; i >= 0; i--) {
      stack.push({ node: node.child(i), field: node.fieldNameForChild(i), scope: inner });
    }
  }
  return out;
}

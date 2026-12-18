import { posix } from "node:path";
import { fieldAccess, fieldCallee } from "../extract.mjs";

const DECL_PARENTS = /^(function_definition|class_definition|keyword_argument|default_parameter|typed_default_parameter)$/;

const isDunder = (name) => /^__\w+__$/.test(name);

function decorators(outer) {
  return outer.children.filter((c) => c.type === "decorator").map((decorator) => {
    const expression = decorator.namedChildren[0];
    const call = expression.type === "call";
    return { name: (call ? expression.childForFieldName("function") : expression).text, args: call ? expression.childForFieldName("arguments").text.slice(0, 1000) : "" };
  });
}

function declaration(kind, name, outer, scope = false) {
  const text = name.text;
  return [{
    kind, name, outer, scope, annotations: decorators(outer),
    visibility: text.startsWith("_") && !isDunder(text) ? "private" : "public",
    roots: isDunder(text) ? ["dunder"] : [],
  }];
}

function importBindings(node) {
  if (node.type === "import_statement") {
    return node.childrenForFieldName("name").map((part) => {
      const alias = part.childForFieldName("alias");
      const module = (part.type === "aliased_import" ? part.childForFieldName("name") : part).text;
      return { local: alias?.text ?? module.split(".")[0], name: "*", spec: alias ? module : module.split(".")[0] };
    });
  }
  if (node.type !== "import_from_statement") return null;
  const spec = node.childForFieldName("module_name").text;
  return node.childrenForFieldName("name").map((part) => {
    const name = (part.type === "aliased_import" ? part.childForFieldName("name") : part).text;
    return { local: part.childForFieldName("alias")?.text ?? name, name, spec, alt: spec.endsWith(".") ? spec + name : `${spec}.${name}` };
  });
}

/** Adapter for Python. */
export default {
  identTypes: new Set(["identifier"]),
  access: fieldAccess("attribute", "attribute", "object"),
  callee: fieldCallee({ call: "function" }),

  string(node) {
    if (node.type !== "string") return null;
    const parts = node.children.filter((c) => c.type === "string_content" || c.type === "interpolation");
    return { text: parts.map((c) => (c.type === "interpolation" ? "*" : c.text)).join(""), dynamic: parts.some((c) => c.type === "interpolation") };
  },

  declare(node, level) {
    if (level === "inner") return [];
    const outer = node.parent?.type === "decorated_definition" ? node.parent : node;
    if (node.type === "function_definition") return declaration(level === "class" ? "method" : "function", node.childForFieldName("name"), outer);
    if (node.type === "class_definition") return declaration("class", node.childForFieldName("name"), outer, true);
    const left = node.childForFieldName("left");
    if (node.type !== "assignment" || node.parent.type !== "expression_statement" || left?.type !== "identifier") return [];
    return declaration(level === "class" ? "field" : "variable", left, node.parent);
  },

  isDeclName: (parent, field) => field === "name" && DECL_PARENTS.test(parent),

  special(node) {
    const parent = node.parent;
    if (parent?.type === "argument_list" && parent.parent?.type === "class_definition") return "inherit";
    for (let up = parent, depth = 0; up && depth < 3; up = up.parent, depth++) {
      if (up.type === "decorator") return "annotation";
      if (up.type === "type") return "type";
    }
    return null;
  },

  imports: importBindings,

  targets(spec, from, { paths }) {
    const dots = spec.match(/^\.*/)[0].length;
    let base = dots ? posix.dirname(from) : "";
    for (let i = 1; i < dots; i++) base = posix.dirname(base);
    const stem = posix.join(base, ...spec.slice(dots).split(".").filter(Boolean));
    const found = [`${stem}.py`, `${stem}/__init__.py`].find((p) => paths.has(p));
    return found ? [found] : [];
  },

  scopeFiles: (file) => [file],
};

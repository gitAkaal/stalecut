import { posix } from "node:path";
import { fieldAccess, fieldCallee } from "../extract.mjs";

const TOP = {
  function_declaration: "function",
  generator_function_declaration: "function",
  class_declaration: "class",
  abstract_class_declaration: "class",
  interface_declaration: "interface",
  type_alias_declaration: "type",
  enum_declaration: "enum",
};
const MEMBERS = { method_definition: "method", public_field_definition: "field", field_definition: "field" };
const NAMES = new Set(["identifier", "type_identifier", "property_identifier", "private_property_identifier"]);
const FUNCTION_VALUES = new Set(["arrow_function", "function_expression", "generator_function"]);
const DECL_PARENTS = new Set([
  ...Object.keys(TOP), ...Object.keys(MEMBERS), "variable_declarator", "method_signature", "property_signature",
  "abstract_method_signature", "function_signature", "type_parameter", "enum_body", "enum_assignment",
]);
const INHERIT = new Set(["extends_clause", "implements_clause", "extends_type_clause", "class_heritage"]);
const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

const exported = (node) => (node.parent?.type === "export_statement" ? node.parent : node);

// Decorators sit on the declaration, or on the `export` statement around it.
function decorators(...nodes) {
  return nodes.flatMap((n) => n.children.filter((c) => c.type === "decorator")).map((decorator) => {
    const expression = decorator.namedChildren[0];
    const call = expression.type === "call_expression";
    return { name: (call ? expression.childForFieldName("function") : expression).text, args: call ? expression.childForFieldName("arguments").text.slice(0, 1000) : "" };
  });
}

function topDecl(node) {
  if (TOP[node.type]) {
    const outer = exported(node);
    return [{ kind: TOP[node.type], name: node.childForFieldName("name"), outer, annotations: decorators(node, outer), scope: TOP[node.type] === "class", visibility: outer === node ? "private" : "public" }];
  }
  const name = node.childForFieldName("name");
  if (node.type !== "variable_declarator" || name?.type !== "identifier") return [];
  const list = node.parent;
  if (exported(list).parent?.type !== "program") return [];
  const outer = list.namedChildCount === 1 ? exported(list) : node;
  const kind = FUNCTION_VALUES.has(node.childForFieldName("value")?.type) ? "function" : "variable";
  return [{ kind, name, outer, visibility: exported(list) === list ? "private" : "public" }];
}

function memberDecl(node) {
  const name = node.childForFieldName("name") ?? node.childForFieldName("property");
  if (!NAMES.has(name?.type) || name.text === "constructor") return [];
  const hidden = name.type === "private_property_identifier" || node.children.some((c) => c.type === "accessibility_modifier" && c.text === "private");
  return [{ kind: MEMBERS[node.type], name, annotations: decorators(node), visibility: hidden ? "private" : "public" }];
}

function specifiers(clause, spec, bound) {
  return clause.namedChildren
    .filter((s) => s.type === "import_specifier" || s.type === "export_specifier")
    .map((s) => {
      const name = s.childForFieldName("name").text;
      return { local: bound ? (s.childForFieldName("alias") ?? s.childForFieldName("name")).text : null, name, spec };
    });
}

function importBindings(node) {
  const source = node.childForFieldName("source");
  if (!source || (node.type !== "import_statement" && node.type !== "export_statement")) return null;
  const spec = source.text.slice(1, -1);
  return node.namedChildren.flatMap((part) => {
    if (part.type === "export_clause") return specifiers(part, spec, false);
    if (part.type !== "import_clause") return [];
    return part.namedChildren.flatMap((c) => {
      if (c.type === "identifier") return [{ local: c.text, name: "default", spec }];
      if (c.type === "namespace_import") return [{ local: c.namedChildren[0].text, name: "*", spec }];
      return c.type === "named_imports" ? specifiers(c, spec, true) : [];
    });
  });
}

/** Adapter for TypeScript, TSX and JavaScript (the grammars share these node types). */
export default {
  identTypes: new Set([...NAMES, "shorthand_property_identifier"]),
  access: fieldAccess("member_expression", "property", "object"),
  callee: fieldCallee({ call_expression: "function", new_expression: "constructor" }),

  string(node) {
    if (node.type === "string") return { text: node.text.slice(1, -1) };
    if (node.type !== "template_string") return null;
    const parts = node.children.slice(1, -1);
    return { text: parts.map((c) => (c.type === "template_substitution" ? "*" : c.text)).join(""), dynamic: parts.some((c) => c.type === "template_substitution") };
  },

  declare(node, level) {
    if (level === "top") return topDecl(node);
    return level === "class" && MEMBERS[node.type] ? memberDecl(node) : [];
  },

  isDeclName: (parent, field) =>
    (field === "name" && DECL_PARENTS.has(parent)) || field === "alias" ||
    (field === "pattern" && /_parameter$/.test(parent)) ||
    (field === "parameter" && (parent === "arrow_function" || parent === "catch_clause")),

  special(node) {
    for (let up = node.parent, depth = 0; up && depth < 3; up = up.parent, depth++) {
      if (INHERIT.has(up.type)) return "inherit";
      if (up.type === "decorator") return "annotation";
    }
    return node.type === "type_identifier" ? "type" : null;
  },

  imports: importBindings,

  exportDefault(node) {
    if (node.type !== "export_statement" || !node.children.some((c) => c.type === "default")) return null;
    const target = node.childForFieldName("declaration") ?? node.childForFieldName("value");
    return (target?.type === "identifier" ? target : target?.childForFieldName("name"))?.text ?? null;
  },

  targets(spec, from, { paths }) {
    if (!spec.startsWith(".")) return [];
    const base = posix.join(posix.dirname(from), spec);
    const stem = base.replace(/\.[mc]?[jt]sx?$/, "");
    const found = [base, ...EXTENSIONS.map((e) => stem + e), ...EXTENSIONS.map((e) => `${stem}/index${e}`)].find((p) => paths.has(p));
    return found ? [found] : [];
  },

  scopeFiles: (file) => [file],
};

import { fieldAccess, fieldCallee } from "../extract.mjs";
import { importBindings, scopeFiles, targets, wordEntries } from "./jvm.mjs";

const TYPES = { class_declaration: "class", interface_declaration: "interface", enum_declaration: "enum", record_declaration: "class", annotation_type_declaration: "interface" };
const DECL_PARENTS = new Set([
  ...Object.keys(TYPES), "method_declaration", "constructor_declaration", "compact_constructor_declaration", "variable_declarator", "formal_parameter",
  "spread_parameter", "enum_constant", "catch_formal_parameter", "annotation_type_element_declaration", "resource",
]);
const INHERIT = new Set(["superclass", "super_interfaces", "extends_interfaces"]);
const KEPT_WORDS = ["static", "final", "transient"];
const GETTER_ON = ["Data", "Getter", "Value"];
const SETTER_ON = ["Data", "Setter"];

const fieldAccessOf = fieldAccess("field_access", "field", "object");
const last = (dotted) => dotted.slice(dotted.lastIndexOf(".") + 1);

function modifiersOf(node) {
  const words = new Set();
  const annotations = [];
  for (const c of node.children.find((child) => child.type === "modifiers")?.children ?? []) {
    if (c.type === "marker_annotation" || c.type === "annotation") {
      annotations.push({ name: last(c.childForFieldName("name").text), args: c.childForFieldName("arguments")?.text.slice(0, 1000) ?? "" });
    } else {
      words.add(c.type);
    }
  }
  return { visibility: words.has("private") ? "private" : "public", annotations: [...annotations, ...wordEntries(words, KEPT_WORDS)], words };
}

function declare(node, level) {
  if (level === "inner") return [];
  const common = (kind, name, extra = {}) => {
    const { visibility, annotations, words } = modifiersOf(node);
    const roots = kind === "method" && name.text === "main" && words.has("static") ? ["entry point"] : [];
    return { kind, name, visibility, annotations, roots, ...extra };
  };
  if (TYPES[node.type]) return [common(TYPES[node.type], node.childForFieldName("name"), { scope: true })];
  if (level !== "class") return [];
  if (node.type === "method_declaration" || node.type === "annotation_type_element_declaration") return [common("method", node.childForFieldName("name"))];
  if (node.type === "enum_constant") return [common("field", node.childForFieldName("name"))];
  if (node.type !== "field_declaration") return [];
  const declarators = node.childrenForFieldName("declarator");
  return declarators.map((d) => common("field", d.childForFieldName("name"), { outer: declarators.length === 1 ? node : d }));
}

function imports(node) {
  if (node.type === "package_declaration") return [];
  if (node.type !== "import_declaration") return null;
  const spec = node.children.find((c) => c.type === "scoped_identifier" || c.type === "identifier")?.text;
  return spec ? importBindings(spec, { wildcard: node.children.some((c) => c.type === "asterisk") }) : [];
}

// Lombok writes accessors at compile time. A call to getName() or setName() mentions the field `name`,
// so each such ref also counts as a mention of the field.
function lombok(out) {
  const names = new Map();
  for (const { symbol, name } of out.annotations) names.set(symbol, [...(names.get(symbol) ?? []), name]);
  const has = (id, list) => (names.get(id) ?? []).some((n) => list.includes(n));
  const aliases = new Map();
  for (const field of out.symbols.filter((s) => s.kind === "field" && !has(s.id, ["static"]))) {
    const owner = field.id.replace(/~\d+$/, "").replace(/\.[^.#]+$/, "");
    const cap = field.name[0].toUpperCase() + field.name.slice(1);
    const accessors = [
      ...(has(owner, GETTER_ON) || has(field.id, ["Getter"]) ? [`get${cap}`, `is${cap}`] : []),
      ...(has(owner, SETTER_ON) || has(field.id, ["Setter"]) ? [`set${cap}`] : []),
      ...(has(owner, ["With"]) || has(field.id, ["With"]) ? [`with${cap}`] : []),
    ];
    accessors.forEach((accessor) => aliases.set(accessor, field.name));
  }
  const synthesized = out.refs.filter((r) => aliases.has(r.name)).map((r) => ({ ...r, name: aliases.get(r.name), kind: "use" }));
  out.refs.push(...synthesized);
}

/** Adapter for Java. Packages are namespaces; Lombok accessors are synthesized in `finish`. */
export default {
  identTypes: new Set(["identifier", "type_identifier"]),
  selfScope: true,
  access: (node) => (node.type === "method_invocation"
    ? { member: node.childForFieldName("name"), object: node.childForFieldName("object") }
    : fieldAccessOf(node)),
  callee: fieldCallee({ method_invocation: "name", object_creation_expression: "type" }),

  declare,

  isDeclName: (parent, field) =>
    (field === "name" && DECL_PARENTS.has(parent)) || (field === "parameters" && parent === "lambda_expression") || parent === "inferred_parameters",

  special(node) {
    for (let up = node.parent, depth = 0; up && depth < 3; up = up.parent, depth++) {
      if (INHERIT.has(up.type)) return "inherit";
      if (up.type === "annotation" || up.type === "marker_annotation") return "annotation";
    }
    return node.type === "type_identifier" ? "type" : null;
  },

  namespace: (root) => root.children.find((c) => c.type === "package_declaration")?.children.find((c) => c.type === "scoped_identifier" || c.type === "identifier")?.text ?? null,

  string: (node) => (node.type === "string_literal" ? { text: node.children.filter((c) => c.type.endsWith("fragment") || c.type === "escape_sequence").map((c) => c.text).join("") } : null),

  imports,
  targets,
  scopeFiles,
  finish: lombok,
};

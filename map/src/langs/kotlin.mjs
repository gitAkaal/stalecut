import { importBindings, scopeFiles, targets, wordEntries } from "./jvm.mjs";

const TYPES = new Set(["class_declaration", "object_declaration"]);
const CONTAINERS = new Set(["class_body", "enum_class_body", "source_file"]);
const LOCAL = new Set(["function_body", "anonymous_initializer", "getter", "setter", "lambda_literal", "block", "secondary_constructor", "property_delegate"]);
const NAME_FIRST = new Set(["variable_declaration", "class_parameter", "parameter", "enum_entry", "type_parameter"]);
const KEPT_WORDS = ["override", "actual", "expect", "operator", "infix", "external"];

const firstIdentifier = (node) => node?.children.find((c) => c.type === "identifier");
const dotted = (node) => node.text.replace(/\s+/g, "");

function modifiersOf(node) {
  const words = new Set();
  const annotations = [];
  for (const c of node.children.find((child) => child.type === "modifiers")?.children ?? []) {
    if (c.type !== "annotation") {
      words.add(c.text);
      continue;
    }
    const call = c.children.find((x) => x.type === "constructor_invocation");
    const type = (call ?? c).children.find((x) => x.type === "user_type");
    const name = type?.children.filter((x) => x.type === "identifier").at(-1)?.text;
    if (name) annotations.push({ name, args: call?.children.find((x) => x.type === "value_arguments")?.text.slice(0, 1000) ?? "" });
  }
  return { visibility: words.has("private") ? "private" : "public", annotations: [...annotations, ...wordEntries(words, KEPT_WORDS)], words };
}

// A property inside a function body, getter, init block or lambda is a local, not a member.
function isMember(node) {
  for (let up = node.parent; up; up = up.parent) {
    if (CONTAINERS.has(up.type)) return true;
    if (LOCAL.has(up.type)) return false;
  }
  return true;
}

function declare(node, level) {
  if (level === "inner") return [];
  const common = (kind, name, extra = {}) => {
    const { visibility, annotations } = modifiersOf(node);
    const main = level === "top" && kind === "function" && name.text === "main";
    return { kind, name, visibility, annotations, roots: main ? ["entry point"] : [], ...extra };
  };
  switch (node.type) {
    case "class_declaration": {
      const kind = node.children.some((c) => c.type === "interface") ? "interface" : modifiersOf(node).words.has("enum") ? "enum" : "class";
      return [common(kind, node.childForFieldName("name"), { scope: true })];
    }
    case "object_declaration":
      return [common("class", node.childForFieldName("name"), { scope: true })];
    case "function_declaration":
      return [common(level === "class" ? "method" : "function", node.childForFieldName("name"))];
    case "type_alias":
      return [common("type", node.childForFieldName("type"))];
    case "enum_entry":
      return [common("field", firstIdentifier(node))];
    case "class_parameter":
      return node.children.some((c) => c.type === "val" || c.type === "var") ? [common("field", firstIdentifier(node))] : [];
    case "property_declaration": {
      const name = firstIdentifier(node.children.find((c) => c.type === "variable_declaration"));
      return name && isMember(node) ? [common(level === "class" ? "field" : "variable", name)] : [];
    }
    default:
      return [];
  }
}

function imports(node) {
  if (node.type === "package_header") return [];
  if (node.type !== "import") return null;
  const spec = dotted(node.children.find((c) => c.type === "qualified_identifier"));
  return importBindings(spec, { alias: firstIdentifier(node)?.text, wildcard: node.children.some((c) => c.type === "*") });
}

// "$name" in a string is text to the grammar: a mention starts right after a lone "$".
function stringText(node) {
  let text = "";
  let dollar = false;
  for (const c of node.children) {
    const lone = c.type === "string_content" && c.text === "$";
    if (c.type === "interpolation") text += "*";
    else if (c.type === "string_content" && !lone) text += dollar ? `*${c.text.replace(/^\w+/, "")}` : c.text;
    dollar = lone;
  }
  return text;
}

/** Adapter for Kotlin (tree-sitter-kotlin 1.1.0 has no field names, so parts are found by position). */
export default {
  identTypes: new Set(["identifier"]),
  selfScope: true,
  access: (node) => {
    const [object, member] = node.type === "navigation_expression" ? node.namedChildren : [];
    return member?.type === "identifier" ? { member, object } : null;
  },
  callee: (node) => (node.type === "call_expression" ? node.firstNamedChild : null),

  declare,

  isDeclName: (parent, field, node) =>
    (field === "name" && (TYPES.has(parent) || parent === "function_declaration")) || (field === "type" && parent === "type_alias") ||
    (NAME_FIRST.has(parent) && firstIdentifier(node.parent).id === node.id),

  special(node) {
    for (let up = node.parent, depth = 0; up && depth < 4; up = up.parent, depth++) {
      if (up.type === "delegation_specifier") return "inherit";
      if (up.type === "annotation") return "annotation";
    }
    return node.parent?.type === "user_type" ? "type" : null;
  },

  namespace: (root) => {
    const header = root.children.find((c) => c.type === "package_header");
    return header ? dotted(header.children.find((c) => c.type === "qualified_identifier")) : null;
  },

  mentions: (node) => {
    const match = node.type === "string_content" && node.previousSibling?.text === "$" ? /^\w+/.exec(node.text) : null;
    return match ? [{ name: match[0] }] : [];
  },

  string: (node) => (node.type === "string_literal" ? { text: stringText(node), dynamic: node.children.some((c) => c.type === "interpolation" || c.text === "$") } : null),

  imports,
  targets,
  scopeFiles,
};

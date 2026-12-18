import { posix } from "node:path";
import { fieldAccess, fieldCallee } from "../extract.mjs";

const DECL_PARENTS = /^(function_declaration|method_declaration|type_spec|type_alias|var_spec|const_spec|parameter_declaration|variadic_parameter_declaration|field_declaration|method_elem|type_parameter_declaration)$/;
const TYPE_KINDS = { struct_type: "class", interface_type: "interface" };

function declaration(kind, name, outer, path, extra = {}) {
  const text = name.text;
  const roots = [];
  if (kind === "function" && (text === "main" || text === "init")) roots.push("entry point");
  if (kind === "function" && path.endsWith("_test.go") && /^(Test|Benchmark|Example|Fuzz)/.test(text)) roots.push("test entry");
  return { kind, name, outer, roots, visibility: /^[A-Z]/.test(text) ? "public" : "private", ...extra };
}

function topDecl(node, path) {
  const name = node.childForFieldName("name");
  switch (node.type) {
    case "function_declaration":
      return [declaration("function", name, node, path)];
    case "method_declaration": {
      const receiver = node.childForFieldName("receiver").descendantsOfType("type_identifier")[0];
      return [declaration("method", name, node, path, { prefix: receiver?.text, skip: receiver ? [receiver] : [] })];
    }
    case "type_spec":
    case "type_alias": {
      const type = node.childForFieldName("type");
      const contract = type?.type === "interface_type" ? { contract: type.descendantsOfType("method_elem").map((m) => m.childForFieldName("name").text) } : {};
      return [declaration(TYPE_KINDS[type?.type] ?? "type", name, node.parent.namedChildCount === 1 ? node.parent : node, path, contract)];
    }
    case "var_spec":
    case "const_spec": {
      const outer = node.parent.type.endsWith("_declaration") ? node.parent : node;
      return node.childrenForFieldName("name").map((n) => declaration("variable", n, outer, path));
    }
    default:
      return [];
  }
}

function importBindings(node) {
  if (node.type !== "import_declaration") return null;
  return node.descendantsOfType("import_spec").flatMap((spec) => {
    const path = spec.childForFieldName("path").text.slice(1, -1);
    const alias = spec.childForFieldName("name")?.text;
    if (alias === "_" || alias === ".") return [];
    const segments = path.split("/");
    const last = /^v\d+$/.test(segments.at(-1)) ? segments.at(-2) : segments.at(-1);
    return [{ local: alias ?? last, name: "*", spec: path }];
  });
}

/** Adapter for Go. A package is a directory, so its files share one top-level scope. */
export default {
  identTypes: new Set(["identifier", "type_identifier", "field_identifier"]),
  access: fieldAccess("selector_expression", "field", "operand"),
  callee: fieldCallee({ call_expression: "function" }),

  string: (node) => (node.type === "interpreted_string_literal" || node.type === "raw_string_literal" ? { text: node.text.slice(1, -1) } : null),

  declare: (node, level, path) => (level === "top" ? topDecl(node, path) : []),

  isDeclName: (parent, field) => field === "name" && DECL_PARENTS.test(parent),

  special: (node) => (node.type === "type_identifier" ? "type" : null),

  imports: importBindings,

  targets(spec, _from, { dirs }) {
    const matches = [...dirs.keys()].filter((dir) => dir !== "." && (spec === dir || spec.endsWith(`/${dir}`)));
    const best = matches.sort((a, b) => b.length - a.length)[0];
    return best ? dirs.get(best).filter((p) => !p.endsWith("_test.go")) : [];
  },

  scopeFiles: (file, { dirs }) => dirs.get(posix.dirname(file)),
};

import go from "./langs/go.mjs";
import java from "./langs/java.mjs";
import kotlin from "./langs/kotlin.mjs";
import python from "./langs/python.mjs";
import typescript from "./langs/typescript.mjs";

/** Supported languages: file extensions, the grammar package and WASM file, and the adapter. */
export const LANGS = [
  { name: "typescript", code: "ts", exts: [".ts", ".mts", ".cts"], pkg: "tree-sitter-typescript", wasm: "tree-sitter-typescript.wasm", adapter: typescript },
  { name: "tsx", code: "ts", exts: [".tsx"], pkg: "tree-sitter-typescript", wasm: "tree-sitter-tsx.wasm", adapter: typescript },
  { name: "javascript", code: "js", exts: [".js", ".jsx", ".mjs", ".cjs"], pkg: "tree-sitter-javascript", wasm: "tree-sitter-javascript.wasm", adapter: typescript },
  { name: "python", code: "py", exts: [".py"], pkg: "tree-sitter-python", wasm: "tree-sitter-python.wasm", adapter: python },
  { name: "go", code: "go", exts: [".go"], pkg: "tree-sitter-go", wasm: "tree-sitter-go.wasm", adapter: go },
  { name: "kotlin", code: "kt", exts: [".kt"], pkg: "@tree-sitter-grammars/tree-sitter-kotlin", wasm: "tree-sitter-kotlin.wasm", adapter: kotlin },
  { name: "java", code: "java", exts: [".java"], pkg: "tree-sitter-java", wasm: "tree-sitter-java.wasm", adapter: java },
];

import typescript from "./langs/typescript.mjs";

/** Supported languages: file extensions, the grammar package and WASM file, and the adapter. */
export const LANGS = [
  { name: "typescript", code: "ts", exts: [".ts", ".mts", ".cts"], pkg: "tree-sitter-typescript", wasm: "tree-sitter-typescript.wasm", adapter: typescript },
  { name: "tsx", code: "ts", exts: [".tsx"], pkg: "tree-sitter-typescript", wasm: "tree-sitter-tsx.wasm", adapter: typescript },
  { name: "javascript", code: "js", exts: [".js", ".jsx", ".mjs", ".cjs"], pkg: "tree-sitter-javascript", wasm: "tree-sitter-javascript.wasm", adapter: typescript },
];

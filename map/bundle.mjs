// Builds skills/stalecut/map/: the launcher, the bundled program, the WASM files and SHA256SUMS.
// Usage: node bundle.mjs            write the folder
//        node bundle.mjs --check    fail if the committed folder differs from a fresh build
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LANGS } from "./src/langs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const committed = join(here, "..", "skills", "stalecut", "map");
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const listAll = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replaceAll("\\", "/")).sort();

// The program reads only these two fields. Without this, a bump of a test tool would change the bundle.
const packageFields = {
  name: "package-fields",
  setup: ({ onLoad }) => onLoad({ filter: /package\.json$/ }, ({ path }) => {
    if (path !== join(here, "package.json")) return undefined;
    const { version, dependencies } = JSON.parse(readFileSync(path, "utf8"));
    return { contents: JSON.stringify({ version, dependencies }), loader: "json" };
  }),
};

async function make(out) {
  mkdirSync(join(out, "wasm"), { recursive: true });
  await build({
    absWorkingDir: here, entryPoints: ["src/cli.mjs"], bundle: true, platform: "node", format: "esm", target: "node22",
    outfile: join(out, "stalecut-map.core.mjs"), legalComments: "none", logLevel: "warning", plugins: [packageFields],
    // yaml's Node build is CommonJS and requires Node built-ins by name.
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  });
  writeFileSync(join(out, "stalecut-map.mjs"), readFileSync(join(here, "launcher.mjs"), "utf8").replace(/\r\n/g, "\n"));
  copyFileSync(join(here, "node_modules/web-tree-sitter/web-tree-sitter.wasm"), join(out, "wasm/web-tree-sitter.wasm"));
  for (const { pkg, wasm } of LANGS) copyFileSync(join(here, "node_modules", pkg, wasm), join(out, "wasm", wasm));
  const files = listAll(out).filter((f) => f !== "stalecut-map.mjs");
  writeFileSync(join(out, "SHA256SUMS"), files.map((f) => `${sha256(join(out, f))}  ${f}`).join("\n") + "\n");
}

if (process.argv.includes("--check")) {
  const fresh = mkdtempSync(join(tmpdir(), "stalecut-map-"));
  try {
    await make(fresh);
    const same = JSON.stringify(listAll(fresh)) === JSON.stringify(listAll(committed)) && listAll(fresh).every((f) => sha256(join(fresh, f)) === sha256(join(committed, f)));
    if (!same) {
      console.error("skills/stalecut/map differs from a fresh build. Run `npm run bundle` in map/ and commit the result.");
      process.exitCode = 1;
    }
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
} else {
  rmSync(committed, { recursive: true, force: true });
  await make(committed);
}

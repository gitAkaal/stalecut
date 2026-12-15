import { posix } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { parse as parseToml } from "smol-toml";
import { XML_OPTIONS } from "./hidden/config.mjs";

/**
 * Readers for build files. Each takes the file text and its folder and returns
 * `{ name, deps }`: the module's own name (or undefined) and what it depends on, as `{ name }` (a package or
 * artifact name) or `{ path }` (a folder, relative to the project root). Text is untrusted: it is only parsed, never run.
 */
const pom = new XMLParser({ ...XML_OPTIONS, preserveOrder: false, isArray: (tag) => tag === "dependency" });
const GRADLE_PROJECT = /project\(\s*(?:path\s*=\s*)?["']:([\w:.-]+)["']/g;
const GO_REQUIRE = /^[ \t]*(?:require[ \t]+)?([^\s()]+)[ \t]+v[\w.+-]+/gm;
const GO_REPLACE = /^[ \t]*(?:replace[ \t]+)?[^\s()]+(?:[ \t]+v[\w.+-]+)?[ \t]*=>[ \t]*(\.{1,2}\/?[^\s]*)/gm;
const NPM_DEPS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const plain = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const text = (value) => (typeof value === "string" ? value : undefined);
const pythonName = (value) => value.toLowerCase().replace(/[-_.]+/g, "-");

function npm(source) {
  const pkg = plain(JSON.parse(source));
  return { name: text(pkg.name), deps: NPM_DEPS.flatMap((key) => Object.keys(plain(pkg[key]))).map((name) => ({ name })) };
}

function gradle(source) {
  return { name: undefined, deps: [...source.matchAll(GRADLE_PROJECT)].map((m) => ({ path: m[1].replaceAll(":", "/") })) };
}

function maven(source) {
  const project = plain(pom.parse(source).project);
  const deps = plain(project.dependencies).dependency ?? [];
  return { name: text(project.artifactId), deps: deps.map((d) => text(plain(d).artifactId)).filter(Boolean).map((name) => ({ name })) };
}

function go(source, dir) {
  const name = /^module\s+(\S+)/m.exec(source)?.[1];
  const required = [...source.matchAll(GO_REQUIRE)].map((m) => ({ name: m[1] }));
  const replaced = [...source.matchAll(GO_REPLACE)].map((m) => ({ path: posix.join(dir, m[1]) }));
  return { name, deps: [...required, ...replaced] };
}

function python(source) {
  const doc = plain(parseToml(source));
  const poetry = plain(plain(doc.tool).poetry);
  const listed = [...(Array.isArray(plain(doc.project).dependencies) ? doc.project.dependencies : [])]
    .map((d) => /^[A-Za-z0-9_.-]+/.exec(String(d))?.[0]).filter(Boolean);
  const names = [...listed, ...Object.keys(plain(poetry.dependencies))];
  return { name: text(plain(doc.project).name) ?? text(poetry.name), deps: names.map((name) => ({ name })) };
}

/** Build file name -> { build, read, key }. `key` normalises package names so deps and modules compare equal. */
export const BUILD_FILES = {
  "package.json": { build: "npm", read: npm, key: (n) => n },
  "build.gradle": { build: "gradle", read: gradle, key: (n) => n },
  "build.gradle.kts": { build: "gradle", read: gradle, key: (n) => n },
  "pom.xml": { build: "maven", read: maven, key: (n) => n },
  "go.mod": { build: "go", read: go, key: (n) => n },
  "pyproject.toml": { build: "python", read: python, key: pythonName },
};

/** The build files `listFiles` should also return. */
export const isBuildFile = (path) => Object.hasOwn(BUILD_FILES, posix.basename(path));

const ARCHIVE = /\.(jar|zip|war)$/;
const VERSION = /-\d[\w.]*$/;

/**
 * jdeps names archives (`core-1.2.jar`) or packages (`com.acme.core`). An archive names the module whose folder
 * or artifact has that name; a package names the module of the files in that package folder.
 * @returns {string | undefined} a module id
 */
export function moduleOfNode(node, files, modules) {
  if (ARCHIVE.test(node)) {
    const base = node.replace(/^.*[\\/]/, "").replace(ARCHIVE, "").replace(VERSION, "");
    return modules.find((m) => m.id.endsWith(`:${base}`) || m.id.endsWith(`/${base}`))?.id;
  }
  const folder = node.replaceAll(".", "/");
  const owners = new Set(files.filter((f) => f.path.startsWith(`${folder}/`) || f.path.includes(`/${folder}/`)).map((f) => f.module));
  return owners.size === 1 ? [...owners][0] ?? undefined : undefined;
}

/** Adds jdeps edges between modules as deps the build files and imports did not show; `source` becomes `jdeps` for them. */
export function addJdepsEdges(modules, edges, files) {
  const found = new Map(modules.map((m) => [m.id, { ...m, deps: [...m.deps] }]));
  for (const { from, to } of edges) {
    const a = moduleOfNode(from, files, modules);
    const b = moduleOfNode(to, files, modules);
    if (!a || !b || a === b || found.get(a).deps.includes(b)) continue;
    found.get(a).deps.push(b);
    found.get(a).source = "jdeps";
  }
  return [...found.values()].map((m) => ({ ...m, deps: m.deps.sort() }));
}

/**
 * Reads the module graph: strongly connected groups (cycles) and leaf modules, and draws it as Mermaid.
 * A module depends on its `deps`. A leaf is a module nothing depends on, so cleaning it cannot break another module.
 */
const LABEL_OUT = /[^\w./:@ -]/g;

/** @returns {{cycles: string[][], leaves: string[]}} cycles are groups of 2+ modules that depend on each other. */
export function analyseModules(modules) {
  const deps = new Map(modules.map((m) => [m.id, m.deps]));
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];
  const visit = (id) => {
    index.set(id, index.size);
    low.set(id, index.get(id));
    stack.push(id);
    onStack.add(id);
    for (const next of deps.get(id) ?? []) {
      if (!index.has(next)) visit(next);
      if (onStack.has(next)) low.set(id, Math.min(low.get(id), low.get(next)));
    }
    if (low.get(id) !== index.get(id)) return;
    const group = [];
    do group.push(stack.pop()); while (group.at(-1) !== id);
    group.forEach((g) => onStack.delete(g));
    if (group.length > 1) cycles.push(group.sort());
  };
  for (const id of deps.keys()) if (!index.has(id)) visit(id);
  const needed = new Set(modules.flatMap((m) => m.deps));
  return { cycles: cycles.sort(), leaves: modules.filter((m) => !needed.has(m.id)).map((m) => m.id) };
}

/** Mermaid `flowchart LR`: an arrow means "depends on"; edges inside a cycle are red; leaf modules are green. */
export function mermaid(modules) {
  const { cycles, leaves } = analyseModules(modules);
  const names = new Map(modules.map((m, i) => [m.id, `m${i}`]));
  const together = (a, b) => cycles.some((c) => c.includes(a) && c.includes(b));
  const lines = ["flowchart LR", ...modules.map((m) => `  ${names.get(m.id)}["${m.id.replace(LABEL_OUT, "_")}${leaves.includes(m.id) ? " (leaf)" : ""}"]`)];
  const edges = modules.flatMap((m) => m.deps.filter((d) => names.has(d)).map((d) => [m.id, d]));
  lines.push(...edges.map(([from, to]) => `  ${names.get(from)} --> ${names.get(to)}`));
  const red = edges.flatMap(([from, to], i) => (together(from, to) ? [i] : []));
  lines.push("  classDef leaf fill:#e8f5e9,stroke:#2e7d32", "  classDef cycle stroke:#d00,stroke-width:3px");
  if (leaves.length) lines.push(`  class ${leaves.map((id) => names.get(id)).join(",")} leaf`);
  const inCycle = cycles.flat();
  if (inCycle.length) lines.push(`  class ${inCycle.map((id) => names.get(id)).join(",")} cycle`);
  return [...lines, ...red.map((i) => `  linkStyle ${i} stroke:#d00,stroke-width:3px`)].join("\n");
}

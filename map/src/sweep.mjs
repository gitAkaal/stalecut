import { existsSync } from "node:fs";
import { join } from "node:path";
import { readInput, writeStore } from "./inputs.mjs";
import { validSweep } from "./validate.mjs";

/**
 * The sweep's memory, `.stalecut/sweep-state.json`: what was decided about each symbol (`keep`, `delete` or `skip`)
 * and the SHA-256 of its file then. `cards --resume` leaves decided items out, unless their file has changed since,
 * so a sweep can stop and go on later (or in a new session) without carding the same items twice.
 */
const FILE = join(".stalecut", "sweep-state.json");
const DECISIONS = ["keep", "delete", "skip"];

/** The saved decisions as { symbol: { decision, sha256 } }; none when there is no state. */
export function readDecisions(root) {
  if (!existsSync(join(root, FILE))) return {};
  const state = JSON.parse(readInput(root, FILE).text);
  if (!validSweep(state)) throw new Error(`${FILE} is not a schema 1 sweep state. Delete it to start the sweep again.`);
  return state.decisions;
}

/** Adds decisions ({ keep: [ids], delete: [ids], skip: [ids] }) for symbols of the map; each remembers its file's hash. */
export function decide(decisions, map, choices) {
  const files = new Map(map.files.map((f) => [f.path, f.sha256]));
  const symbols = new Map(map.symbols.map((s) => [s.id, s]));
  for (const decision of DECISIONS) {
    for (const id of choices[decision] ?? []) {
      if (!symbols.has(id)) throw new Error(`No symbol ${id} in the map, so it cannot be marked ${decision}`);
      decisions[id] = { decision, sha256: files.get(symbols.get(id).file) };
    }
  }
  return decisions;
}

/** The ids to leave out of the queue: decided, and in a file that has not changed since. */
export function settled(decisions, map) {
  const files = new Map(map.files.map((f) => [f.path, f.sha256]));
  const symbols = new Map(map.symbols.map((s) => [s.id, s]));
  return new Set(Object.entries(decisions).filter(([id, d]) => symbols.has(id) && files.get(symbols.get(id).file) === d.sha256).map(([id]) => id));
}

/** Saves the decisions, dropping those of symbols that are gone (deleted, or renamed). */
export function writeDecisions(root, decisions, map) {
  const ids = new Set(map.symbols.map((s) => s.id));
  const kept = Object.fromEntries(Object.entries(decisions).filter(([id]) => ids.has(id)).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeStore(root, FILE, `${JSON.stringify({ schema: 1, decisions: kept }, null, 1)}\n`);
  return kept;
}

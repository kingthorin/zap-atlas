import { FileGraph, ModuleGraph } from "./data";
import { degrees, fileCycles, isTestPath } from "./file-graph";

export const LETTERS = ["A", "B", "C", "D", "E"] as const;
/** Fewer files than this get the numbers but no letters: one file moves a share too far. */
export const MIN_FILES = 5;
export type MetricKey = "cycles" | "coupling" | "unused";
/** The highest value that still earns A, B, C, and D (anything above is E), and the metric's weight in the overall grade. */
export const METRICS: { key: MetricKey; label: string; what: string; bands: string[]; max: number[]; weight: number }[] = [
  { key: "cycles", label: "Circular dependencies", what: "% of the add-on's files in a file cycle within the add-on", bands: ["0", "≤10", "≤20", "≤35", ">35"], max: [0, 10, 20, 35], weight: 2 },
  { key: "coupling", label: "Coupling", what: "Other add-ons it links to (core not counted)", bands: ["0-1", "2-3", "4-5", "6-8", "9+"], max: [1, 3, 5, 8], weight: 2 },
  { key: "unused", label: "Possibly dead code", what: "% of files that no other file refers to", bands: ["≤2", "≤7", "≤15", "≤25", ">25"], max: [2, 7, 15, 25], weight: 1 },
];

export interface Structure {
  files: number;
  cyclic: number[];          // files in a cycle
  unused: number[];          // files nothing refers to
  links: string[];           // module ids of the other add-ons it links to
  values: Record<MetricKey, number>;
  grades: Record<MetricKey, number> | null;   // index into LETTERS; null for a small add-on
  overall: number | null;
}

/** The inputs and grades for one add-on module, or null when it has no Java or Kotlin code outside tests. */
export function structureOf(g: FileGraph, mg: ModuleGraph, module: string, addonModules: Set<string>): Structure | null {
  const mod = g.modules.indexOf(module);
  const files = g.files.flatMap(([, p, symbols, m], i) => (mod >= 0 && m === mod && symbols > 0 && !isTestPath(p) && /\.(java|kt)$/.test(p) ? [i] : []));
  if (!files.length) return null;
  const own = new Set(files), { inc } = degrees(g);
  const cyclic = fileCycles(g, i => own.has(i)).flat();
  const unused = files.filter(i => inc[i] === 0);
  const links = new Set<string>();
  for (const [s, t, type] of mg.edges) {
    const to = mg.nodes[t];
    if (type !== "BUNDLES" && type !== "DISPATCHES_TO" && mg.nodes[s] === module && to !== module && addonModules.has(to)) links.add(to);
  }
  const values = { cycles: (100 * cyclic.length) / files.length, coupling: links.size, unused: (100 * unused.length) / files.length };
  let grades: Structure["grades"] = null, overall: number | null = null;
  if (files.length >= MIN_FILES) {
    const letter = (max: number[], v: number) => { const i = max.findIndex(m => v <= m); return i < 0 ? max.length : i; };
    grades = Object.fromEntries(METRICS.map(m => [m.key, letter(m.max, values[m.key])])) as Record<MetricKey, number>;
    const points = METRICS.reduce((sum, m) => sum + m.weight * (4 - grades![m.key]), 0) / METRICS.reduce((sum, m) => sum + m.weight, 0);
    overall = 4 - Math.round(points);
  }
  return { files: files.length, cyclic, unused, links: [...links].sort(), values, grades, overall };
}

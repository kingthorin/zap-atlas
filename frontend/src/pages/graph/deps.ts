import { ModuleGraph } from "../../lib/data";

export const TYPES = ["DEPENDS_ON", "OPTIONAL_DEPENDS_ON", "IMPORTS", "CALLS", "EXTENDS", "IMPLEMENTS", "USES_API", "REFERENCES", "BUNDLES"];
export const DEFAULT_TYPES = ["DEPENDS_ON", "OPTIONAL_DEPENDS_ON"];
export const SORTS: [string, string][] = [["depth", "Layers (dependencies first)"], ["name", "Name"], ["degree", "Most links"]];

/** A short name for a module: the add-on folder for zap-extensions, the repository for the others. */
export const labelOf = (id: string) => {
  const [, repo, ...rest] = id.split(":"), path = rest.join(":");
  if (repo === "zap-extensions") return path.replace(/^addOns\//, "");
  return repo === "zest" ? "zest (repo)" : repo;                              // the zest repository and the zest add-on would otherwise share a name
};
export const repoOf = (id: string) => id.split(":")[1];
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export interface Cell { count: number; by: Record<string, number> }

/** Strongly connected components (Tarjan): a component of two or more modules is a dependency cycle. */
export function components(n: number, out: number[][]): number[] {
  const index = Array<number>(n).fill(-1), low = Array<number>(n).fill(0), on = Array<boolean>(n).fill(false), comp = Array<number>(n).fill(-1);
  const stack: number[] = [];
  let i = 0, c = 0;
  const visit = (v: number) => {
    index[v] = low[v] = i++; stack.push(v); on[v] = true;
    for (const w of out[v]) {
      if (index[w] < 0) { visit(w); low[v] = Math.min(low[v], low[w]); }
      else if (on[w]) low[v] = Math.min(low[v], index[w]);
    }
    if (low[v] === index[v]) { let w: number; do { w = stack.pop()!; on[w] = false; comp[w] = c; } while (w !== v); c++; }
  };
  for (let v = 0; v < n; v++) if (index[v] < 0) visit(v);
  return comp;
}

/** The module graph reduced to the chosen link types: cells (source * n + target), strongly connected components, layers, and a display order. */
export function analyse(graph: ModuleGraph, types: Set<string>, sort: string, all: boolean) {
  const n = graph.nodes.length, cells = new Map<number, Cell>(), out: number[][] = Array.from({ length: n }, () => []);
  const total = Array<number>(n).fill(0);
  for (const [s, t, type, count] of graph.edges) {
    if (!types.has(type) || s === t) continue;
    const key = s * n + t, cell = cells.get(key) ?? { count: 0, by: {} };
    if (!cells.has(key)) { cells.set(key, cell); out[s].push(t); }
    cell.count += count; cell.by[type] = (cell.by[type] ?? 0) + count;
    total[s] += count; total[t] += count;
  }
  const comp = components(n, out), size = new Map<number, number>();
  for (const c of comp) size.set(c, (size.get(c) ?? 0) + 1);
  const cyclic = (v: number) => (size.get(comp[v]) ?? 0) > 1;
  const depth = new Map<number, number>();                                 // layers of the condensed graph: 0 for a component that depends on nothing else
  const layer = (c: number): number => {
    if (depth.has(c)) return depth.get(c)!;
    depth.set(c, 0);
    let d = 0;
    for (let v = 0; v < n; v++) if (comp[v] === c) for (const w of out[v]) if (comp[w] !== c) d = Math.max(d, layer(comp[w]) + 1);
    depth.set(c, d);
    return d;
  };
  const linked = (v: number) => total[v] > 0;
  const order = graph.nodes.map((_, v) => v).filter(v => all || linked(v));
  const byName = (a: number, b: number) => repoOf(graph.nodes[a]).localeCompare(repoOf(graph.nodes[b])) || labelOf(graph.nodes[a]).localeCompare(labelOf(graph.nodes[b]));
  if (sort === "name") order.sort(byName);
  else if (sort === "degree") order.sort((a, b) => total[b] - total[a] || byName(a, b));
  else order.sort((a, b) => layer(comp[a]) - layer(comp[b]) || comp[a] - comp[b] || byName(a, b));
  const cycles = [...size.entries()].filter(([, k]) => k > 1).map(([c]) => graph.nodes.map((_, v) => v).filter(v => comp[v] === c)).sort((a, b) => b.length - a.length);
  const max = Math.max(1, ...[...cells.values()].map(c => c.count));
  return { n, cells, order, cyclic, comp, cycles, max, total, hidden: graph.nodes.length - order.length, layerOf: (v: number) => layer(comp[v]) };
}

/** Link types, order and the checkbox for modules with no links, read from URL keys that start with `prefix`. */
export const typesFrom = (raw: string | null) => new Set((raw ?? DEFAULT_TYPES.join(",")).split(",").filter(t => TYPES.includes(t)));
export const typesParam = (list: string[]) => list.join(",") === DEFAULT_TYPES.join(",") ? "" : list.length ? list.join(",") : "none";

/** The code graph's repository colours, each with a text colour that reads on it (4.5:1). */
export const REPO_FILL: Record<string, [string, string]> = {
  zaproxy: ["#4389ff", "#0f172a"], "zap-extensions": ["#e08e00", "#0f172a"], "zap-core-help": ["#2f9e6f", "#0f172a"],
  "zap-hud": ["#8e5bd0", "#ffffff"], zest: ["#d94f70", "#0f172a"], "browser-extension": ["#14a3b8", "#0f172a"],
};
export const OTHER_FILL: [string, string] = ["#7e92a4", "#0f172a"];
export const fillOf = (repo: string) => REPO_FILL[repo] ?? OTHER_FILL;

/** Contributor mode: the graph with only the links between modules the person changed (`mine` is their commits per module). */
export const scopedGraph = (graph: ModuleGraph, mine: Map<string, number>): ModuleGraph =>
  ({ ...graph, edges: graph.edges.filter(([s, t]) => mine.has(graph.nodes[s]) && mine.has(graph.nodes[t])) });

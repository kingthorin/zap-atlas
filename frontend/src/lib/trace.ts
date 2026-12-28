import { CNode, CEdge, COL_GAP, CanvasModel, NODE_H, NODE_W, isTypeAt } from "./canvas";
import { CodeGraph } from "./data";
import { Index, Level, groupOf, labelOf } from "./explorer";

/**
 * Tracing on the Code explorer: a directed graph at one level (modules, packages, files, types, or members), and the few shortest
 * paths from A to B along "depends on" links. A breadth-first search over these arrays takes milliseconds (143,476 symbol links),
 * so it runs in the page.
 */
export interface TGraph { keys: string[]; at: Map<string, number>; out: Map<number, Map<number, { n: number; types: Map<string, number>; site?: number }>> }

const add = (g: TGraph, s: number, t: number, type: string, n: number, site = 0) => {
  if (s === t) return;
  const row = g.out.get(s) ?? g.out.set(s, new Map()).get(s)!;
  const l = row.get(t) ?? row.set(t, { n: 0, types: new Map() }).get(t)!;
  l.n += n; l.types.set(type, (l.types.get(type) ?? 0) + n);
  if (site && type === "CALLS" && (!l.site || site < l.site)) l.site = site;   // the first line in the caller that makes the call
};

/** Modules, packages, or files of the chosen repositories, with file links added up between them. */
export function groupGraph(ix: Index, level: Level, types: Set<string>, evidence: Set<string>, repos: Set<string>, keep: (file: number) => boolean): TGraph {
  const g: TGraph = { keys: [], at: new Map(), out: new Map() };
  const node = ix.g.files.map(([r], f) => {
    if (!repos.has(ix.g.repos[r]) || !keep(f)) return -1;
    const k = groupOf(ix, f, level);
    if (!g.at.has(k)) { g.at.set(k, g.keys.length); g.keys.push(k); }
    return g.at.get(k)!;
  });
  for (const [s, t, type, n, ev] of ix.g.edges) if (types.has(type) && evidence.has(ev) && node[s] >= 0 && node[t] >= 0) add(g, node[s], node[t], type, n);
  return g;
}

/** Symbols from the code graph: types (members counted with their type) or members. */
export function symbolGraph(cg: CodeGraph, types: Set<string>, evidence: Set<string>, asTypes: boolean): TGraph {
  const keys = cg.names.map((n, i) => `symbol:${cg.repos[cg.repo[i]]}:${n}`);
  const g: TGraph = { keys, at: new Map(keys.map((k, i) => [k, i])), out: new Map() };
  const typeIdx = new Set(cg.types.map((t, i) => (types.has(t) ? i : -1)).filter(i => i >= 0));
  const evIdx = new Set(cg.evidence.map((e, i) => (evidence.has(e) ? i : -1)).filter(i => i >= 0));
  const roll = (i: number) => (asTypes && cg.parent[i] >= 0 ? cg.parent[i] : i);
  const e = cg.edges;
  for (let k = 0; k < e.length; k += 5) if (typeIdx.has(e[k + 2]) && evIdx.has(e[k + 3])) add(g, roll(e[k]), roll(e[k + 1]), cg.types[e[k + 2]], e[k + 4], asTypes ? 0 : cg.site?.[k / 5] ?? 0);
  if (asTypes) for (let i = 0; i < keys.length; i++) if (!isTypeAt(cg, i)) g.at.delete(keys[i]);
  return g;
}

/** Up to `k` shortest paths from a to b (each a list of node numbers), or none within `maxSteps`. */
export function shortestPaths(g: TGraph, a: number, b: number, k = 3, maxSteps = 8): number[][] {
  const dist = new Map<number, number>([[a, 0]]), preds = new Map<number, number[]>();
  let front = [a];
  for (let d = 1; front.length && d <= maxSteps && !dist.has(b); d++) {
    const next: number[] = [];
    for (const v of front) for (const w of g.out.get(v)?.keys() ?? []) {
      if (!dist.has(w)) { dist.set(w, d); next.push(w); preds.set(w, [v]); }
      else if (dist.get(w) === d) preds.get(w)!.push(v);
    }
    front = next;
  }
  if (!dist.has(b) || a === b) return [];
  const out: number[][] = [];
  const walk = (v: number, tail: number[]) => {
    if (out.length >= k) return;
    if (v === a) { out.push([a, ...tail]); return; }
    for (const p of preds.get(v) ?? []) walk(p, [v, ...tail]);
  };
  walk(b, []);
  return out;
}

/** Draws paths as columns, one per step; a node on several paths at the same step is drawn once. */
export function pathModel(g: TGraph, paths: number[][], subOf: (key: string) => string, filesOf: (key: string) => number[]): CanvasModel {
  const COL = NODE_W + COL_GAP, ROW = NODE_H + 14, PAD = 28;
  const nodes: CNode[] = [], at = new Map<string, number>(), rows: number[] = [];
  const edges: CEdge[] = [], seen = new Set<string>();
  for (const p of paths) p.forEach((v, step) => {
    const id = `${step}:${v}`;
    if (!at.has(id)) {
      const row = rows[step] ?? 0; rows[step] = row + 1;
      const key = g.keys[v];
      at.set(id, nodes.length);
      nodes.push({ key, label: labelOf(key), sub: subOf(key), files: filesOf(key), weight: 0, x: PAD + step * COL, y: PAD + row * ROW, centre: step === 0 });
    }
    if (step > 0) {
      const s = at.get(`${step - 1}:${p[step - 1]}`)!, t = at.get(id)!, e = `${s},${t}`;
      if (!seen.has(e)) { seen.add(e); const l = g.out.get(p[step - 1])!.get(v)!; edges.push({ s, t, n: l.n, types: l.types, back: false }); }
    }
  });
  const cols = Math.max(1, ...paths.map(p => p.length)), maxRows = Math.max(1, ...rows);
  return { nodes, edges, hidden: 0, width: cols * NODE_W + (cols - 1) * COL_GAP + 2 * PAD, height: maxRows * ROW - 14 + 2 * PAD };
}

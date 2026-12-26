import { CodeGraph } from "./data";
import { Index, LAYERS, Level, Neighbours, Sel, filesIn, groupOf, labelOf, parseSel } from "./explorer";
import { isTestPath } from "./file-graph";

/**
 * The Code explorer's drawn canvas: nodes placed in columns, links between them added up.
 *
 * Levels: the selection's children (repositories, modules, packages, files, types, or a type's members) with the links between them,
 * laid out so that links run left to right where they can (a dependency sits to the right of what uses it); a link that points back
 * is part of a cycle and is drawn dashed.
 * Focus: the selection in the centre, what depends on it on the left, and what it depends on on the right.
 */
export interface CNode { key: string; label: string; sub: string; files: number[]; weight: number; x: number; y: number; centre?: boolean }
export interface CEdge { s: number; t: number; n: number; types: Map<string, number>; back: boolean }
export interface CanvasModel { nodes: CNode[]; edges: CEdge[]; hidden: number; width: number; height: number; note?: string }

export const NODE_W = 210, NODE_H = 44;
export const COL_GAP = 80, ROW_GAP = 14, PAD = 28, MAX_ROWS = 14;

export const layerOf = (type: string): string => LAYERS.find(l => (l.types as readonly string[]).includes(type))?.id ?? "imports";
export const dominant = (types: Map<string, number>): string => [...types].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
const below: Partial<Record<Level, Level>> = { all: "repo", repo: "module", module: "pkg", pkg: "file" };

interface Raw { key: string; label: string; sub: string; files: number[] }

/** Levels for repositories, modules, and packages: their children, with file links added up between them. */
export function levelsOfFiles(ix: Index, sel: Sel, types: Set<string>, evidence: Set<string>, repos: Set<string>, tests: boolean, cap: number): CanvasModel {
  const next = below[sel.level]!;
  const g = ix.g;
  const kids = new Map<string, Raw>();
  const groupOfFile = new Map<number, string>();
  for (const f of filesIn(ix, sel, repos)) {
    if (!tests && isTestPath(g.files[f][1])) continue;
    const key = groupOf(ix, f, next);
    groupOfFile.set(f, key);
    const k = kids.get(key) ?? kids.set(key, { key, label: labelOf(key), sub: "", files: [] }).get(key)!;
    k.files.push(f);
  }
  const pairs = new Map<string, { a: string; b: string; n: number; types: Map<string, number> }>();
  for (const [s, t, type, n, ev] of g.edges) {
    if (!types.has(type) || !evidence.has(ev)) continue;
    const a = groupOfFile.get(s), b = groupOfFile.get(t);
    if (a === undefined || b === undefined || a === b) continue;
    const id = `${a}\u0000${b}`;
    const p = pairs.get(id) ?? pairs.set(id, { a, b, n: 0, types: new Map() }).get(id)!;
    p.n += n; p.types.set(type, (p.types.get(type) ?? 0) + n);
  }
  for (const k of kids.values()) k.sub = next === "file" ? "" : `${k.files.length} ${k.files.length === 1 ? "file" : "files"}`;
  // Packages that share a start are named by what follows it ("gspm.internal" in org.zaproxy.addon.commonlib).
  let note: string | undefined;
  const dotted = [...kids.values()].filter(k => /^[\w$]+(\.[\w$]+)+$/.test(k.label));
  if (next === "pkg" && dotted.length > 1) {
    let prefix = dotted[0].label.split(".");
    for (const k of dotted) { const p = k.label.split("."); let i = 0; while (i < prefix.length && i < p.length && prefix[i] === p[i]) i++; prefix = prefix.slice(0, i); }
    if (prefix.length > 1) {
      const head = prefix.join(".");
      for (const k of dotted) k.label = k.label === head ? prefix[prefix.length - 1] : k.label.slice(head.length + 1);
      note = `Packages are named after ${head}.`;
    }
  }
  const built = build([...kids.values()], [...pairs.values()], cap);
  return { ...built, note: note ?? built.note };
}

/** The code graph's symbols for each file, built once per code graph. */
export function symbolsByFile(cg: CodeGraph): Map<number, number[]> {
  const m = new Map<number, number[]>();
  cg.file.forEach((f, i) => (m.get(f) ?? m.set(f, []).get(f)!).push(i));
  return m;
}
const TYPE_KINDS = new Set(["class", "interface", "enum", "record", "annotation_type"]);
export const isTypeAt = (cg: CodeGraph, i: number) => cg.parent[i] === -1 && TYPE_KINDS.has(cg.kinds[cg.kind[i]]);
const symKey = (cg: CodeGraph, i: number) => `symbol:${cg.repos[cg.repo[i]]}:${cg.names[i]}`;
const memberLabel = (cg: CodeGraph, i: number) => { const n = cg.names[i]; const h = n.indexOf("#"); return h >= 0 ? n.slice(h + 1) : labelOf(symKey(cg, i)); };

/** Levels for a file (its types; a file with one type opens to its members) or a type (its members), with symbol links between them. */
export function levelsOfSymbols(cg: CodeGraph, byFile: Map<number, number[]>, sel: Sel, at: number | undefined, fileIdx: number, types: Set<string>, evidence: Set<string>, cap: number): CanvasModel | null {
  let nodes: number[], note: string | undefined;
  if (sel.level === "file") {
    const own = byFile.get(fileIdx) ?? [];
    nodes = own.filter(i => isTypeAt(cg, i));
    if (nodes.length === 1) { note = `One type, ${labelOf(symKey(cg, nodes[0]))}: showing its members.`; nodes = own.filter(i => cg.parent[i] === nodes[0]); }
  } else {
    if (at === undefined || !isTypeAt(cg, at)) return null;
    nodes = (byFile.get(cg.file[at]) ?? []).filter(i => cg.parent[i] === at);
  }
  if (!nodes.length) return null;
  const pos = new Map(nodes.map((i, k) => [i, k]));
  const nodeOf = (i: number) => pos.get(i) ?? pos.get(cg.parent[i]);
  const typeIdx = new Set(cg.types.map((t, i) => (types.has(t) ? i : -1)).filter(i => i >= 0));
  const evIdx = new Set(cg.evidence.map((e, i) => (evidence.has(e) ? i : -1)).filter(i => i >= 0));
  const pairs = new Map<string, { a: string; b: string; n: number; types: Map<string, number> }>();
  const e = cg.edges;
  for (let k = 0; k < e.length; k += 5) {
    if (!typeIdx.has(e[k + 2]) || !evIdx.has(e[k + 3])) continue;
    const a = nodeOf(e[k]), b = nodeOf(e[k + 1]);
    if (a === undefined || b === undefined || a === b) continue;
    const ka = symKey(cg, nodes[a]), kb = symKey(cg, nodes[b]), id = `${ka}\u0000${kb}`, type = cg.types[e[k + 2]];
    const p = pairs.get(id) ?? pairs.set(id, { a: ka, b: kb, n: 0, types: new Map() }).get(id)!;
    p.n += e[k + 4]; p.types.set(type, (p.types.get(type) ?? 0) + e[k + 4]);
  }
  const raw = nodes.map(i => ({ key: symKey(cg, i), label: sel.level === "file" && !note ? labelOf(symKey(cg, i)) : memberLabel(cg, i), sub: cg.kinds[cg.kind[i]], files: [cg.file[i]] }));
  const built = build(raw, [...pairs.values()], cap);
  return { ...built, note: note ?? built.note };
}

/** Focus: the selection in the centre with the busiest links on each side. */
export function focusModel(centre: Raw, nb: Neighbours, filesOf: (key: string) => number[], subOf: (key: string) => string, cap: number): CanvasModel {
  const inc = nb.inc.slice(0, cap), out = nb.out.slice(0, cap);
  const height = Math.max(inc.length, out.length, 1) * (NODE_H + ROW_GAP) - ROW_GAP + 2 * PAD;
  const column = (n: number, i: number) => PAD + (height - 2 * PAD - (n * (NODE_H + ROW_GAP) - ROW_GAP)) / 2 + i * (NODE_H + ROW_GAP);
  const nodes: CNode[] = [{ ...centre, weight: 0, x: PAD + NODE_W + COL_GAP, y: (height - NODE_H) / 2, centre: true }];
  const edges: CEdge[] = [];
  inc.forEach((l, i) => { nodes.push({ key: l.key, label: labelOf(l.key), sub: subOf(l.key), files: filesOf(l.key), weight: l.n, x: PAD, y: column(inc.length, i) }); edges.push({ s: nodes.length - 1, t: 0, n: l.n, types: l.types, back: false }); });
  out.forEach((l, i) => { nodes.push({ key: l.key, label: labelOf(l.key), sub: subOf(l.key), files: filesOf(l.key), weight: l.n, x: PAD + 2 * (NODE_W + COL_GAP), y: column(out.length, i) }); edges.push({ s: 0, t: nodes.length - 1, n: l.n, types: l.types, back: false }); });
  return { nodes, edges, hidden: nb.inc.length - inc.length + nb.out.length - out.length, width: 3 * NODE_W + 2 * COL_GAP + 2 * PAD, height };
}

/** Which column a repository goes in at the top level: 0 is the original software. */
export const GENERATION: Record<string, number> = { zaproxy: 0, "zap-extensions": 1, "zap-hud": 1, zest: 2, "browser-extension": 2 };

/** Keeps the `cap` busiest nodes, then places them in columns by dependency order. */
function build(raw: Raw[], pairs: { a: string; b: string; n: number; types: Map<string, number> }[], cap: number): CanvasModel {
  const weight = new Map<string, number>();
  for (const p of pairs) { weight.set(p.a, (weight.get(p.a) ?? 0) + p.n); weight.set(p.b, (weight.get(p.b) ?? 0) + p.n); }
  const ranked = [...raw].sort((x, y) => (weight.get(y.key) ?? 0) - (weight.get(x.key) ?? 0) || y.files.length - x.files.length || x.label.localeCompare(y.label));
  const kept = ranked.slice(0, cap);
  const at = new Map(kept.map((r, i) => [r.key, i]));
  const edges: CEdge[] = [];
  for (const p of pairs) { const s = at.get(p.a), t = at.get(p.b); if (s !== undefined && t !== undefined) edges.push({ s, t, n: p.n, types: p.types, back: false }); }
  // Repositories sit by generation, not by dependency: the core on the left, then what grew from it, so links run back toward the core.
  const gen = kept.map(r => (r.key.startsWith("repo:") ? GENERATION[r.key.slice(5)] ?? 2 : -1));
  const byGen = gen.length > 0 && gen.every(g => g >= 0);
  const place = byGen ? gen.map((g, i) => ({ col: g, row: gen.slice(0, i).filter(x => x === g).length })) : layered(kept.length, edges);
  const cols = Math.max(1, ...place.map(p => p.col + 1)), rows = Math.max(1, ...place.map(p => p.row + 1));
  const nodes: CNode[] = kept.map((r, i) => ({ ...r, weight: weight.get(r.key) ?? 0, x: PAD + place[i].col * (NODE_W + COL_GAP), y: PAD + place[i].row * (NODE_H + ROW_GAP) }));
  for (const e of edges) e.back = !byGen && place[e.t].col <= place[e.s].col;
  return { nodes, edges, hidden: raw.length - kept.length, note: byGen ? "Repositories are placed by generation: the core on the left, then the add-ons and the HUD, then Zest and the browser extension. Arrows point at what is used." : undefined, width: cols * NODE_W + (cols - 1) * COL_GAP + 2 * PAD, height: rows * NODE_H + (rows - 1) * ROW_GAP + 2 * PAD };
}

/** Column by longest path from the nodes nothing uses (cycles broken where a depth-first walk meets them), rows ordered by neighbours. */
export function layered(n: number, edges: { s: number; t: number; n: number }[]): { col: number; row: number }[] {
  const out: number[][] = Array.from({ length: n }, () => []), inc: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) { out[e.s].push(e.t); inc[e.t].push(e.s); }
  // Depth-first order; an edge to a node still on the stack is a back edge and is left out of the ranking.
  const state = new Uint8Array(n), back = new Set<string>(), order: number[] = [];
  for (let root = 0; root < n; root++) {
    if (state[root]) continue;
    const stack: [number, number][] = [[root, 0]]; state[root] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1], [v, i] = top;
      if (i < out[v].length) {
        top[1]++;
        const w = out[v][i];
        if (state[w] === 1) back.add(`${v},${w}`); else if (!state[w]) { state[w] = 1; stack.push([w, 0]); }
      } else { state[v] = 2; order.push(v); stack.pop(); }
    }
  }
  const rank = new Array(n).fill(0);
  for (const v of order.reverse()) for (const w of out[v]) if (!back.has(`${v},${w}`)) rank[w] = Math.max(rank[w], rank[v] + 1);
  // Nodes with no links at all go in a column of their own at the end.
  const linked = new Set(edges.flatMap(e => [e.s, e.t]));
  const maxRank = Math.max(0, ...[...linked].map(v => rank[v]));
  for (let v = 0; v < n; v++) if (!linked.has(v)) rank[v] = linked.size ? maxRank + 1 : 0;
  // A tall column wraps into several.
  const byRank = new Map<number, number[]>();
  for (let v = 0; v < n; v++) (byRank.get(rank[v]) ?? byRank.set(rank[v], []).get(rank[v])!).push(v);
  const ranks = [...byRank.keys()].sort((a, b) => a - b);
  const row = new Array(n).fill(0), col = new Array(n).fill(0);
  const orderCol = (vs: number[]) => vs.forEach((v, i) => (row[v] = i));
  ranks.forEach(r => orderCol(byRank.get(r)!));
  for (let pass = 0; pass < 3; pass++) {
    for (const r of ranks) {
      const vs = byRank.get(r)!;
      const bary = (v: number) => { const ns = [...inc[v], ...out[v]]; return ns.length ? ns.reduce((s, w) => s + row[w], 0) / ns.length : row[v]; };
      orderCol(vs.sort((a, b) => bary(a) - bary(b)));
    }
  }
  let c = 0;
  for (const r of ranks) {
    const vs = byRank.get(r)!.sort((a, b) => row[a] - row[b]);
    for (let i = 0; i < vs.length; i++) { col[vs[i]] = c + Math.floor(i / MAX_ROWS); row[vs[i]] = i % MAX_ROWS; }
    c += Math.ceil(vs.length / MAX_ROWS);
  }
  return Array.from({ length: n }, (_, v) => ({ col: col[v], row: row[v] }));
}

/** A selection's files, for colouring a node by churn, blast radius, or owner. */
export function filesOfKey(ix: Index, cg: CodeGraph | null, cgIndex: Map<string, number> | null, key: string): number[] {
  const s = parseSel(key);
  if (s.level === "symbol") { const i = cgIndex?.get(key); return cg && i !== undefined ? [cg.file[i]] : []; }
  return filesIn(ix, s, new Set(ix.g.repos));
}

/** How many files reach each node's files by following "depended on by" links, any number of steps. */
export function blastSizes(ix: Index, nodes: CNode[], evidence: Set<string>): number[] {
  const into = new Map<number, number[]>();
  for (const [s, t, , , ev] of ix.g.edges) if (evidence.has(ev) && s !== t) (into.get(t) ?? into.set(t, []).get(t)!).push(s);
  return nodes.map(nd => {
    const seen = new Set(nd.files);
    let front = [...nd.files];
    while (front.length) { const next: number[] = []; for (const f of front) for (const s of into.get(f) ?? []) if (!seen.has(s)) { seen.add(s); next.push(s); } front = next; }
    return seen.size - nd.files.length;
  });
}

/**
 * Expand from a point: each Focus box whose key is in `exp` gets its own neighbours one column further out (what depends on it to the
 * left, what it depends on to the right), the busiest `cap` of them; a box already drawn on that side is linked instead of repeated.
 */
export function expandFocus(m: CanvasModel, exp: Set<string>, nbOf: (key: string) => Neighbours | null, filesOf: (key: string) => number[], subOf: (key: string) => string, cap = 6): CanvasModel {
  if (!exp.size || !m.nodes[0]?.centre) return m;
  const nodes = m.nodes.map(n => ({ ...n })), edges = [...m.edges];
  const cx = nodes[0].x, step = NODE_W + COL_GAP;
  const have = new Set(edges.map(e => `${e.s},${e.t}`));
  const bottom = new Map<number, number>();
  for (const n of nodes) bottom.set(n.x, Math.max(bottom.get(n.x) ?? PAD, n.y + NODE_H + ROW_GAP));
  const done = new Set<number>();
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    if (done.has(i) || !exp.has(n.key)) continue;
    done.add(i);
    const left = n.x < cx, nb = nbOf(n.key);
    if (!nb) continue;
    const x = n.x + (left ? -step : step);
    for (const l of (left ? nb.inc : nb.out).filter(l => l.key !== nodes[0].key).slice(0, cap)) {
      let j = nodes.findIndex(o => o.key === l.key && !o.centre && (left ? o.x < cx : o.x > cx));
      if (j < 0) {
        const y = bottom.get(x) ?? PAD;
        nodes.push({ key: l.key, label: labelOf(l.key), sub: subOf(l.key), files: filesOf(l.key), weight: l.n, x, y });
        bottom.set(x, y + NODE_H + ROW_GAP);
        j = nodes.length - 1;
      }
      const [s, t] = left ? [j, i] : [i, j];
      if (have.has(`${s},${t}`)) continue;
      have.add(`${s},${t}`);
      edges.push({ s, t, n: l.n, types: l.types, back: nodes[t].x <= nodes[s].x });
    }
  }
  const dx = PAD - Math.min(...nodes.map(n => n.x));
  for (const n of nodes) n.x += dx;
  return { ...m, nodes, edges, width: Math.max(...nodes.map(n => n.x)) + NODE_W + PAD, height: Math.max(m.height, Math.max(...nodes.map(n => n.y)) + NODE_H + PAD) };
}

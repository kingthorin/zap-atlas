import { FileGraph } from "./data";

/** Type flow links (accepts, returns, field of) only belong to the Code explorer; the file pages, blast radius, and cycles count the other links. */
export const isFlow = (type: string) => type === "ACCEPTS" || type === "RETURNS" || type === "FIELD_OF";

export interface Neighbour { file: number; n: number; types: Map<string, number> }
export interface FileLinks { out: Neighbour[]; inc: Neighbour[] }

/** A file's neighbours: the files it links to and the files that link to it, most links first. `evidence` keeps only edges of those levels. */
export function neighboursOf(g: FileGraph, file: number, evidence: Set<string>): FileLinks {
  const out = new Map<number, Neighbour>(), inc = new Map<number, Neighbour>();
  const add = (m: Map<number, Neighbour>, other: number, type: string, n: number) => {
    const x = m.get(other) ?? { file: other, n: 0, types: new Map() };
    x.n += n; x.types.set(type, (x.types.get(type) ?? 0) + n); m.set(other, x);
  };
  for (const [s, t, type, n, ev] of g.edges) {
    if (!evidence.has(ev) || isFlow(type)) continue;
    if (s === file) add(out, t, type, n);
    else if (t === file) add(inc, s, type, n);
  }
  const rank = (m: Map<number, Neighbour>) => [...m.values()].sort((a, b) => b.n - a.n);
  return { out: rank(out), inc: rank(inc) };
}

/** For every file, how many other files it links to and how many link to it. */
export function degrees(g: FileGraph): { out: Uint32Array; inc: Uint32Array } {
  const out = new Uint32Array(g.files.length), inc = new Uint32Array(g.files.length);
  const seen = new Set<number>();
  for (const [s, t, type] of g.edges) { if (isFlow(type)) continue; const k = s * g.files.length + t; if (seen.has(k)) continue; seen.add(k); out[s]++; inc[t]++; }
  return { out, inc };
}

export const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** "org/zaproxy/addon/commonlib/ui": the Java package part of a directory, or the directory itself when there is none. */
export const shortDir = (dir: string) => dir.replace(/^.*\/src\/(main|test)\/(java|kotlin|resources)\//, "$1: ").replace(/^.*\/src\//, "");

export const isTestPath = (path: string) => /\/src\/(test|integrationTest)\//.test(path) || /\/test\//.test(path);

/** Every file that would be reached by following "depended on by" links from `file`, with the number of steps it takes (1 = directly). */
export function blast(g: FileGraph, file: number, evidence: Set<string>): { levels: number[][] } {
  const into = new Map<number, number[]>();
  for (const [s, t, type, , ev] of g.edges) if (evidence.has(ev) && s !== t && !isFlow(type)) (into.get(t) ?? into.set(t, []).get(t)!).push(s);
  const seen = new Set<number>([file]), levels: number[][] = [];
  let front = [file];
  while (front.length) {
    const next: number[] = [];
    for (const f of front) for (const s of into.get(f) ?? []) if (!seen.has(s)) { seen.add(s); next.push(s); }
    if (next.length) levels.push(next);
    front = next;
  }
  return { levels };
}

/** Groups of two or more files that depend on each other, directly or through others (Tarjan, iterative), largest first.
 *  DISPATCHES_TO (a method to its overrides) is left out: the override already depends on what it overrides, so counting the way back would make every implementation a cycle. */
export function fileCycles(g: FileGraph, keep: (file: number) => boolean = () => true): number[][] {
  const adj: number[][] = g.files.map(() => []);
  for (const [s, t, type] of g.edges) if (s !== t && !isFlow(type) && type !== "DISPATCHES_TO" && keep(s) && keep(t)) adj[s].push(t);
  const n = g.files.length, index = new Int32Array(n).fill(-1), low = new Int32Array(n), on = new Uint8Array(n);
  const stack: number[] = [], out: number[][] = [];
  let counter = 0;
  for (let root = 0; root < n; root++) {
    if (index[root] >= 0) continue;
    const work: [number, number][] = [[root, 0]];
    index[root] = low[root] = counter++; stack.push(root); on[root] = 1;
    while (work.length) {
      const top = work[work.length - 1], [v] = top;
      if (top[1] < adj[v].length) {
        const w = adj[v][top[1]++];
        if (index[w] < 0) { index[w] = low[w] = counter++; stack.push(w); on[w] = 1; work.push([w, 0]); }
        else if (on[w]) low[v] = Math.min(low[v], index[w]);
      } else {
        work.pop();
        if (work.length) { const p = work[work.length - 1][0]; low[p] = Math.min(low[p], low[v]); }
        if (low[v] === index[v]) {
          const group: number[] = [];
          for (let w = -1; w !== v;) { w = stack.pop()!; on[w] = 0; group.push(w); }
          if (group.length > 1) out.push(group);
        }
      }
    }
  }
  return out.sort((a, b) => b.length - a.length);
}

/** "org.zaproxy.addon.commonlib": the Java package of a source file, or null when it is not under a source root. */
export function packageOf(path: string): string | null {
  const m = path.match(/(?:^|\/)src\/(?:main|test|integrationTest)\/(?:java|kotlin)\/(.*)\/[^/]+$/);
  return m ? m[1].replace(/\//g, ".") : null;
}

export interface Pkg { id: number; name: string; module: number; files: number[] }
export interface PackageGraph { pkgs: Pkg[]; of: Int32Array; links: Map<number, Map<number, number>> }
/** Packages of the main source (a package is its name within one module), which package each file belongs to (-1 for none), and package-to-package file link counts. */
export function packageGraph(g: FileGraph): PackageGraph {
  const key = new Map<string, number>(), pkgs: Pkg[] = [], of = new Int32Array(g.files.length).fill(-1);
  g.files.forEach(([, p, , mod], i) => {
    const name = packageOf(p);
    if (name === null || isTestPath(p)) return;
    const k = `${mod}\u0000${name}`;
    let id = key.get(k);
    if (id === undefined) { id = pkgs.length; key.set(k, id); pkgs.push({ id, name, module: mod, files: [] }); }
    pkgs[id].files.push(i); of[i] = id;
  });
  const seen = new Set<number>(), links = new Map<number, Map<number, number>>();
  for (const [s, t, type] of g.edges) {
    if (isFlow(type)) continue;
    const a = of[s], b = of[t];
    if (a < 0 || b < 0 || a === b) continue;
    const k = s * g.files.length + t;
    if (seen.has(k)) continue;
    seen.add(k);
    const row = links.get(a) ?? links.set(a, new Map()).get(a)!;
    row.set(b, (row.get(b) ?? 0) + 1);
  }
  return { pkgs, of, links };
}

import { FileGraph } from "./data";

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
    if (!evidence.has(ev)) continue;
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
  for (const [s, t] of g.edges) { const k = s * g.files.length + t; if (seen.has(k)) continue; seen.add(k); out[s]++; inc[t]++; }
  return { out, inc };
}

export const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** "org/zaproxy/addon/commonlib/ui": the Java package part of a directory, or the directory itself when there is none. */
export const shortDir = (dir: string) => dir.replace(/^.*\/src\/(main|test)\/(java|kotlin|resources)\//, "$1: ").replace(/^.*\/src\//, "");

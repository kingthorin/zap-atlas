import { CodeGraph, FileGraph } from "./data";
import { PackageGraph, dirOf, nameOf, packageOf } from "./file-graph";

/**
 * The Code explorer's model: one selection at a level (repository, module, package, file, symbol), its children (for the tree and
 * the Levels canvas), and its neighbours at the same level, with links added up from file links (or symbol links), filtered by layer.
 *
 * Selection keys are readable and go in the URL as `sel=`:
 *   repo:<repo>  module:<repo>:<module path>  pkg:<repo>:<module path>:<package>  file:<repo>:<path>  symbol:<repo>:<qualified name>
 * A file outside any module has the module path "" (shown as "Other files").
 */
const TYPE_KINDS = new Set(["class", "interface", "enum", "record", "annotation_type"]);
export type Level = "all" | "repo" | "module" | "pkg" | "file" | "symbol";
export interface Sel { level: Level; repo: string; module: string; pkg: string; path: string; symbol: string }

export function parseSel(key: string): Sel {
  const none: Sel = { level: "all", repo: "", module: "", pkg: "", path: "", symbol: "" };
  const [kind, ...rest] = key.split(":");
  const tail = rest.join(":");
  if (kind === "repo" && rest[0]) return { ...none, level: "repo", repo: rest[0] };
  if (kind === "module" && rest.length >= 2) return { ...none, level: "module", repo: rest[0], module: rest.slice(1).join(":") };
  if (kind === "pkg" && rest.length >= 3) return { ...none, level: "pkg", repo: rest[0], module: rest[1], pkg: rest.slice(2).join(":") };
  if (kind === "file" && rest.length >= 2) return { ...none, level: "file", repo: rest[0], path: tail.slice(rest[0].length + 1) };
  if (kind === "symbol" && rest.length >= 2) return { ...none, level: "symbol", repo: rest[0], symbol: key };
  return none;
}
export const selKey = {
  repo: (repo: string) => `repo:${repo}`,
  module: (repo: string, module: string) => `module:${repo}:${module}`,
  pkg: (repo: string, module: string, pkg: string) => `pkg:${repo}:${module}:${pkg}`,
  file: (repo: string, path: string) => `file:${repo}:${path}`,
};

/** Connection layers the canvas can switch on and off; each lists the link types it covers. Overrides: a method links to the methods that override it, so a call on it can be followed to the code that runs. Type flow: a method accepts or returns a type, a field holds one. */
export const LAYERS = [
  { id: "calls", label: "Calls and overrides", types: ["CALLS", "DISPATCHES_TO"], on: true },
  { id: "inherit", label: "Inheritance and API", types: ["EXTENDS", "IMPLEMENTS", "USES_API"], on: true },
  { id: "imports", label: "Imports and references", types: ["IMPORTS", "REFERENCES"], on: false },
  { id: "typeflow", label: "Type flow", types: ["ACCEPTS", "RETURNS", "FIELD_OF"], on: true },
] as const;
export type LayerId = (typeof LAYERS)[number]["id"];
export const DEFAULT_LAYERS = LAYERS.filter(l => l.on).map(l => l.id) as LayerId[];
export const typesOf = (layers: Iterable<string>) => new Set([...layers].flatMap(id => [...(LAYERS.find(l => l.id === id)?.types ?? [])]));

/** Files indexed for the explorer: which module path and package each belongs to, by repository. */
export interface Index { g: FileGraph; pk: PackageGraph; byKey: Map<string, number>; modulePath: string[]; packageName: (string | null)[] }
export function buildIndex(g: FileGraph, pk: PackageGraph): Index {
  const byKey = new Map<string, number>();
  g.files.forEach(([r, p], i) => byKey.set(`${g.repos[r]}\u0000${p}`, i));
  const modulePath = g.files.map(([, , , m]) => (m >= 0 ? g.modules[m].split(":").slice(2).join(":") : ""));
  return { g, pk, byKey, modulePath, packageName: g.files.map(([, p]) => packageOf(p)) };
}

/** The group a file belongs to at a level: the key of its repository, module, package, or the file itself. */
export function groupOf(ix: Index, file: number, level: Level): string {
  const [r, p] = ix.g.files[file], repo = ix.g.repos[r];
  if (level === "repo" || level === "all") return selKey.repo(repo);
  if (level === "module") return selKey.module(repo, ix.modulePath[file]);
  if (level === "pkg") return selKey.pkg(repo, ix.modulePath[file], ix.packageName[file] ?? dirLabel(p));
  return selKey.file(repo, p);
}
/** Files outside a Java source folder are grouped by their directory instead of a package. */
const dirLabel = (path: string) => `(${path.slice(0, Math.max(0, path.lastIndexOf("/"))) || "top"})`;

/** Files inside a selection (all of a repository's, a module's, a package's, or the one file). */
export function filesIn(ix: Index, sel: Sel, repos: Set<string>): number[] {
  const out: number[] = [];
  ix.g.files.forEach(([r, p], i) => {
    const repo = ix.g.repos[r];
    if (!repos.has(repo)) return;
    if (sel.level === "all") return out.push(i);
    if (repo !== sel.repo) return;
    if (sel.level === "repo") return out.push(i);
    if (ix.modulePath[i] !== sel.module && sel.level !== "file" && sel.level !== "symbol") return;
    if (sel.level === "module") return out.push(i);
    if (sel.level === "pkg") return (ix.packageName[i] ?? dirLabel(p)) === sel.pkg && out.push(i);
    if (sel.level === "file") return p === sel.path && out.push(i);
  });
  return out;
}

export interface Child { key: string; label: string; files: number }
/** The next level down: repositories, then modules, then packages, then files; files open to their symbols elsewhere (from the shards). */
export function childrenOf(ix: Index, sel: Sel, repos: Set<string>): Child[] {
  const next: Level = sel.level === "all" ? "repo" : sel.level === "repo" ? "module" : sel.level === "module" ? "pkg" : "file";
  if (sel.level === "file" || sel.level === "symbol") return [];
  const count = new Map<string, number>();
  for (const f of filesIn(ix, sel, repos)) { const k = groupOf(ix, f, next); count.set(k, (count.get(k) ?? 0) + 1); }
  return [...count].map(([key, files]) => ({ key, label: labelOf(key), files })).sort((a, b) => a.label.localeCompare(b.label));
}

export function labelOf(key: string): string {
  const s = parseSel(key);
  if (s.level === "repo") return s.repo;
  if (s.level === "module") return s.module ? s.module.replace(/^addOns\//, "") : "Other files";
  if (s.level === "pkg") return s.pkg;
  if (s.level === "file") return nameOf(s.path);
  if (s.level === "symbol") return s.symbol.split(":").slice(2).join(":").split(".").pop() ?? s.symbol;
  return "All repositories";
}

export interface Link { key: string; n: number; types: Map<string, number> }
export interface Neighbours { out: Link[]; inc: Link[] }

/** Neighbours of a repository, module, package, or file at its own level: file links added up to that level, links inside the selection left out. */
export function neighboursAt(ix: Index, sel: Sel, types: Set<string>, evidence: Set<string>, repos: Set<string>): Neighbours {
  const level = sel.level === "all" ? "repo" : sel.level;
  const mine = new Set(filesIn(ix, sel, new Set(ix.g.repos)));
  const out = new Map<string, Link>(), inc = new Map<string, Link>();
  const add = (m: Map<string, Link>, key: string, type: string, n: number) => {
    const l = m.get(key) ?? { key, n: 0, types: new Map() };
    l.n += n; l.types.set(type, (l.types.get(type) ?? 0) + n); m.set(key, l);
  };
  for (const [s, t, type, n, ev] of ix.g.edges) {
    if (!types.has(type) || !evidence.has(ev)) continue;
    const a = mine.has(s), b = mine.has(t);
    if (a === b) continue;
    const other = a ? t : s;
    if (!repos.has(ix.g.repos[ix.g.files[other][0]])) continue;
    add(a ? out : inc, groupOf(ix, other, level), type, n);
  }
  const rank = (m: Map<string, Link>) => [...m.values()].sort((x, y) => y.n - x.n || x.key.localeCompare(y.key));
  return { out: rank(out), inc: rank(inc) };
}

/** Neighbours of one symbol from the code graph: the symbols it links to and that link to it, members counted with their type. */
export function symbolNeighbours(cg: CodeGraph, at: number, types: Set<string>, evidence: Set<string>): Neighbours {
  const typeIdx = new Set(cg.types.map((t, i) => (types.has(t) ? i : -1)).filter(i => i >= 0));
  const evIdx = new Set(cg.evidence.map((e, i) => (evidence.has(e) ? i : -1)).filter(i => i >= 0));
  const own = (i: number) => i === at || cg.parent[i] === at;
  const isType = cg.parent[at] === -1 && TYPE_KINDS.has(cg.kinds[cg.kind[at]]);
  const roll = (i: number) => (isType && cg.parent[i] >= 0 ? cg.parent[i] : i);     // a type's neighbours are types; a member's are members
  const out = new Map<string, Link>(), inc = new Map<string, Link>();
  const add = (m: Map<string, Link>, i: number, type: string, n: number) => {
    const key = `symbol:${cg.repos[cg.repo[i]]}:${cg.names[i]}`;
    const l = m.get(key) ?? { key, n: 0, types: new Map() };
    l.n += n; l.types.set(type, (l.types.get(type) ?? 0) + n); m.set(key, l);
  };
  const e = cg.edges;
  for (let k = 0; k < e.length; k += 5) {
    if (!typeIdx.has(e[k + 2]) || !evIdx.has(e[k + 3])) continue;
    const a = own(e[k]), b = own(e[k + 1]);
    if (a === b) continue;
    add(a ? out : inc, roll(a ? e[k + 1] : e[k]), cg.types[e[k + 2]], e[k + 4]);
  }
  const rank = (m: Map<string, Link>) => [...m.values()].sort((x, y) => y.n - x.n || x.key.localeCompare(y.key));
  return { out: rank(out), inc: rank(inc) };
}

/** Symbol id -> its number in the code graph. */
export function symbolIndex(cg: CodeGraph): Map<string, number> {
  const m = new Map<string, number>();
  cg.names.forEach((n, i) => m.set(`symbol:${cg.repos[cg.repo[i]]}:${n}`, i));
  return m;
}

/** Where an item lives, shown under its name: the repository and module, or the package of a symbol. */
export function contextOf(key: string): string {
  const s = parseSel(key);
  if (s.level === "module" || s.level === "pkg") return `${s.repo}${s.level === "pkg" ? `: ${labelOf(selKey.module(s.repo, s.module))}` : ""}`;
  if (s.level === "file") return `${s.repo}: ${dirOf(s.path).replace(/^.*\/src\/(main|test)\/java\//, "$1: ")}`;
  if (s.level === "symbol") { const q = s.symbol.split(":").slice(2).join(":"); return `${s.repo}: ${q.slice(0, q.lastIndexOf("."))}`; }
  return "";
}

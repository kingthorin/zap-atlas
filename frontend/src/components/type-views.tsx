import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Relationship, Symbol, loadShardIndex, loadSymbolShard } from "../lib/data";
import { idPath } from "../lib/routes";

const repoOf = (id: string) => id.split(":")[1] ?? "";
const nameOfId = (id: string) => id.split(":").slice(2).join(":");
/** "ExtensionAdaptor" or "ExtensionAdaptor#init": the class and member part of a qualified id. */
const shortId = (id: string) => nameOfId(id).split(".").pop() ?? id;
const HIERARCHY = new Set(["EXTENDS", "IMPLEMENTS"]);
const USES = new Set(["CALLS", "USES_API", "EXTENDS", "IMPLEMENTS", "REFERENCES", "IMPORTS"]);

async function isKnown(id: string): Promise<boolean> {
  const ix = await loadShardIndex(repoOf(id)).catch(() => null);
  return !!ix && nameOfId(id) in ix.s;
}
const shardOf = (id: string) => loadSymbolShard(repoOf(id), id).catch(() => null);
const unique = <T,>(rows: T[], key: (r: T) => string) => [...new Map(rows.map(r => [key(r), r])).values()];

interface Kid { id: string; note?: string }
/** One step of the type hierarchy from a type: the types it extends or implements (up), or the types that extend or implement it (down). */
async function hierarchyKids(id: string, dir: "up" | "down"): Promise<Kid[]> {
  const shard = await shardOf(id);
  if (!shard) return [];
  const rels = shard.rels.filter(r => HIERARCHY.has(r.type) && (dir === "up" ? r.source === id : r.target === id));
  return unique(rels.map(r => ({ id: dir === "up" ? r.target : r.source, note: r.type.toLowerCase() })), k => k.id).sort((a, b) => a.id.localeCompare(b.id));
}
/** One step of the call tree: what a method calls (callees) or what calls it (callers), with how many call sites. */
async function callKids(id: string, dir: "callees" | "callers"): Promise<Kid[]> {
  const shard = await shardOf(id);
  if (!shard) return [];
  const count = new Map<string, number>();
  for (const r of shard.rels) {
    if (r.type !== "CALLS") continue;
    if (dir === "callees" && r.source === id) count.set(r.target, (count.get(r.target) ?? 0) + 1);
    if (dir === "callers" && r.target === id) count.set(r.source, (count.get(r.source) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => ({ id: k, note: n > 1 ? `${n} calls` : undefined }));
}

const NODE_CAP = 300;
interface Budget { used: number }

function TreeNode({ id, note, load, ancestors, all, budget }: { id: string; note?: string; load: (id: string) => Promise<Kid[]>; ancestors: string[]; all: number; budget: Budget }) {
  const [known, setKnown] = useState<boolean | null>(null);
  const [kids, setKids] = useState<Kid[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const repeat = ancestors.includes(id);
  useEffect(() => { let live = true; isKnown(id).then(k => live && setKnown(k)); return () => { live = false; }; }, [id]);
  const expand = async () => {
    if (kids) return setOpen(true);
    setBusy(true);
    const k = await load(id).catch(() => []);
    setKids(k); setBusy(false); setOpen(true);
  };
  useEffect(() => {                                  // "Expand all levels": open every node, up to a cap
    if (all > 0 && known && !repeat && !open && !busy && budget.used < NODE_CAP) { budget.used++; expand(); }
  }, [all, known, kids]);
  const label = known
    ? <Link className="text-indigo-600 hover:underline break-all" to={`/symbol/${idPath(id)}`}>{shortId(id)}</Link>
    : <span className="text-slate-600 break-all" title={known === false ? "not declared in this dataset (a library or JDK type)" : undefined}>{shortId(id)}</span>;
  return (
    <li>
      <span className="flex items-start gap-1">
        <button type="button" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${shortId(id)}`} disabled={!known || repeat}
          className="w-4 shrink-0 text-slate-500 disabled:opacity-30" onClick={() => (open ? setOpen(false) : expand())}>{busy ? "…" : open ? "▾" : "▸"}</button>
        <span className="min-w-0">{label}{note && <span className="ml-2 text-xs text-slate-500">{note}</span>}{repeat && <span className="ml-2 text-xs text-slate-500">(already above)</span>}</span>
      </span>
      {open && kids && (
        kids.length === 0 ? <p className="ml-5 text-xs italic text-slate-500">None.</p> : (
          <ul className="ml-4 border-l border-slate-200 pl-2">
            {kids.map(k => <TreeNode key={k.id} id={k.id} note={k.note} load={load} ancestors={[...ancestors, id]} all={all} budget={budget} />)}
          </ul>
        )
      )}
    </li>
  );
}

/** A tree that loads one level at a time; "Expand all levels" opens everything it can reach, up to a cap. */
function LazyTree({ title, root, load, hint }: { title: string; root: string; load: (id: string) => Promise<Kid[]>; hint?: string }) {
  const [all, setAll] = useState(0);
  const budget = useRef<Budget>({ used: 0 });
  useEffect(() => { setAll(0); budget.current = { used: 0 }; }, [root, load]);
  return (
    <section aria-label={title} className="space-y-1 min-w-0">
      <div className="flex flex-wrap items-center gap-x-3"><h3 className="font-semibold">{title}</h3>
        <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => { budget.current = { used: 0 }; setAll(a => a + 1); }}>Expand all levels</button></div>
      {hint && <p className="text-xs text-slate-600">{hint}</p>}
      <ul className="text-sm font-mono"><TreeNode id={root} load={load} ancestors={[]} all={all} budget={budget.current} /></ul>
      {all > 0 && budget.current.used >= NODE_CAP && <p className="text-xs text-slate-500">Stopped opening after {NODE_CAP} nodes; open the rest by hand.</p>}
    </section>
  );
}

export function HierarchyTrees({ id }: { id: string }) {
  const up = useMemo(() => (x: string) => hierarchyKids(x, "up"), []);
  const down = useMemo(() => (x: string) => hierarchyKids(x, "down"), []);
  return (
    <section aria-label="Type hierarchy" className="space-y-2">
      <h2 className="text-lg font-semibold">Type hierarchy</h2>
      <p className="text-xs text-slate-600">Open a type to see the types it extends or implements, or the types that extend or implement it. Types from libraries and the JDK end the line.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <LazyTree title="Supertypes" root={id} load={up} />
        <LazyTree title="Subtypes" root={id} load={down} />
      </div>
    </section>
  );
}

export function CallTree({ id }: { id: string }) {
  const [dir, setDir] = useState<"callees" | "callers">("callers");
  const load = useMemo(() => (x: string) => callKids(x, dir), [dir]);
  return (
    <section aria-label="Call tree" className="space-y-2">
      <h2 className="text-lg font-semibold">Call tree</h2>
      <fieldset className="flex flex-wrap items-center gap-x-4 text-sm">
        <legend className="sr-only">Direction</legend>
        <label className="inline-flex items-center gap-1"><input type="radio" name="calldir" checked={dir === "callers"} onChange={() => setDir("callers")} />Callers (who calls it)</label>
        <label className="inline-flex items-center gap-1"><input type="radio" name="calldir" checked={dir === "callees"} onChange={() => setDir("callees")} />Callees (what it calls)</label>
      </fieldset>
      <LazyTree key={dir} title={dir === "callers" ? "Called by" : "Calls"} root={id} load={load} hint="Open a method to go one level further. Calls to library and JDK methods end the line; a method already above is not opened again." />
    </section>
  );
}

/** Members declared in the type, and the members it inherits from the supertypes that are in the dataset. */
export function Members({ id, symbols }: { id: string; symbols: Symbol[] }) {
  const members = useMemo(() => symbols.filter(s => s.id.startsWith(`${id}#`)).sort((a, b) => a.start_line - b.start_line), [symbols, id]);
  const [inherited, setInherited] = useState<{ type: string; members: Symbol[] }[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setInherited(null); }, [id]);
  const loadInherited = async () => {
    if (inherited || busy) return;
    setBusy(true);
    const seen = new Set<string>([id]), out: { type: string; members: Symbol[] }[] = [];
    let front = [id];
    for (let depth = 0; depth < 6 && front.length && seen.size < 40; depth++) {
      const next: string[] = [];
      for (const t of front) for (const k of await hierarchyKids(t, "up")) {
        if (seen.has(k.id)) continue;
        seen.add(k.id); next.push(k.id);
        const sh = await shardOf(k.id);
        if (sh) out.push({ type: k.id, members: sh.symbols.filter(s => s.id.startsWith(`${k.id}#`)).sort((a, b) => a.start_line - b.start_line) });
      }
      front = next;
    }
    setInherited(out); setBusy(false);
  };
  return (
    <section aria-label="Members" className="space-y-1">
      <h2 className="text-lg font-semibold">Members ({members.length})</h2>
      {members.length === 0 ? <p className="text-sm text-slate-600">No members recorded.</p> : (
        <ul className="text-sm font-mono divide-y divide-slate-100">
          {members.map(m => (
            <li key={m.id} className="py-0.5 flex flex-wrap items-baseline gap-x-2">
              <span className="font-sans text-xs text-slate-500 w-20 shrink-0">{m.kind}</span>
              <Link className="text-indigo-600 hover:underline break-all" to={`/symbol/${idPath(m.id)}`}>{m.signature}</Link>
              <span className="font-sans text-xs text-slate-500">line {m.start_line}</span>
            </li>
          ))}
        </ul>
      )}
      <details onToggle={e => (e.currentTarget as HTMLDetailsElement).open && loadInherited()}>
        <summary className="cursor-pointer text-sm text-indigo-600">Inherited members</summary>
        {!inherited ? <p className="text-xs text-slate-500 py-1">Loading…</p> : inherited.length === 0 ? <p className="text-sm text-slate-600 py-1">No supertype in the dataset declares members.</p> : (
          inherited.map(g => (
            <div key={g.type} className="py-1">
              <h3 className="text-xs font-semibold text-slate-600">From <Link className="text-indigo-600 hover:underline" to={`/symbol/${idPath(g.type)}`}>{shortId(g.type)}</Link> ({g.members.length})</h3>
              <ul className="text-xs font-mono columns-1 md:columns-2">{g.members.filter(m => m.kind !== "constructor").map(m => <li key={m.id} className="break-all"><Link className="text-indigo-600 hover:underline" to={`/symbol/${idPath(m.id)}`}>{m.signature}</Link></li>)}</ul>
            </div>
          ))
        )}
      </details>
    </section>
  );
}

const SIDE = 10, ROW = 28, W = 760, BOX = 230;
const trim = (s: string, n = 30) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The types this one works with (left) and the types that work with it (right), by how many links there are between them. */
export function Neighbourhood({ id, rels }: { id: string; rels: Relationship[] }) {
  const navigate = useNavigate();
  const { uses, usedBy } = useMemo(() => {
    const own = (x: string) => x === id || x.startsWith(`${id}#`);
    const typeOf = (x: string) => x.split("#")[0];
    const out = new Map<string, number>(), inn = new Map<string, number>();
    for (const r of rels) {
      if (!USES.has(r.type) || r.source.startsWith("file:") || r.target.startsWith("file:")) continue;
      if (own(r.source) && !own(r.target)) out.set(typeOf(r.target), (out.get(typeOf(r.target)) ?? 0) + 1);
      else if (own(r.target) && !own(r.source)) inn.set(typeOf(r.source), (inn.get(typeOf(r.source)) ?? 0) + 1);
    }
    const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { uses: top(out), usedBy: top(inn) };
  }, [id, rels]);
  const left = uses.slice(0, SIDE), right = usedBy.slice(0, SIDE), rows = Math.max(left.length, right.length, 1), H = rows * ROW + 8;
  const mid = { x: (W - 220) / 2, w: 220 }, cy = H / 2;
  const maxN = Math.max(1, ...left.map(x => x[1]), ...right.map(x => x[1]));
  const go = (t: string) => navigate(`/symbol/${idPath(t)}`);
  const box = (t: string, n: number, x: number, y: number, side: "l" | "r") => (
    <g key={`${side}${t}`} role="link" tabIndex={0} className="cursor-pointer" onClick={() => go(t)} onKeyDown={e => e.key === "Enter" && go(t)}>
      <title>{nameOfId(t)}</title>
      <rect className="nb-box" x={x} y={y} width={BOX} height={ROW - 6} rx={4} />
      <text className="nb-text" x={x + 6} y={y + 15} fontSize={11}>{trim(shortId(t), 26)}</text>
      <text className="nb-count" x={x + BOX - 6} y={y + 15} fontSize={10} textAnchor="end">{n}</text>
    </g>
  );
  return (
    <section aria-label="Neighbourhood" className="space-y-1">
      <h2 className="text-lg font-semibold">Neighbourhood</h2>
      <p className="text-xs text-slate-600">
        The types this one calls, uses, extends, or imports (left, {uses.length}) and the types that do the same to it (right, {usedBy.length}); the number is the links between the two, across all members. The ten busiest of each side are shown. Click a type to open it.
      </p>
      {left.length + right.length === 0 ? <p className="text-sm text-slate-600">No links to other types.</p> : (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-4xl" role="group" aria-label="Types linked to this one">
          {left.map(([t, n], i) => <line key={`a${t}`} className="nb-link" x1={BOX} y1={4 + i * ROW + 11} x2={mid.x} y2={cy} strokeWidth={1 + 3 * (n / maxN)} />)}
          {right.map(([t, n], i) => <line key={`b${t}`} className="nb-link" x1={W - BOX} y1={4 + i * ROW + 11} x2={mid.x + mid.w} y2={cy} strokeWidth={1 + 3 * (n / maxN)} />)}
          {left.map(([t, n], i) => box(t, n, 0, 4 + i * ROW, "l"))}
          {right.map(([t, n], i) => box(t, n, W - BOX, 4 + i * ROW, "r"))}
          <rect className="nb-self" x={mid.x} y={cy - 14} width={mid.w} height={28} rx={5} />
          <text className="nb-self-text" x={mid.x + mid.w / 2} y={cy + 4} fontSize={12} fontWeight={700} textAnchor="middle">{trim(shortId(id), 26)}</text>
        </svg>
      )}
    </section>
  );
}

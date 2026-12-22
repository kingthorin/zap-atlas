import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ModuleGraph, loadModuleGraph } from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";
import { TYPES, fillOf, plural, repoOf } from "./deps";

const R = 230, BAND = 16, GAP = 0.07, SIZE = 640;
const typeName = (t: string) => t.toLowerCase().replace(/_/g, " ");

/** A chord diagram of repository coupling: a ribbon joins two repositories in proportion to the links between modules in them (both directions together). */
export default function Chord() {
  const [params, setParams] = useSearchParams();
  const [graph, setGraph] = useState<ModuleGraph | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { loadModuleGraph().then(setGraph).catch(e => setError(String(e?.message ?? e))); }, []);

  const raw = params.get("ctypes");
  const types = useMemo(() => new Set(raw === null ? TYPES : raw.split(",").filter(t => TYPES.includes(t))), [raw]);
  const linear = params.get("cscale") === "linear", within = params.get("cself") !== "0", sel = params.get("csel") ?? "";
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; }, { replace: true });

  const m = useMemo(() => {
    if (!graph) return null;
    const pair = new Map<string, { from: string; to: string; count: number; by: Record<string, number> }>();
    for (const [s, t, type, count] of graph.edges) {
      if (!types.has(type)) continue;
      const from = repoOf(graph.nodes[s]), to = repoOf(graph.nodes[t]);
      if (from === to && !within) continue;
      const key = `${from}>${to}`, p = pair.get(key) ?? { from, to, count: 0, by: {} };
      p.count += count; p.by[type] = (p.by[type] ?? 0) + count; pair.set(key, p);
    }
    return { pairs: [...pair.values()] };
  }, [graph, types, within]);

  if (error) return <ErrorBox message={error} />;
  if (!graph || !m) return <Loading />;

  const w = (n: number) => (linear ? n : Math.sqrt(n));                      // the ribbon width for n links
  // Undirected strength between two repositories: both directions together (a repository's own links count at both ends).
  const strength = new Map<string, number>();
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const p of m.pairs) strength.set(key(p.from, p.to), (strength.get(key(p.from, p.to)) ?? 0) + p.count);
  const repos = [...new Set(m.pairs.flatMap(p => [p.from, p.to]))].sort((a, b) => a.localeCompare(b));
  const other = (a: string) => repos.filter(b => b !== a);
  const size = (a: string) => w(strength.get(key(a, a)) ?? 0) * 2 + other(a).reduce((s, b) => s + w(strength.get(key(a, b)) ?? 0), 0);
  const total = repos.reduce((s, a) => s + size(a), 0);
  const unit = total > 0 ? (Math.PI * 2 - GAP * repos.length) / total : 0;

  const groups = new Map<string, { a0: number; a1: number; next: number }>();
  let at = -Math.PI / 2;
  for (const a of repos) { const span = size(a) * unit; groups.set(a, { a0: at, a1: at + span, next: at }); at += span + GAP; }
  const pt = (a: number, r: number) => `${(SIZE / 2 + r * Math.cos(a)).toFixed(1)} ${(SIZE / 2 + r * Math.sin(a)).toFixed(1)}`;
  const arcPath = (a0: number, a1: number, r: number, sweep: 0 | 1) => `A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} ${sweep} ${pt(a1, r)}`;
  const ribbons: { id: string; d: string; a: string; b: string; fill: string }[] = [];
  for (const a of repos) {                                                    // every pair once, a's slot taken in the order of repos so ribbons do not cross needlessly
    for (const b of [a, ...other(a)]) {
      if (b < a) continue;
      const s = strength.get(key(a, b)) ?? 0;
      if (s <= 0) continue;
      const ga = groups.get(a)!, gb = groups.get(b)!, span = w(s) * unit;
      const a0 = ga.next, a1 = a0 + span; ga.next = a1;
      const b0 = gb.next, b1 = b0 + span; gb.next = b1;
      const r = R - 2;
      ribbons.push({ id: `${a}|${b}`, a, b, fill: fillOf(a === b || size(a) <= size(b) ? a : b)[0],
        d: `M${pt(a0, r)}${arcPath(a0, a1, r, 1)}Q${SIZE / 2} ${SIZE / 2} ${pt(b0, r)}${arcPath(b0, b1, r, 1)}Q${SIZE / 2} ${SIZE / 2} ${pt(a0, r)}Z` });
    }
  }
  const touches = (x: { a: string; b: string }) => !sel || x.a === sel || x.b === sel;
  const toggleType = (t: string) => {
    const next = new Set(types); next.has(t) ? next.delete(t) : next.add(t);
    put({ ctypes: TYPES.every(x => next.has(x)) ? "" : TYPES.filter(x => next.has(x)).join(",") || "none" });
  };
  const how = (by: Record<string, number>) => Object.entries(by).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${typeName(k)} ${v.toLocaleString("en-US")}`).join(", ");
  const rows = [...m.pairs].sort((x, y) => y.count - x.count);
  const shownRows = sel ? rows.filter(p => p.from === sel || p.to === sel) : rows;
  const labelAt = (a: string) => { const g = groups.get(a)!, mid = (g.a0 + g.a1) / 2; return { mid, x: SIZE / 2 + (R + BAND + 8) * Math.cos(mid), y: SIZE / 2 + (R + BAND + 8) * Math.sin(mid) }; };

  return (
    <div className="space-y-4">
      <p className="text-slate-600">
        How the repositories depend on each other in code. Each repository is a segment of the circle, and a ribbon joins two of them in proportion to the links between their modules (both directions together; a ribbon from a segment back to itself is links within it).
        {!linear && " Widths use the square root of the link count, because zap-extensions to zaproxy alone would otherwise hide everything else."} Click a repository to keep only its ribbons and list its links below the diagram.
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Link types</legend>
          <span className="text-slate-600">Links:</span>
          {TYPES.map(t => (
            <label key={t} className="inline-flex items-center gap-1 text-slate-700">
              <input type="checkbox" checked={types.has(t)} onChange={() => toggleType(t)} />{typeName(t)}
            </label>
          ))}
        </fieldset>
        <label className="inline-flex items-center gap-1 text-slate-700"><input type="checkbox" checked={within} onChange={e => put({ cself: e.target.checked ? "" : "0" })} />Links within a repository</label>
        <label className="inline-flex items-center gap-1 text-slate-700"><input type="checkbox" checked={linear} onChange={e => put({ cscale: e.target.checked ? "linear" : "" })} />Exact widths (no square root)</label>
        <span className="text-slate-500">{repos.length} {repos.length === 1 ? "repository" : "repositories"} · {plural(m.pairs.length, "direction")}</span>
      </div>
      {repos.length === 0 ? <p className="text-sm italic text-slate-500">No links of these types.</p> : (
        <svg viewBox={`-90 -10 ${SIZE + 180} ${SIZE + 20}`} className="block w-full max-w-[820px] mx-auto h-auto select-none" role="group"
          aria-label={`Chord diagram of coupling between ${repos.length} repositories; the same numbers are in a table below`}>
          {ribbons.map(x => <path key={x.id} d={x.d} fill={x.fill} fillOpacity={touches(x) ? 0.6 : 0.07} stroke={x.fill} strokeOpacity={touches(x) ? 0.9 : 0.1} strokeWidth={0.6} />)}
          {repos.map(a => {
            const g = groups.get(a)!, l = labelAt(a), on = !sel || sel === a || ribbons.some(x => (x.a === sel && x.b === a) || (x.b === sel && x.a === a));
            return (
              <g key={a} onClick={() => put({ csel: sel === a ? "" : a })} style={{ cursor: "pointer" }} opacity={on ? 1 : 0.3}>
                <title>{a}</title>
                <path d={`M${pt(g.a0, R)}${arcPath(g.a0, g.a1, R, 1)}L${pt(g.a1, R + BAND)}${arcPath(g.a1, g.a0, R + BAND, 0)}Z`} fill={fillOf(a)[0]} stroke={sel === a ? "currentColor" : "none"} strokeWidth={2} />
                <text x={l.x} y={l.y} fontSize="12" textAnchor={Math.cos(l.mid) > 0.2 ? "start" : Math.cos(l.mid) < -0.2 ? "end" : "middle"} dominantBaseline="middle" fill="currentColor" className="text-slate-700" fontWeight={sel === a ? 700 : 400}>{a}</text>
              </g>
            );
          })}
        </svg>
      )}
      <section aria-labelledby="coupling-h" className="text-sm">
        <h3 id="coupling-h" className="font-semibold">Links between repositories{sel && <> involving {sel}</>}</h3>
        <table className="mt-1">
          <thead><tr className="text-left text-slate-500"><th className="pr-4 font-normal">From</th><th className="pr-4 font-normal">To</th><th className="pr-4 font-normal">Links</th><th className="font-normal">By type</th></tr></thead>
          <tbody>{shownRows.map(p => <tr key={`${p.from}>${p.to}`}><td className="pr-4">{p.from}</td><td className="pr-4">{p.to}</td><td className="pr-4 tabular-nums">{p.count.toLocaleString("en-US")}</td><td>{how(p.by)}</td></tr>)}</tbody>
        </table>
      </section>
    </div>
  );
}

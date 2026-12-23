import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ModuleGraph, loadModuleGraph } from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";
import ScopeNote from "../../components/scope-note";
import { useScope, scopedModuleCommits } from "../../lib/scope";
import { OTHER_FILL, TYPES, fillOf, labelOf, plural, repoOf } from "./deps";

const OTHER = "other add-ons";
const R = 230, BAND = 16, GAP = 0.07, SIZE = 640;
const PALETTE = ["#d94f70", "#14a3b8", "#8e5bd0", "#2f9e6f", "#c9a000", "#6d8b00", "#b15928", "#1f78b4", "#e377c2", "#7f7f7f"];   // add-ons in zap-extensions share one repository colour, so they get their own
const COUNTS = [8, 12, 20, 30];
const typeName = (t: string) => t.toLowerCase().replace(/_/g, " ");

/** A chord diagram of coupling between repositories, or between add-ons (the busiest few, the rest pooled): a ribbon joins two in proportion to the links between their modules (both directions together). */
export default function Chord() {
  const [params, setParams] = useSearchParams();
  const [graph, setGraph] = useState<ModuleGraph | null>(null);
  const [error, setError] = useState("");
  const scope = useScope();                                                   // contributor mode: only modules this person changed take part
  const [mine, setMine] = useState<Map<string, number> | null>(null);
  useEffect(() => { loadModuleGraph().then(setGraph).catch(e => setError(String(e?.message ?? e))); }, []);
  useEffect(() => { setMine(null); if (scope) scopedModuleCommits(scope).then(setMine).catch(e => setError(String(e?.message ?? e))); }, [scope]);

  const raw = params.get("ctypes");
  const types = useMemo(() => new Set(raw === null ? TYPES : raw.split(",").filter(t => TYPES.includes(t))), [raw]);
  const linear = params.get("cscale") === "linear", within = params.get("cself") !== "0", sel = params.get("csel") ?? "";
  const by = params.get("cgroup") === "repo" ? "repo" : "addon", top = COUNTS.includes(Number(params.get("cn"))) ? Number(params.get("cn")) : 12;
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; }, { replace: true });

  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {                                                          // Escape, or a click anywhere outside the diagram, drops the selection
    if (!sel) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") put({ csel: "" }); };
    const away = (e: MouseEvent) => { if (!svgRef.current?.contains(e.target as Node)) put({ csel: "" }); };
    document.addEventListener("keydown", key); document.addEventListener("mousedown", away);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("mousedown", away); };
  }, [sel]);                                                                 // eslint-disable-line react-hooks/exhaustive-deps

  const m = useMemo(() => {
    if (!graph || (scope && !mine)) return null;
    const groupOf = (id: string) => (by === "addon" ? labelOf(id) : repoOf(id));
    const home = new Map<string, string>();                                    // group name to its repository
    const raw = new Map<string, { from: string; to: string; count: number; by: Record<string, number> }>(), weight = new Map<string, number>();
    for (const [s, t, type, count] of graph.edges) {
      if (!types.has(type) || (mine && !(mine.has(graph.nodes[s]) && mine.has(graph.nodes[t])))) continue;
      const from = groupOf(graph.nodes[s]), to = groupOf(graph.nodes[t]);
      if (from === to && !within) continue;
      home.set(from, repoOf(graph.nodes[s])); home.set(to, repoOf(graph.nodes[t]));
      weight.set(from, (weight.get(from) ?? 0) + count); weight.set(to, (weight.get(to) ?? 0) + count);
      const key = `${from}>${to}`, p = raw.get(key) ?? { from, to, count: 0, by: {} };
      p.count += count; p.by[type] = (p.by[type] ?? 0) + count; raw.set(key, p);
    }
    const keep = by === "addon" ? new Set([...weight.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([g]) => g)) : null;   // the busiest add-ons; the rest are pooled
    const pair = new Map<string, { from: string; to: string; count: number; by: Record<string, number> }>();
    for (const p of raw.values()) {
      const from = !keep || keep.has(p.from) ? p.from : OTHER, to = !keep || keep.has(p.to) ? p.to : OTHER;
      if (from === OTHER && to === OTHER) continue;
      const key = `${from}>${to}`, q = pair.get(key) ?? { from, to, count: 0, by: {} };
      q.count += p.count; for (const [k, v] of Object.entries(p.by)) q.by[k] = (q.by[k] ?? 0) + v; pair.set(key, q);
    }
    const names = [...new Set([...pair.values()].flatMap(p => [p.from, p.to]))].sort((a, b) => (a === OTHER ? 1 : b === OTHER ? -1 : a.localeCompare(b)));
    const colours = new Map(names.map((g, i) => [g, g === OTHER ? OTHER_FILL[0] : by === "addon" && home.get(g) === "zap-extensions" ? PALETTE[i % PALETTE.length] : fillOf(home.get(g) ?? g)[0]]));
    return { pairs: [...pair.values()], colours };
  }, [graph, types, within, by, top, mine, scope]);

  if (error) return <ErrorBox message={error} />;
  if (!graph || !m) return <Loading />;
  const noun = by === "addon" ? "add-on" : "repository";

  const w = (n: number) => (linear ? n : Math.sqrt(n));                      // the ribbon width for n links
  // Undirected strength between two groups: both directions together (a repository's own links count at both ends).
  const strength = new Map<string, number>();
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const p of m.pairs) strength.set(key(p.from, p.to), (strength.get(key(p.from, p.to)) ?? 0) + p.count);
  const repos = [...new Set(m.pairs.flatMap(p => [p.from, p.to]))].sort((a, b) => (a === OTHER ? 1 : b === OTHER ? -1 : a.localeCompare(b)));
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
      ribbons.push({ id: `${a}|${b}`, a, b, fill: m.colours.get(a === b || size(a) <= size(b) ? a : b) ?? OTHER_FILL[0],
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
      <p className="text-sm text-slate-600">
        {by === "addon" ? `How the ${Math.min(top, repos.length)} most linked add-ons (and the repositories that are not add-ons) depend on each other in code; every other add-on is pooled as "other add-ons".` : "How the repositories depend on each other in code."} Each {noun} is a segment of the circle, and a ribbon joins two of them in proportion to the links between their modules (both directions together; a ribbon from a segment back to itself is links within it).
        {!linear && by === "repo" && " Widths use the square root of the link count, because zap-extensions to zaproxy alone would otherwise hide everything else."}{!linear && by === "addon" && " Widths use the square root of the link count."} Click {by === "addon" ? "an add-on" : "a repository"} to keep only its ribbons and list its links below the diagram; Escape or a click outside the diagram clears it.
        {scope && <ScopeNote>Only the modules {scope.display} changed, and the links between them.</ScopeNote>}
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <fieldset className="inline-flex flex-wrap items-center gap-x-3"><legend className="sr-only">Group by</legend><span className="text-slate-600">Group by:</span>
          {([["repo", "Repository"], ["addon", "Add-on"]] as const).map(([id, label]) => <label key={id} className="inline-flex items-center gap-1 text-slate-700"><input type="radio" name="cgroup" checked={by === id} onChange={() => put({ cgroup: id === "addon" ? "" : id, csel: "" })} />{label}</label>)}
        </fieldset>
        {by === "addon" && <label className="inline-flex items-center gap-1 text-slate-700">Show the busiest
          <select className="border border-slate-500 rounded px-1 py-0.5 bg-white" value={top} onChange={e => put({ cn: e.target.value === "12" ? "" : e.target.value, csel: "" })}>{COUNTS.map(n => <option key={n} value={n}>{n}</option>)}</select></label>}
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Link types</legend>
          <span className="text-slate-600">Links:</span>
          {TYPES.map(t => (
            <label key={t} className="inline-flex items-center gap-1 text-slate-700">
              <input type="checkbox" checked={types.has(t)} onChange={() => toggleType(t)} />{typeName(t)}
            </label>
          ))}
        </fieldset>
        <label className="inline-flex items-center gap-1 text-slate-700"><input type="checkbox" checked={within} onChange={e => put({ cself: e.target.checked ? "" : "0" })} />Links within {by === "addon" ? "an add-on" : "a repository"}</label>
        <label className="inline-flex items-center gap-1 text-slate-700"><input type="checkbox" checked={linear} onChange={e => put({ cscale: e.target.checked ? "linear" : "" })} />Exact widths (no square root)</label>
        <span className="text-slate-500">{by === "addon" ? plural(repos.length, "group") : `${repos.length} ${repos.length === 1 ? "repository" : "repositories"}`} · {plural(m.pairs.length, "direction")}</span>
      </div>
      {repos.length === 0 ? <p className="text-sm italic text-slate-500">No links of these types.</p> : (
        <svg ref={svgRef} onClick={e => { if (sel && !(e.target as Element).closest("[data-seg]")) put({ csel: "" }); }} viewBox={`-90 -10 ${SIZE + 180} ${SIZE + 20}`} className="block w-full max-w-[820px] mx-auto h-auto select-none" role="group"
          aria-label={`Chord diagram of coupling between ${repos.length} ${by === "addon" ? "add-ons and repositories" : "repositories"}; the same numbers are in a table below`}>
          {ribbons.map(x => <path key={x.id} d={x.d} fill={x.fill} fillOpacity={touches(x) ? 0.6 : 0.07} stroke={x.fill} strokeOpacity={touches(x) ? 0.9 : 0.1} strokeWidth={0.6} />)}
          {repos.map(a => {
            const g = groups.get(a)!, l = labelAt(a), on = !sel || sel === a || ribbons.some(x => (x.a === sel && x.b === a) || (x.b === sel && x.a === a));
            return (
              <g key={a} data-seg="" onClick={() => put({ csel: sel === a ? "" : a })} style={{ cursor: "pointer" }} opacity={on ? 1 : 0.3}>
                <title>{a}</title>
                <path d={`M${pt(g.a0, R)}${arcPath(g.a0, g.a1, R, 1)}L${pt(g.a1, R + BAND)}${arcPath(g.a1, g.a0, R + BAND, 0)}Z`} fill={m.colours.get(a) ?? OTHER_FILL[0]} stroke={sel === a ? "currentColor" : "none"} strokeWidth={2} />
                <text x={l.x} y={l.y} fontSize="12" textAnchor={Math.cos(l.mid) > 0.2 ? "start" : Math.cos(l.mid) < -0.2 ? "end" : "middle"} dominantBaseline="middle" fill="currentColor" className="text-slate-700" fontWeight={sel === a ? 700 : 400}>{a}</text>
              </g>
            );
          })}
        </svg>
      )}
      <section aria-labelledby="coupling-h" className="text-sm">
        <h3 id="coupling-h" className="font-semibold">Links between {by === "addon" ? "add-ons" : "repositories"}{sel && <> involving {sel}</>}</h3>
        <table className="mt-1">
          <thead><tr className="text-left text-slate-500"><th className="pr-4 font-normal">From</th><th className="pr-4 font-normal">To</th><th className="pr-4 font-normal">Links</th><th className="font-normal">By type</th></tr></thead>
          <tbody>{shownRows.map(p => <tr key={`${p.from}>${p.to}`}><td className="pr-4">{p.from}</td><td className="pr-4">{p.to}</td><td className="pr-4 tabular-nums">{p.count.toLocaleString("en-US")}</td><td>{how(p.by)}</td></tr>)}</tbody>
        </table>
      </section>
    </div>
  );
}

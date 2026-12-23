import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ModuleGraph, loadModuleGraph } from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";
import ScopeNote from "../../components/scope-note";
import { useScope, scopedModuleCommits } from "../../lib/scope";
import { routeForEntity } from "../../lib/routes";
import { SORTS, fillOf, TYPES, analyse, labelOf, plural, repoOf, scopedGraph, typesFrom, typesParam } from "./deps";
import { useEffect } from "react";

const STEP = 13;
/** Arc colour by the strongest link type of a pair (the first in this list that the pair has); `cls` is a CSS class so both themes have a colour. */
const KINDS: { types: string[]; cls: string; label: string }[] = [
  { types: ["DEPENDS_ON", "OPTIONAL_DEPENDS_ON"], cls: "arc-k0", label: "declared dependency" },
  { types: ["EXTENDS", "IMPLEMENTS"], cls: "arc-k1", label: "extends or implements" },
  { types: ["IMPORTS"], cls: "arc-k2", label: "imports" },
  { types: ["CALLS"], cls: "arc-k3", label: "calls" },
  { types: ["USES_API", "REFERENCES"], cls: "arc-k4", label: "uses api or references" },
  { types: ["BUNDLES"], cls: "arc-k5", label: "bundles" },
];
const kindOf = (by: Record<string, number>) => KINDS.findIndex(k => k.types.some(t => by[t]));

/** An arc diagram: every module on one line, one arc per dependency. Arcs above the line run toward earlier layers (the normal direction); arcs below run the other way, so they are cycles. */
export default function Arc() {
  const [params, setParams] = useSearchParams();
  const [graph, setGraph] = useState<ModuleGraph | null>(null);
  const [error, setError] = useState("");
  const scope = useScope();                                                   // contributor mode: only the modules this person changed, and the links between them
  const [mine, setMine] = useState<Map<string, number> | null>(null);
  useEffect(() => { setMine(null); if (scope) scopedModuleCommits(scope).then(setMine).catch(e => setError(String(e?.message ?? e))); }, [scope]);
  useEffect(() => { loadModuleGraph().then(setGraph).catch(e => setError(String(e?.message ?? e))); }, []);

  const types = useMemo(() => typesFrom(params.get("atypes")), [params]);
  const sort = SORTS.some(([id]) => id === params.get("asort")) ? params.get("asort")! : "depth";
  const all = params.get("aall") === "1";
  const sel = params.get("asel") ?? "";
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; }, { replace: true });
  const m = useMemo(() => graph && !(scope && !mine) ? analyse(mine ? scopedGraph(graph, mine) : graph, types, sort, all && !scope) : null, [graph, types, sort, all, scope, mine]);

  if (error) return <ErrorBox message={error} />;
  if (!graph || !m) return <Loading />;

  const { n, cells, order } = m;
  const at = new Map(order.map((v, k) => [v, k]));
  const names = order.map(v => labelOf(graph.nodes[v]));
  const repos = [...new Set(order.map(v => repoOf(graph.nodes[v])))].sort();
  const colour = (v: number) => fillOf(repoOf(graph.nodes[v]))[0];
  const pad = 14, X = (k: number) => pad + k * STEP + STEP / 2;
  const links = [...cells.entries()].map(([key, cell]) => ({ s: Math.floor(key / n), t: key % n, cell })).filter(l => at.has(l.s) && at.has(l.t));
  const si = graph.nodes.indexOf(sel), selected = si >= 0 && at.has(si) ? si : -1;
  const up = (l: { s: number; t: number }) => at.get(l.t)! < at.get(l.s)!;
  const span = (l: { s: number; t: number }) => Math.abs(at.get(l.s)! - at.get(l.t)!) * STEP;
  const rise = (l: { s: number; t: number }) => Math.min(span(l) / 2, 150 + span(l) / 8);
  const above = Math.max(30, ...links.filter(up).map(rise)) + 10;
  const below = Math.max(0, ...links.filter(l => !up(l)).map(rise));
  const labelRoom = Math.min(190, Math.max(...names.map(s => s.length * 5.4)) + 14);
  const base = above, W = pad * 2 + order.length * STEP, H = base + below + labelRoom + 8;
  const arc = (l: { s: number; t: number }) => {
    const x1 = X(at.get(l.s)!), x2 = X(at.get(l.t)!), r = span(l) / 2, ry = rise(l);
    return `M${x1} ${base}A${r} ${ry} 0 0 ${up(l) ? 0 : 1} ${x2} ${base}`;
  };
  const optional = (l: { cell: { by: Record<string, number> } }) => !l.cell.by.DEPENDS_ON && !!l.cell.by.OPTIONAL_DEPENDS_ON && kindOf(l.cell.by) === 0;
  const widthOf = (count: number) => m.max > 1 ? 1 + 2.2 * (Math.log(1 + count) / Math.log(1 + m.max)) : 1.3;
  const touches = (l: { s: number; t: number }) => l.s === selected || l.t === selected;
  const dependsOn = selected < 0 ? [] : links.filter(l => l.s === selected), dependents = selected < 0 ? [] : links.filter(l => l.t === selected);
  const toggleType = (t: string) => {
    const next = new Set(types); next.has(t) ? next.delete(t) : next.add(t);
    put({ atypes: typesParam(TYPES.filter(x => next.has(x))) });
  };
  const how = (c: { by: Record<string, number> }) => Object.entries(c.by).map(([k, v]) => `${k.toLowerCase().replace(/_/g, " ")} ${v}`).join(", ");

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        An arc diagram: every module on one line and one arc per dependency, from the module that depends to the one it depends on. With the modules in layers, dependencies come first, so normal arcs run
        leftward above the line. <span className="mx-orange font-semibold">Orange arcs</span> are modules that depend on each other in a loop (a cycle); arcs below the line run against the layers.
        Click a module to fade the other arcs and show its details below the diagram.
        {scope && <ScopeNote>Only the modules {scope.display} changed, and the links between them.</ScopeNote>}
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <div className="space-y-1.5">
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Link types</legend>
          <span className="text-slate-600">Links:</span>
          {TYPES.map(t => (
            <label key={t} className="inline-flex items-center gap-1 text-slate-700">
              <input type="checkbox" checked={types.has(t)} onChange={() => toggleType(t)} />
              <svg width="18" height="8" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" strokeWidth="2.5" strokeDasharray={t === "OPTIONAL_DEPENDS_ON" ? "4 3" : undefined} className={KINDS[KINDS.findIndex(k => k.types.includes(t))].cls} /></svg>
              {t.toLowerCase().replace(/_/g, " ")}
            </label>
          ))}
        </fieldset>
        <button type="button" className="border border-slate-500 rounded px-2.5 py-0.5 bg-white text-slate-700 hover:bg-slate-100"
          onClick={() => put({ atypes: TYPES.every(t => types.has(t)) ? "" : typesParam(TYPES) })}>{TYPES.every(t => types.has(t)) ? "Default selection" : "Select all"}</button>
        </div>
        <label className="text-slate-600">Order{" "}
          <select className="border border-slate-300 rounded px-2.5 py-1 bg-white text-sm" value={sort} onChange={e => put({ asort: e.target.value === "depth" ? "" : e.target.value })}>
            {SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {!scope && <label className="inline-flex items-center gap-1 text-slate-700">
          <input type="checkbox" checked={all} onChange={e => put({ aall: e.target.checked ? "1" : "" })} />Show modules with no links
        </label>}
        <span className="text-slate-500">{plural(order.length, "module")} shown · {plural(links.length, "link pair")}</span>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Repositories">
        {repos.map(r => <li key={r} className="inline-flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: fillOf(r)[0] }} />{r}</li>)}
      </ul>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Arc key">
        <li>A link type's arcs take its colour; a pair with several types takes the strongest (strongest first: declared dependency, extends or implements, imports, calls, uses api or references, bundles).</li>
        <li>Dashed: only an optional dependency.</li>
        {m.max > 1 && <li>Thicker: more references.</li>}
        {selected >= 0 && <li className="inline-flex items-center gap-1"><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" strokeWidth="2.5" className="arc-out" /></svg>the selected module depends on it<svg width="22" height="8" aria-hidden="true" className="ml-2"><line x1="0" x2="22" y1="4" y2="4" strokeWidth="2.5" className="arc-in" /></svg>it depends on the selected module</li>}
      </ul>
      {order.length === 0 ? <p className="text-sm italic text-slate-500">No links of these types.</p> : (
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${H}`} style={{ minWidth: Math.min(W, 640) }} className="block w-full h-auto select-none" role="group"
            aria-label={`Arc diagram of ${order.length} modules and ${links.length} dependencies; select a module to list its links below`}>
            <line x1={pad} x2={W - pad} y1={base} y2={base} className="stroke-slate-400" />
            <g fill="none" strokeWidth={1.2}>
              {links.map(l => {
                const cyc = m.comp[l.s] === m.comp[l.t] && m.cyclic(l.s), on = selected < 0 || touches(l);
                const cls = cyc ? "stroke-orange-500" : selected >= 0 && on ? (l.s === selected ? "arc-out" : "arc-in") : KINDS[kindOf(l.cell.by)]?.cls ?? "arc-k0";
                return <path key={`${l.s}>${l.t}`} d={arc(l)} className={cls} strokeDasharray={optional(l) ? "4 3" : undefined} strokeOpacity={on ? (selected < 0 ? 0.6 : 0.95) : 0.06} strokeWidth={widthOf(l.cell.count) + (on && selected >= 0 ? 0.5 : 0)} />;
              })}
            </g>
            {order.map((v, k) => (
              <g key={v} onClick={() => put({ asel: selected === v ? "" : graph.nodes[v] })} style={{ cursor: "pointer" }}>
                <title>{names[k]} ({repoOf(graph.nodes[v])})</title>
                <circle cx={X(k)} cy={base} r={selected === v ? 5.5 : 4} fill={colour(v)} stroke={selected === v ? "currentColor" : "none"} strokeWidth={1.5} />
                <text transform={`translate(${X(k) + 3} ${base + below + 12}) rotate(90)`} fontSize="8.5" fill="currentColor" className="text-slate-700" fontWeight={selected === v ? 700 : 400}>{names[k]}</text>
                <rect x={X(k) - STEP / 2} y={base - 8} width={STEP} height={below + labelRoom + 16} fill="transparent" />
              </g>
            ))}
          </svg>
        </div>
      )}
      {selected >= 0 && (
        <div className="rounded border border-slate-300 bg-white px-3 py-2 text-sm space-y-1" role="region" aria-label="Selected module">
          <p className="font-semibold">{labelOf(graph.nodes[selected])} <span className="font-normal text-slate-500">({repoOf(graph.nodes[selected])})</span></p>
          <p>Depends on {dependsOn.length === 0 ? "nothing shown" : dependsOn.map(l => `${labelOf(graph.nodes[l.t])} (${how(l.cell)})`).join(", ")}.</p>
          <p>Depended on by {dependents.length === 0 ? "nothing shown" : dependents.map(l => `${labelOf(graph.nodes[l.s])} (${how(l.cell)})`).join(", ")}.</p>
          <p className="flex flex-wrap gap-x-4">
            <Link className="text-indigo-600 hover:underline" to={routeForEntity(graph.nodes[selected]) ?? "/graph"}>Open {labelOf(graph.nodes[selected])}</Link>
            <Link className="text-indigo-600 hover:underline" to={`/graph?sel=${graph.nodes[selected]}`}>Show in the Code graph</Link>
          </p>
        </div>
      )}
    </div>
  );
}

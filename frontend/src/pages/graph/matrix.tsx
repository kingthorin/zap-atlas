import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ModuleGraph, loadModuleGraph } from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";
import ScopeNote from "../../components/scope-note";
import { useScope, scopedModuleCommits } from "../../lib/scope";
import { routeForEntity } from "../../lib/routes";
import { Cell, SORTS, TYPES, analyse, labelOf, plural, repoOf, scopedGraph, typesFrom, typesParam } from "./deps";

const CELL = 11;

/** A dependency structure matrix: a row depends on a column. With modules in layer order, a layered design fills one side of the diagonal and a cycle shows as cells on the other. */
export default function Matrix() {
  const [params, setParams] = useSearchParams();
  const [graph, setGraph] = useState<ModuleGraph | null>(null);
  const [error, setError] = useState("");
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [cross, setCross] = useState<{ row: number; col: number } | null>(null);       // the row and column under the pointer, highlighted so a mark can be followed to both names
  const wrap = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [headH, setHeadH] = useState(0);                                      // the column names stick just below the lead-in and controls
  useEffect(() => {
    const el = head.current; if (!el) return;
    const ro = new ResizeObserver(() => setHeadH(el.getBoundingClientRect().height)); ro.observe(el);
    return () => ro.disconnect();
  });
  useEffect(() => {                                                         // the lead-in and controls stay under the site header while the page scrolls
    const set = () => document.documentElement.style.setProperty("--hdr", `${document.querySelector("header")?.getBoundingClientRect().height ?? 64}px`);
    set(); window.addEventListener("resize", set);
    return () => window.removeEventListener("resize", set);
  }, []);
  const scope = useScope();                                                   // contributor mode: only the modules this person changed, and the links between them
  const [mine, setMine] = useState<Map<string, number> | null>(null);
  useEffect(() => { setMine(null); if (scope) scopedModuleCommits(scope).then(setMine).catch(e => setError(String(e?.message ?? e))); }, [scope]);
  useEffect(() => { loadModuleGraph().then(setGraph).catch(e => setError(String(e?.message ?? e))); }, []);

  const types = useMemo(() => typesFrom(params.get("mtypes")), [params]);
  const sort = SORTS.some(([id]) => id === params.get("msort")) ? params.get("msort")! : "depth";
  const all = params.get("mall") === "1";
  const picked = params.get("mcell") ?? "";
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; }, { replace: true });

  const m = useMemo(() => {
    if (!graph || (scope && !mine)) return null;
    return analyse(mine ? scopedGraph(graph, mine) : graph, types, sort, all && !scope);
  }, [graph, types, sort, all, scope, mine]);

  if (error) return <ErrorBox message={error} />;
  if (!graph || !m) return <Loading />;

  const { n, cells, order, cycles, max } = m;
  const names = order.map(v => labelOf(graph.nodes[v]));
  const gutter = Math.ceil(Math.min(240, Math.max(60, ...names.map(s => s.length * 5.4 + 12))));
  const size = order.length * CELL, W = gutter + size + 8, H = gutter + size + 8;
  const at = new Map(order.map((v, k) => [v, k]));
  const level = (count: number) => 0.25 + 0.75 * (Math.log(1 + count) / Math.log(1 + max));
  const cellList = [...cells.entries()].filter(([key]) => at.has(Math.floor(key / n)) && at.has(key % n));
  const [ps, pt] = picked.split(">");
  const pi = graph.nodes.indexOf(ps), pj = graph.nodes.indexOf(pt);
  const pcell = pi >= 0 && pj >= 0 ? cells.get(pi * n + pj) : undefined;
  const describe = (s: number, t: number, c: Cell) => `${labelOf(graph.nodes[s])} (${repoOf(graph.nodes[s])}) depends on ${labelOf(graph.nodes[t])} (${repoOf(graph.nodes[t])}): ${Object.entries(c.by).map(([k, v]) => `${k.toLowerCase().replace(/_/g, " ")} ${v}`).join(", ")}`;

  const cellAt = (e: React.MouseEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement, ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const col = Math.floor((p.x - gutter) / CELL), row = Math.floor((p.y - gutter) / CELL);
    if (row < 0 || col < 0 || row >= order.length || col >= order.length) return null;
    return { row, col, s: order[row], t: order[col] };
  };
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const hit = cellAt(e), box = wrap.current?.getBoundingClientRect();
    setCross(hit ? { row: hit.row, col: hit.col } : null);
    if (!hit || !box) return setTip(null);
    const c = cells.get(hit.s * n + hit.t);
    const text = c ? describe(hit.s, hit.t, c) : `${labelOf(graph.nodes[hit.s])} and ${labelOf(graph.nodes[hit.t])}: no link`;
    setTip({ x: e.clientX - box.left, y: e.clientY - box.top, text });
  };
  const onClick = (e: React.MouseEvent<SVGRectElement>) => {
    const hit = cellAt(e);
    if (!hit) return put({ mcell: "" });
    put({ mcell: cells.has(hit.s * n + hit.t) && !(graph.nodes[hit.s] + ">" + graph.nodes[hit.t] === picked) ? `${graph.nodes[hit.s]}>${graph.nodes[hit.t]}` : "" });
  };
  const toggleType = (t: string) => {
    const next = new Set(types); next.has(t) ? next.delete(t) : next.add(t);
    const list = TYPES.filter(x => next.has(x));
    put({ mtypes: typesParam(list) });
  };
  const outs = new Set(cellList.map(([key]) => Math.floor(key / n))), ins = new Set(cellList.map(([key]) => key % n));
  const rowNote = (v: number) => outs.has(v) ? "" : `${labelOf(graph.nodes[v])} depends on no other module shown, so its row is blank`;
  const colNote = (v: number) => ins.has(v) ? "" : `No other module shown depends on ${labelOf(graph.nodes[v])}, so its column is blank`;
  const colLabel = (k: number) => <text transform={`translate(${gutter + k * CELL + CELL - 2.5} ${gutter - 4}) rotate(-90)`} fontSize="8.5" fill="currentColor" className="text-slate-700" opacity={ins.has(order[k]) ? 1 : 0.5} fontStyle={ins.has(order[k]) ? undefined : "italic"}>{colNote(order[k]) && <title>{colNote(order[k])}</title>}{names[k]}</text>;
  const rows = cellList.map(([key, c]) => ({ s: Math.floor(key / n), t: key % n, c })).sort((a, b) => b.c.count - a.c.count);

  return (
    <div className="space-y-4">
      <div ref={head} className="sticky z-20 -mx-4 md:-mx-6 px-4 md:px-6 py-2 space-y-2 bg-zap-lightest border-b border-slate-200" style={{ top: "var(--hdr, 64px)" }}>
      <p className="text-sm text-slate-600">
        A dependency matrix: each row depends on the columns where it has a mark.{max > 1 && " The darker the mark, the more references."} With the modules in layers, dependencies come first, so
        a layered design keeps every mark on one side of the diagonal. <span className="mx-orange font-semibold">Orange marks</span> are modules that depend on each other in a loop (a cycle).
        Click a mark to show its details below the matrix. Faded italic names have a blank row (they depend on nothing shown) or a blank column (nothing shown depends on them).
        {scope && <ScopeNote>Only the modules {scope.display} changed, and the links between them.</ScopeNote>}
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Link types</legend>
          <span className="text-slate-600">Links:</span>
          {TYPES.map(t => (
            <label key={t} className="inline-flex items-center gap-1 text-slate-700">
              <input type="checkbox" checked={types.has(t)} onChange={() => toggleType(t)} />{t.toLowerCase().replace(/_/g, " ")}
            </label>
          ))}
        </fieldset>
        <label className="text-slate-600">Order{" "}
          <select className="border border-slate-300 rounded px-2.5 py-1 bg-white text-sm" value={sort} onChange={e => put({ msort: e.target.value === "depth" ? "" : e.target.value })}>
            {SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {!scope && <label className="inline-flex items-center gap-1 text-slate-700">
          <input type="checkbox" checked={all} onChange={e => put({ mall: e.target.checked ? "1" : "" })} />Show modules with no links
        </label>}
        <span className="text-slate-500">{plural(order.length, "module")} shown{m.hidden > 0 && <>, {m.hidden} with no links hidden</>} · {plural(cellList.length, "link pair")}</span>
      </div>
      </div>
      {order.length === 0 ? <p className="text-sm italic text-slate-500">No links of these types.</p> : (
        <div ref={wrap} className="relative">
          <div className="overflow-x-auto md:overflow-visible">          {/* the tooltip sits outside this box: inside it, a tip near the edge made the box scroll and the page jump */}
          {/* wide screens: the column names are a separate strip that sticks under the controls; narrow screens keep them in the chart */}
          <svg viewBox={`0 0 ${W} ${gutter}`} aria-hidden="true" className="hidden md:block sticky z-10 w-full h-auto select-none bg-zap-lightest" style={{ top: `calc(var(--hdr, 64px) + ${headH}px)` }}>
            {cross && <rect x={gutter + cross.col * CELL} y={0} width={CELL} height={gutter} className="mx-cross" />}
            {order.map((v, k) => <g key={v}>{colLabel(k)}</g>)}
          </svg>
          <svg viewBox={`0 ${gutter} ${W} ${H - gutter}`} style={{ minWidth: Math.min(W, 640) }} className="block w-full h-auto select-none" role="group"
            aria-label={`Dependency matrix of ${order.length} modules: rows depend on columns; a table of the links follows`}>
            {order.map((_, k) => k % 2 === 0 && <rect key={k} x={gutter} y={gutter + k * CELL} width={size} height={CELL} className="mx-band" />)}
            <path className="mx-grid" fill="none" strokeWidth={1} vectorEffect="non-scaling-stroke"
              d={Array.from({ length: order.length + 1 }, (_, k) => `M${gutter + k * CELL} ${gutter}V${gutter + size}M${gutter} ${gutter + k * CELL}H${gutter + size}`).join("")} />
            <rect x={gutter} y={gutter} width={size} height={size} fill="none" className="stroke-slate-400" strokeWidth={1} />
            {order.map((_, k) => <rect key={`d${k}`} x={gutter + k * CELL} y={gutter + k * CELL} width={CELL} height={CELL} className="mx-diag" />)}
            {cross && <rect x={gutter} y={gutter + cross.row * CELL} width={size} height={CELL} className="mx-cross" pointerEvents="none" />}
            {cross && <rect x={gutter + cross.col * CELL} y={gutter} width={CELL} height={size} className="mx-cross" pointerEvents="none" />}
            {cellList.map(([key, c]) => {
              const s = Math.floor(key / n), t = key % n, cyc = m.comp[s] === m.comp[t] && m.cyclic(s);
              return <rect key={key} x={gutter + at.get(t)! * CELL + 1} y={gutter + at.get(s)! * CELL + 1} width={CELL - 2} height={CELL - 2} rx={1.5}
                className={cyc ? "fill-orange-500" : "mx-mark"} fillOpacity={level(c.count)}
                stroke={`${graph.nodes[s]}>${graph.nodes[t]}` === picked ? "currentColor" : "none"} strokeWidth={1.5} />;
            })}
            {order.map((v, k) => {
              const href = routeForEntity(graph.nodes[v]);
              const row = <text x={gutter - 4} y={gutter + k * CELL + CELL - 2.5} textAnchor="end" fontSize="8.5" fill="currentColor" className="text-slate-700" opacity={outs.has(v) ? 1 : 0.5} fontStyle={outs.has(v) ? undefined : "italic"}>{rowNote(v) && <title>{rowNote(v)}</title>}{names[k]}</text>;
              return href ? <g key={v}><Link to={href}>{row}</Link><g className="md:hidden"><Link to={href}>{colLabel(k)}</Link></g></g> : <g key={v}>{row}<g className="md:hidden">{colLabel(k)}</g></g>;
            })}
            <rect x={gutter} y={gutter} width={size} height={size} fill="transparent" style={{ cursor: "pointer" }} onMouseMove={onMove} onMouseLeave={() => { setTip(null); setCross(null); }} onClick={onClick} />
          </svg>
          </div>
          {tip && (
            <div role="tooltip" className="pointer-events-none absolute z-10 rounded bg-slate-800 text-white text-xs px-2 py-1 shadow max-w-xs"
              style={{ left: tip.x > (wrap.current?.clientWidth ?? 0) * 0.55 ? tip.x - 12 : tip.x + 12, top: tip.y + 12, transform: tip.x > (wrap.current?.clientWidth ?? 0) * 0.55 ? "translateX(-100%)" : undefined }}>{tip.text}</div>
          )}
        </div>
      )}
      {pcell && (
        <div className="rounded border border-slate-300 bg-white px-3 py-2 text-sm space-y-1" role="region" aria-label="Selected link">
          <p>{describe(pi, pj, pcell)}.</p>
          <p className="flex flex-wrap gap-x-4">
            <Link className="text-indigo-600 hover:underline" to={routeForEntity(graph.nodes[pi]) ?? "/graph"}>Open {labelOf(graph.nodes[pi])}</Link>
            <Link className="text-indigo-600 hover:underline" to={routeForEntity(graph.nodes[pj]) ?? "/graph"}>Open {labelOf(graph.nodes[pj])}</Link>
            <Link className="text-indigo-600 hover:underline" to={`/graph?sel=${graph.nodes[pi]}`}>Show {labelOf(graph.nodes[pi])} in the Code graph</Link>
          </p>
        </div>
      )}
      <section aria-labelledby="cycles-h" className="text-sm">
        <h3 id="cycles-h" className="font-semibold">Dependency cycles</h3>
        {cycles.length === 0 ? <p className="text-slate-600">No cycles among modules with these link types.</p> : (
          <ul className="mt-1 space-y-1">
            {cycles.map(c => {
              const links = cellList.filter(([key]) => c.includes(Math.floor(key / n)) && c.includes(key % n))
                .map(([key, cell]) => ({ s: Math.floor(key / n), t: key % n, cell })).sort((a, b) => at.get(a.s)! - at.get(b.s)! || at.get(a.t)! - at.get(b.t)!);
              return (
                <li key={c[0]}>
                  <span className="text-slate-500">{plural(c.length, "module")}:</span> {c.map(v => labelOf(graph.nodes[v])).join(", ")}
                  <p className="text-slate-600 mt-1">Every module here reaches every other through these links (a link is a module depending on, or calling, the one after the arrow):</p>
                  <ul className="mt-1 ml-4 list-disc space-y-0.5">
                    {links.map(l => (
                      <li key={`${l.s}>${l.t}`}>
                        <button type="button" className="text-indigo-600 hover:underline text-left" onClick={() => put({ mcell: `${graph.nodes[l.s]}>${graph.nodes[l.t]}` })}>
                          {labelOf(graph.nodes[l.s])} → {labelOf(graph.nodes[l.t])}
                        </button>
                        : {Object.entries(l.cell.by).map(([k, v]) => `${k.toLowerCase().replace(/_/g, " ")} ${v}`).join(", ")}
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <details className="text-sm" onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer text-indigo-600">Table: links between modules</summary>
        {open && (
          <div className="overflow-x-auto mt-2">
            <table className="text-sm border-collapse" aria-label="Links between modules">
              <thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="pr-4 pb-1">Module</th><th className="pr-4 pb-1">Depends on</th><th className="pr-4 pb-1">References</th><th className="pb-1">By type</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ s, t, c }) => (
                  <tr key={`${s}-${t}`}>
                    <td className="pr-4">{labelOf(graph.nodes[s])}</td><td className="pr-4">{labelOf(graph.nodes[t])}</td>
                    <td className="pr-4 tabular-nums">{c.count}</td>
                    <td>{Object.entries(c.by).map(([k, v]) => `${k.toLowerCase().replace(/_/g, " ")} ${v}`).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </div>
  );
}

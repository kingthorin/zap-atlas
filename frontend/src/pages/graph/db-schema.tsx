import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AddOn, DbColumn, DbEdge, DbSchema, DbTable, Repo, githubBlob, loadAddons, loadDbSchemas, loadRepos } from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";
import { idPath, qv } from "../../lib/routes";
import PrBox, { usePrOverlay } from "./pr-box";

const ALL = "all", OVERLAY = "overlay";
const W = 230, HEAD = 22, ROW = 15, GAP_X = 90, GAP_Y = 22, PAD = 12;
let ctx: CanvasRenderingContext2D | null | undefined;
/** Rendered text width in px: measured on a canvas (names are upper case and bold, wider than an average character), estimated if that is unavailable. */
const textWidth = (text: string, px: number, bold = false) => {
  if (ctx === undefined) ctx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * px * (bold ? 0.75 : 0.62);
  ctx.font = `${bold ? 700 : 400} ${px}px ui-sans-serif, system-ui, sans-serif`;
  return ctx.measureText(text).width;
};
/** A table is at least W wide, wider when its name, or a column name and its type, need it. */
const tableWidth = (t: DbTable) => Math.ceil(Math.max(W, textWidth(t.name + (t.external ? "  (core)" : ""), 12, true) + 20,
  ...t.columns.map(c => textWidth(c.name, 10, c.pk) + textWidth("PK  " + c.type.replace(/\(.*\)/, ""), 9) + 28)));
const height = (t: DbTable) => HEAD + t.columns.length * ROW + 6;

interface Placed { table: DbTable; x: number; y: number; layer: number; w: number }
interface Cluster { id: string; title: string; x: number; y: number; w: number; h: number }
interface Layout { placed: Map<string, Placed>; width: number; heightPx: number; clusters: Cluster[] }

/** Tables in columns, left to right: a table sits to the right of the tables it points at; tables with no edges go in the last column. */
function layout(schema: DbSchema): Layout {
  const out = new Map<string, string[]>();
  const edges = schema.edges.filter(e => e.from !== e.to);      // a table pointing at itself (a parent column) does not move it
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const linked = new Set(edges.flatMap(e => [e.from, e.to]));
  const layer = new Map<string, number>();
  const depth = (id: string, seen: Set<string>): number => {
    if (layer.has(id)) return layer.get(id)!;
    if (seen.has(id)) return 0;                                  // a cycle: stop
    seen.add(id);
    const d = Math.max(-1, ...(out.get(id) ?? []).map(t => depth(t, seen))) + 1;
    layer.set(id, d);
    return d;
  };
  for (const t of schema.tables) if (linked.has(t.id)) depth(t.id, new Set());
  const loose = schema.tables.some(t => !linked.has(t.id));
  const last = layer.size ? Math.max(...layer.values()) + (loose ? 1 : 0) : 0;      // no edges at all: one column, not an empty one first
  for (const t of schema.tables) if (!linked.has(t.id)) layer.set(t.id, last);
  const columns = new Map<number, DbTable[]>();
  for (const t of schema.tables) columns.set(layer.get(t.id)!, [...(columns.get(layer.get(t.id)!) ?? []), t]);
  const placed = new Map<string, Placed>();
  let heightPx = 0;
  const colW = (l: number) => Math.max(W, ...(columns.get(l) ?? []).map(tableWidth));    // every table in a column is as wide as the widest
  const colX: number[] = [];
  for (let l = 0, x = PAD; l <= last; l++) { colX[l] = x; x += colW(l) + GAP_X; }
  for (const [l, list] of columns) {
    let y = PAD;
    for (const t of [...list].sort((a, b) => a.name.localeCompare(b.name))) {
      placed.set(t.id, { table: t, x: colX[l], y, layer: l, w: colW(l) });
      y += height(t) + GAP_Y;
    }
    heightPx = Math.max(heightPx, y);
  }
  return { placed, width: colX[last] + colW(last) + PAD, heightPx: heightPx + PAD, clusters: [] };
}

const TITLE = 20, GAP_C = 40, MAX_ROW = 1900;
/** Core on the left and each add-on's tables as a labelled cluster, packed in rows to its right, so the few links from add-ons to core cross between clusters. */
function layoutAll(schemas: DbSchema[]): Layout {
  const sub = schemas.map(sc => {
    const ids = new Set(sc.tables.map(t => t.id));
    return { sc, lay: layout({ ...sc, edges: sc.edges.filter(e => ids.has(e.from) && ids.has(e.to)) }) };
  });
  const placed = new Map<string, Placed>(), clusters: Cluster[] = [];
  const put = (c: (typeof sub)[number], ox: number, oy: number) => {
    for (const [id, pl] of c.lay.placed) placed.set(id, { ...pl, x: pl.x + ox, y: pl.y + oy + TITLE });
    clusters.push({ id: c.sc.id, title: c.sc.title, x: ox, y: oy, w: c.lay.width, h: c.lay.heightPx + TITLE });
  };
  const [core, ...addons] = sub;
  put(core, 0, 0);
  addons.sort((a, b) => b.lay.heightPx - a.lay.heightPx);
  const x0 = core.lay.width + GAP_C * 2;
  let x = x0, y = 0, rowH = 0, width = x0;
  for (const c of addons) {
    if (x > x0 && x + c.lay.width > MAX_ROW) { x = x0; y += rowH + GAP_C; rowH = 0; }
    put(c, x, y);
    x += c.lay.width + GAP_C; rowH = Math.max(rowH, c.lay.heightPx + TITLE); width = Math.max(width, x - GAP_C);
  }
  return { placed, width, heightPx: Math.max(core.lay.heightPx + TITLE, y + rowH), clusters };
}

const rowY = (p: Placed, col: string) => p.y + HEAD + Math.max(0, p.table.columns.findIndex(c => c.name === col)) * ROW + ROW / 2;

function edgePaths(e: DbEdge, placed: Map<string, Placed>): string[] {
  const a = placed.get(e.from), b = placed.get(e.to);
  if (!a || !b) return [];
  return e.columns.map(([fromCol, toCol]) => {
    const y1 = rowY(a, fromCol), y2 = rowY(b, toCol);
    if (b.x + b.w <= a.x) { const x1 = a.x, x2 = b.x + b.w, dx = Math.max(30, (x1 - x2) / 2); return `M${x1},${y1} C${x1 - dx},${y1} ${x2 + dx},${y2} ${x2},${y2}`; }
    if (b.x >= a.x + a.w) { const x1 = a.x + a.w, x2 = b.x, dx = Math.max(30, (x2 - x1) / 2); return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`; }
    const x = a.x + a.w; return `M${x},${y1} C${x + 40},${y1} ${x + 40},${y2} ${x},${y2}`;      // same column: loop out on the right
  });
}

/** A link between the overlaid repository's table (right of core) and a core table, routed round the tables: out of the overlay table's left side, down to a channel under the diagram, along it, then up the gap beside the core table's right side. */
function overPaths(e: DbEdge, placed: Map<string, Placed>, mine: Set<string>, channel: number, k: number): string[] {
  const a = placed.get(e.from), b = placed.get(e.to);
  if (!a || !b) return [];
  const [ext, core, extIsFrom] = mine.has(e.from) ? [a, b, true] as const : [b, a, false] as const;
  return e.columns.map(([fromCol, toCol], j) => {
    const ey = rowY(ext, extIsFrom ? fromCol : toCol), ty = rowY(core, extIsFrom ? toCol : fromCol);
    const n = k * 3 + j, ex = ext.x - 8 - (n % 5) * 3, cx = core.x + core.w + 8 + (n % 5) * 3, cy = channel + (n % 12) * 5;
    return `M${ext.x},${ey} L${ex},${ey} L${ex},${cy} L${cx},${cy} L${cx},${ty} L${core.x + core.w},${ty}`;
  });
}

/** The Database view: ZAP's tables as an entity-relationship diagram, derived from the schema scripts and the Java classes that create the tables. */
export default function DbSchemaView() {
  const [params, setParams] = useSearchParams();
  const [loaded, setSchemas] = useState<DbSchema[] | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [addons, setAddons] = useState<AddOn[]>([]);
  const [error, setError] = useState("");
  const { mapping: prMap } = usePrOverlay();                                 // a pull request in the address: the tables whose files it changes are outlined
  const prTables = prMap && prMap.tables.size > 0 ? prMap.tables : null;
  // A repository Atlas does not hold, whose Flyway migrations or JDO classes were read: its tables are one more schema, shown first.
  const schemas = useMemo(() => (loaded ? (prMap?.schema ? [loaded[0], prMap.schema, ...loaded.slice(1)] : loaded) : null), [loaded, prMap]);
  useEffect(() => {
    Promise.all([loadDbSchemas(), loadRepos(), loadAddons()]).then(([s, r, a]) => { setSchemas(s); setRepos(r); setAddons(a); }).catch(e => setError(e.message));
  }, []);

  const overlay = params.get("schema") === OVERLAY && !!prMap?.schema;            // core and the pull request's or repository's tables only
  const all = params.get("schema") === ALL || overlay;
  const group = useMemo(() => (schemas ? (overlay ? [schemas[0], prMap!.schema!] : schemas) : null), [schemas, overlay, prMap]);
  const base = all ? undefined : schemas?.find(s => s.id === params.get("schema")) ?? (prMap?.schema ? prMap.schema : schemas?.[0]);
  // A table another schema owns (an add-on pointing at a core table) is drawn as a stub with only the columns the link uses.
  // In the combined view a table is named by its database, core.ALERT and oast.ALERT, because names repeat across add-ons.
  const named = useMemo(() => group?.map(s => ({ ...s, tables: s.tables.map(t => ({ ...t, name: `${s.id === "zaproxy" ? "core" : s.id.startsWith("pr:") ? s.id.split("/").pop() : s.id.split(":").pop()}.${t.name}` })) })), [group]);
  const schema = useMemo(() => {
    if (all && group && named) {
      const seen = new Set<string>();
      const edges = group.flatMap(s => s.edges).filter(e => { const k = `${e.from}>${e.to}`; return !seen.has(k) && seen.add(k); });
      return { id: overlay ? OVERLAY : ALL, repository: "", title: overlay ? "Core and overlay" : "All schemas", tables: named.flatMap(s => s.tables), edges } as DbSchema;
    }
    if (!base || !schemas) return undefined;
    const own = new Set(base.tables.map(t => t.id)), stubs = new Map<string, DbTable>();
    for (const e of base.edges) for (const end of [e.from, e.to]) {
      if (own.has(end)) continue;
      const src = schemas.flatMap(s => s.tables).find(t => t.id === end);
      if (!src) continue;
      const used = new Set(base.edges.filter(x => x.from === end || x.to === end).flatMap(x => x.columns.map(c => (x.from === end ? c[0] : c[1]))));
      stubs.set(end, { ...src, external: true, columns: src.columns.filter(c => used.has(c.name)) });
    }
    return { ...base, tables: [...base.tables, ...stubs.values()] };
  }, [base, schemas, group, named, all, overlay]);
  const lay = useMemo(() => (schema && named ? (all ? layoutAll(named) : layout(schema)) : null), [schema, named, all]);
  const keyOf = (t: DbTable) => t.name;
  // A bare name or an id in the address (older links) still finds its table in the combined view: core's table first, then a name only one table has.
  const want = params.get("table") ?? "";
  const selected = (schema?.tables.find(t => t.name === want && !t.external)
    ?? (all ? schema?.tables.find(t => t.id === want) ?? schema?.tables.find(t => t.name === `core.${want}`) ?? (schema?.tables.filter(t => t.name.endsWith(`.${want}`)).length === 1 ? schema?.tables.find(t => t.name.endsWith(`.${want}`)) : undefined) : undefined)) ?? null;
  const pick = (name: string, schemaId?: string) => setParams(p => {
    const q = new URLSearchParams(p);
    if (schemaId && schemaId !== base?.id && !all) { q.set("schema", schemaId); q.set("table", name); return q; }
    name && name !== (selected && keyOf(selected)) ? q.set("table", name) : q.delete("table");
    return q;
  });
  const choose = (id: string) => setParams(() => {
    const q = new URLSearchParams({ tab: "db" });                  // keep the container's tab, or the page falls back to the code graph
    if (id !== (prMap?.schema ?? schemas?.[0])?.id) q.set("schema", id);
    if (params.get("pr")) q.set("pr", params.get("pr")!);
    return q;
  });

  if (error) return <ErrorBox message={error} />;
  if (!schemas || !schema || !lay) return schemas ? <p className="text-sm text-slate-600">No database tables were found.</p> : <Loading />;
  const ownerSchema = (t: DbTable | null) => (t ? schemas.find(x => x.tables.some(y => y.id === t.id)) : undefined);
  const repo = repos.find(r => r.name === (all ? ownerSchema(selected)?.repository : schema.repository));
  const addon = !all && schema.module ? addons.find(a => a.module === schema.module) : undefined;
  const schemaOf = (t: DbTable) => schemas!.find(x => x.tables.some(y => y.id === t.id))?.id;
  const heading = overlay ? `Core and ${prMap!.schema!.title}` : all ? "All databases: core and add-ons" : schema.id.startsWith("pr:") ? `${schema.title} database` : schema.module ? `${addon?.name ?? schema.title} add-on database` : `${schema.title} database`;
  const overlayIds = new Set(prMap?.schema?.tables.map(t => t.id) ?? []);   // links between the overlaid repository and core are indigo and drawn over the tables, so they do not vanish behind them
  const isOver = (e: DbEdge) => overlayIds.has(e.from) !== overlayIds.has(e.to);
  const overCount = schema.edges.filter(isOver).reduce((n, e) => n + e.columns.length, 0), extra = overCount ? 16 + 5 * Math.min(12, overCount) : 0;                // room for the channel the overlay links run along
  const touches = (e: DbEdge) => !!selected && (e.from === selected.id || e.to === selected.id);
  const nameOf = (id: string) => schema.tables.find(t => t.id === id)?.name ?? id;
  const related = selected ? schema.edges.filter(touches) : [];
  const fkCols = new Map<string, Map<string, DbEdge["kind"]>>();
  for (const e of schema.edges) for (const [c] of e.columns) { const m = fkCols.get(e.from) ?? fkCols.set(e.from, new Map()).get(e.from)!; if (m.get(c) !== "declared") m.set(c, e.kind); }
  const tag = (t: DbTable, c: DbColumn) => c.pk ? "PK" : fkCols.get(t.id)?.get(c.name) === "declared" ? "FK" : fkCols.get(t.id)?.has(c.name) ? "~FK" : c.identity ? "ID" : "";

  return (
    <div className="space-y-3">
      <div>
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-bold">{heading}</h1>
          <label className="text-sm">Schema{" "}
            <select aria-label="Schema" className="border border-slate-300 rounded px-2 py-1 bg-white" value={overlay ? OVERLAY : all ? ALL : base!.id} onChange={e => choose(e.target.value)}>
              {schemas.map(s => <option key={s.id} value={s.id}>{`${s.title} (${s.tables.length})`}</option>)}
              {prMap?.schema && <option value={OVERLAY}>{`Core and ${prMap.schema.title} (${schemas[0].tables.length + prMap.schema.tables.length})`}</option>}
              <option value={ALL}>All (core and add-ons) ({schemas.reduce((n, s) => n + s.tables.length, 0)})</option>
            </select>
          </label>
          <PrBox inline />
          {addon && <Link className="text-sm text-indigo-600 hover:underline" to={`/addon/${idPath(addon.id)}`}>{addon.name} add-on page</Link>}
        </div>
        <p className="text-sm text-slate-600">
          {overlay ? "Core on the left and the overlaid repository's tables beside it. " : all ? "Every table, grouped by the add-on that creates it, with core on the left. " : null}The tables {overlay ? "ZAP and the overlaid repository create" : schema.id.startsWith("pr:") ? `${schema.title} defines` : schema.module ? "this add-on creates" : "ZAP creates"}, read from the schema scripts, migrations, and the Java classes that run <code>CREATE TABLE</code>, not from a running database.
          Solid lines are declared foreign keys; dashed lines are inferred from a column named like another table's key (for example <code>SOURCEHISTORYID</code> and <code>HISTORYID</code>), and the core schema declares none.
          {schema.module && " Dotted boxes are core tables the add-on's tables point at."}
          Select a table to see its columns, files, and links.
        </p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-2">
        <svg role="group" aria-label={`${schema.tables.length} tables and ${schema.edges.length} relationships`} viewBox={`0 0 ${lay.width} ${lay.heightPx + extra}`} style={{ minWidth: Math.min(lay.width, 900), maxWidth: lay.width }} className="w-full h-auto select-none">
          {lay.clusters.map(c => (
            <g key={c.id}>
              <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={8} className="db-cluster" />
              <text x={c.x + 8} y={c.y + 14} fontSize={11} fontWeight={700} className="db-muted db-link" role="link" tabIndex={0} aria-label={`${c.title}, show only this database`} onClick={() => choose(c.id)}
                onKeyDown={e => { if (e.key === "Enter") choose(c.id); }}><title>Show only this database</title>{c.title}</text>
            </g>
          ))}
          <g fill="none" strokeWidth={1.4} pointerEvents="none">
            {schema.edges.filter(e => isOver(e) === false).map((e, i) => edgePaths(e, lay.placed).map((d, j) => (
              <path key={`${i}-${j}`} d={d} className={touches(e) ? "stroke-amber-600" : false ? "stroke-indigo-500" : "stroke-slate-400"} strokeDasharray={e.kind === "inferred" ? "5 4" : undefined}
                strokeWidth={touches(e) ? 2.4 : isOver(e) ? 2 : 1.4} opacity={selected && !touches(e) ? 0.25 : 1}><title>{nameOf(e.from)}.{e.columns[j][0]} to {nameOf(e.to)}.{e.columns[j][1]} ({e.kind})</title></path>
            )))}
          </g>
          {[...lay.placed.values()].map(({ table: t, x, y, w }) => {
            const on = selected?.id === t.id, hit = !!prTables?.has(t.id), dim = (selected && !on && !related.some(e => e.from === t.id || e.to === t.id)) || (prTables && !selected && !hit && !t.external && !overlay);
            return (
              <g key={t.id} transform={`translate(${x},${y})`} opacity={dim ? 0.4 : 1}>
                <rect className={`db-box ${on ? "db-on" : ""} ${hit ? "db-pr" : ""} ${t.external ? "db-ext" : ""}`} width={w} height={height(t)} rx={5}>{hit && <title>Changed by the pull request: {prTables!.get(t.id)!.join(", ")}</title>}</rect>
                <rect className="db-head" width={w} height={HEAD} rx={5} />
                <text aria-hidden="true" x={8} y={15} fontSize={12} fontWeight={700} className="db-head-text">{t.name}{t.external ? "  (core)" : ""}</text>
                {t.columns.map((c, i) => (
                  <g key={c.name} transform={`translate(0,${HEAD + i * ROW})`}>
                    <text aria-hidden="true" x={8} y={11} fontSize={10} className="db-text" fontWeight={c.pk ? 700 : 400}>{c.name}</text>
                    <text aria-hidden="true" x={w - 8} y={11} fontSize={9} textAnchor="end" className="db-muted">{tag(t, c) ? `${tag(t, c)}  ` : ""}{c.type.replace(/\(.*\)/, "")}</text>
                  </g>
                ))}
                <rect width={w} height={height(t)} rx={5} fill="transparent" role="button" tabIndex={0} aria-pressed={on} aria-label={t.external ? `Core table ${t.name}, open it` : `Table ${t.name}, ${t.columns.length} columns`}
                  onClick={() => pick(keyOf(t), t.external ? schemaOf(t) : undefined)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(keyOf(t), t.external ? schemaOf(t) : undefined); } }} style={{ cursor: "pointer", outline: "none" }} />
              </g>
            );
          })}
          <g fill="none" strokeWidth={1.4} pointerEvents="none">
            {schema.edges.filter(e => isOver(e) === true).map((e, i) => overPaths(e, lay.placed, overlayIds, lay.heightPx + 8, i).map((d, j) => (
              <path key={`${i}-${j}`} d={d} className={touches(e) ? "stroke-amber-600" : true ? "stroke-indigo-500" : "stroke-slate-400"} strokeDasharray={e.kind === "inferred" ? "5 4" : undefined}
                strokeWidth={touches(e) ? 2.4 : isOver(e) ? 2 : 1.4} opacity={selected && !touches(e) ? 0.25 : 1}><title>{nameOf(e.from)}.{e.columns[j][0]} to {nameOf(e.to)}.{e.columns[j][1]} ({e.kind})</title></path>
            )))}
          </g>
        </svg>
      </div>
      <p className="text-xs text-slate-500">PK primary key, FK declared foreign key, ~FK inferred from the column name, ID generated identity.</p>
      {selected && (
        <section aria-label={`Table ${selected.name}`} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-sm">
          <h2 className="text-lg font-semibold">{selected.name}</h2>
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="pb-1">Column</th><th className="pb-1">Type</th><th className="pb-1">Key</th><th className="pb-1">Null</th><th className="pb-1">Default</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {selected.columns.map(c => (<tr key={c.name}><td className="py-0.5 font-mono">{c.name}</td><td>{c.type}</td><td>{tag(selected, c)}</td><td>{c.nullable ? "yes" : "no"}</td><td className="font-mono">{c.default ?? ""}</td></tr>))}
            </tbody>
          </table></div>
          {related.length > 0 && (
            <ul className="space-y-0.5">
              {related.map((e, i) => (
                <li key={i}>{e.from === selected.id ? <>Refers to <button className="text-indigo-600 hover:underline" onClick={() => pick(nameOf(e.to), schemaOf(schema.tables.find(t => t.id === e.to)!))}>{nameOf(e.to)}</button></> : <>Referred to by <button className="text-indigo-600 hover:underline" onClick={() => pick(nameOf(e.from), schemaOf(schema.tables.find(t => t.id === e.from)!))}>{nameOf(e.from)}</button></>}
                  {" "}via {e.columns.map(([a, b]) => a === b ? a : `${a} = ${b}`).join(", ")} <span className="text-slate-500">({e.kind})</span></li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {selected.owner && repo && <span>Used by <a className="text-indigo-600 hover:underline" href={githubBlob(repo, selected.owner)}>{selected.owner.split("/").pop()}</a>{" "}
              <Link className="text-indigo-600 hover:underline" to={`/lineage?repo=${schema.repository}&path=${qv(selected.owner)}`}>lineage</Link></span>}
            {repo && selected.files.map(f => <span key={f}>Defined in <a className="text-indigo-600 hover:underline" href={githubBlob(repo, f)}>{f.split("/").pop()}</a></span>)}
          </div>
        </section>
      )}
    </div>
  );
}

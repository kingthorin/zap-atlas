import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DbColumn, DbEdge, DbSchema, DbTable, Repo, githubBlob, loadDbSchemas, loadRepos } from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";

const W = 230, HEAD = 22, ROW = 15, GAP_X = 90, GAP_Y = 22, PAD = 12;
const height = (t: DbTable) => HEAD + t.columns.length * ROW + 6;

interface Placed { table: DbTable; x: number; y: number; layer: number }

/** Tables in columns, left to right: a table sits to the right of the tables it points at; tables with no edges go in the last column. */
function layout(schema: DbSchema): { placed: Map<string, Placed>; width: number; heightPx: number } {
  const out = new Map<string, string[]>();
  for (const e of schema.edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const linked = new Set(schema.edges.flatMap(e => [e.from, e.to]));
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
  const last = Math.max(0, ...layer.values()) + (schema.tables.some(t => !linked.has(t.id)) ? 1 : 0);
  for (const t of schema.tables) if (!linked.has(t.id)) layer.set(t.id, last);
  const columns = new Map<number, DbTable[]>();
  for (const t of schema.tables) columns.set(layer.get(t.id)!, [...(columns.get(layer.get(t.id)!) ?? []), t]);
  const placed = new Map<string, Placed>();
  let heightPx = 0;
  for (const [l, list] of columns) {
    let y = PAD;
    for (const t of [...list].sort((a, b) => a.name.localeCompare(b.name))) {
      placed.set(t.id, { table: t, x: PAD + l * (W + GAP_X), y, layer: l });
      y += height(t) + GAP_Y;
    }
    heightPx = Math.max(heightPx, y);
  }
  return { placed, width: PAD * 2 + (last + 1) * W + last * GAP_X, heightPx: heightPx + PAD };
}

const rowY = (p: Placed, col: string) => p.y + HEAD + Math.max(0, p.table.columns.findIndex(c => c.name === col)) * ROW + ROW / 2;

function edgePaths(e: DbEdge, placed: Map<string, Placed>): string[] {
  const a = placed.get(e.from), b = placed.get(e.to);
  if (!a || !b) return [];
  return e.columns.map(([fromCol, toCol]) => {
    const y1 = rowY(a, fromCol), y2 = rowY(b, toCol);
    if (b.layer < a.layer) { const x1 = a.x, x2 = b.x + W, dx = Math.max(30, (x1 - x2) / 2); return `M${x1},${y1} C${x1 - dx},${y1} ${x2 + dx},${y2} ${x2},${y2}`; }
    if (b.layer > a.layer) { const x1 = a.x + W, x2 = b.x, dx = Math.max(30, (x2 - x1) / 2); return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`; }
    const x = a.x + W; return `M${x},${y1} C${x + 40},${y1} ${x + 40},${y2} ${x},${y2}`;      // same column: loop out on the right
  });
}

/** The Database view: ZAP's tables as an entity-relationship diagram, derived from the schema scripts and the Java classes that create the tables. */
export default function DbSchemaView() {
  const [params, setParams] = useSearchParams();
  const [schemas, setSchemas] = useState<DbSchema[] | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { Promise.all([loadDbSchemas(), loadRepos()]).then(([s, r]) => { setSchemas(s); setRepos(r); }).catch(e => setError(e.message)); }, []);

  const schema = schemas?.find(s => s.id === params.get("schema")) ?? schemas?.[0];
  const lay = useMemo(() => (schema ? layout(schema) : null), [schema]);
  const selected = schema?.tables.find(t => t.name === params.get("table")) ?? null;
  const pick = (name: string) => setParams(p => { const q = new URLSearchParams(p); name && name !== selected?.name ? q.set("table", name) : q.delete("table"); return q; });

  if (error) return <ErrorBox message={error} />;
  if (!schemas || !schema || !lay) return schemas ? <p className="text-sm text-slate-600">No database tables were found.</p> : <Loading />;
  const repo = repos.find(r => r.name === schema.repository);
  const touches = (e: DbEdge) => !!selected && (e.from === selected.id || e.to === selected.id);
  const nameOf = (id: string) => schema.tables.find(t => t.id === id)?.name ?? id;
  const related = selected ? schema.edges.filter(touches) : [];
  const fkCols = new Map<string, Map<string, DbEdge["kind"]>>();
  for (const e of schema.edges) for (const [c] of e.columns) { const m = fkCols.get(e.from) ?? fkCols.set(e.from, new Map()).get(e.from)!; if (m.get(c) !== "declared") m.set(c, e.kind); }
  const tag = (t: DbTable, c: DbColumn) => c.pk ? "PK" : fkCols.get(t.id)?.get(c.name) === "declared" ? "FK" : fkCols.get(t.id)?.has(c.name) ? "~FK" : c.identity ? "ID" : "";

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-2xl font-bold">{schema.title} database</h1>
        <p className="text-sm text-slate-600 max-w-3xl">
          The tables ZAP creates, read from the schema scripts and the Java classes that run <code>CREATE TABLE</code>, not from a running database.
          Solid lines are declared foreign keys; dashed lines are inferred from a column named like another table's key (for example <code>SOURCEHISTORYID</code> and <code>HISTORYID</code>), because the core schema declares none.
          Select a table to see its columns, files and links.
        </p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-2">
        <svg role="group" aria-label={`${schema.tables.length} tables and ${schema.edges.length} relationships`} viewBox={`0 0 ${lay.width} ${lay.heightPx}`} style={{ minWidth: Math.min(lay.width, 900) }} className="w-full h-auto select-none">
          <g fill="none" strokeWidth={1.4}>
            {schema.edges.map((e, i) => edgePaths(e, lay.placed).map((d, j) => (
              <path key={`${i}-${j}`} d={d} className={touches(e) ? "stroke-amber-600" : "stroke-slate-400"} strokeDasharray={e.kind === "inferred" ? "5 4" : undefined}
                strokeWidth={touches(e) ? 2.4 : 1.4} opacity={selected && !touches(e) ? 0.25 : 1}><title>{nameOf(e.from)}.{e.columns[j][0]} to {nameOf(e.to)}.{e.columns[j][1]} ({e.kind})</title></path>
            )))}
          </g>
          {[...lay.placed.values()].map(({ table: t, x, y }) => {
            const on = selected?.id === t.id, dim = selected && !on && !related.some(e => e.from === t.id || e.to === t.id);
            return (
              <g key={t.id} transform={`translate(${x},${y})`} role="button" tabIndex={0} aria-pressed={on} aria-label={`Table ${t.name}, ${t.columns.length} columns`}
                onClick={() => pick(t.name)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(t.name); } }} style={{ cursor: "pointer", outline: "none" }} opacity={dim ? 0.4 : 1}>
                <rect className={`db-box ${on ? "db-on" : ""}`} width={W} height={height(t)} rx={5} />
                <rect className="db-head" width={W} height={HEAD} rx={5} />
                <text x={8} y={15} fontSize={12} fontWeight={700} className="db-head-text">{t.name}</text>
                {t.columns.map((c, i) => (
                  <g key={c.name} transform={`translate(0,${HEAD + i * ROW})`}>
                    <text x={8} y={11} fontSize={10} className="db-text" fontWeight={c.pk ? 700 : 400}>{c.name}</text>
                    <text x={W - 8} y={11} fontSize={9} textAnchor="end" className="db-muted">{tag(t, c) ? `${tag(t, c)}  ` : ""}{c.type.replace(/\(.*\)/, "")}</text>
                  </g>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
      <p className="text-xs text-slate-500">PK primary key, FK declared foreign key, ~FK inferred from the column name, ID generated identity.</p>
      {selected && (
        <section aria-label={`Table ${selected.name}`} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-sm">
          <h2 className="text-lg font-semibold">{selected.name}</h2>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="pb-1">Column</th><th className="pb-1">Type</th><th className="pb-1">Key</th><th className="pb-1">Null</th><th className="pb-1">Default</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {selected.columns.map(c => (<tr key={c.name}><td className="py-0.5 font-mono">{c.name}</td><td>{c.type}</td><td>{tag(selected, c)}</td><td>{c.nullable ? "yes" : "no"}</td><td className="font-mono">{c.default ?? ""}</td></tr>))}
            </tbody>
          </table>
          {related.length > 0 && (
            <ul className="space-y-0.5">
              {related.map((e, i) => (
                <li key={i}>{e.from === selected.id ? <>Refers to <button className="text-indigo-600 hover:underline" onClick={() => pick(nameOf(e.to))}>{nameOf(e.to)}</button></> : <>Referred to by <button className="text-indigo-600 hover:underline" onClick={() => pick(nameOf(e.from))}>{nameOf(e.from)}</button></>}
                  {" "}via {e.columns.map(([a, b]) => a === b ? a : `${a} = ${b}`).join(", ")} <span className="text-slate-500">({e.kind})</span></li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {selected.owner && repo && <span>Used by <a className="text-indigo-600 hover:underline" href={githubBlob(repo, selected.owner)}>{selected.owner.split("/").pop()}</a>{" "}
              <Link className="text-indigo-600 hover:underline" to={`/lineage?repo=${schema.repository}&path=${encodeURIComponent(selected.owner)}`}>lineage</Link></span>}
            {repo && selected.files.map(f => <span key={f}>Defined in <a className="text-indigo-600 hover:underline" href={githubBlob(repo, f)}>{f.split("/").pop()}</a></span>)}
          </div>
        </section>
      )}
    </div>
  );
}

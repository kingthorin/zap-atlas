import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AddOn, Relationship, Symbol, filePathOf, isDeprecated, loadAddons } from "../lib/data";
import { routeForEntity } from "../lib/routes";
import { Loading, ErrorBox } from "./ui";
import { SortTh, useSort } from "./sortable";
import { idPath } from "../lib/routes";
import LineageLink from "./lineage-link";

const TYPE_KINDS = new Set(["class", "interface", "enum", "record", "annotation_type"]);
const EVIDENCE = ["resolved", "inferred", "syntactic"];
const PAGE = 100;

const chip = (on: boolean) =>
  `px-2 py-0.5 rounded text-xs border ${on ? "bg-zap-orange-deep text-white border-zap-orange-deep" : "bg-white text-slate-700 border-slate-300"}`;

function label(id: string): string {
  const p = id.split(":");
  return p[0] === "file" ? p.slice(3).join(":") : p.slice(2).join(":") || id;
}
function Entity({ id }: { id: string }) {
  const to = id.startsWith("file:") ? null : routeForEntity(id);
  return to ? <Link className="text-indigo-600 hover:underline break-all" to={to}>{label(id)}</Link> : <span className="break-all">{label(id)}</span>;
}

export function SymbolsTab({ symbols, dir, base }: { symbols: Symbol[]; dir: string; base: string }) {
  const [q, setQ] = useState("");
  const [typesOnly, setTypesOnly] = useState(true);
  const [shown, setShown] = useState(PAGE);
  const dq = useDeferredValue(q.trim().toLowerCase());
  const filtered = useMemo(() => symbols
    .filter(s => (!typesOnly || TYPE_KINDS.has(s.kind)) && (!dq || s.qualified_name.toLowerCase().includes(dq)) && filePathOf(s.file).startsWith(dir))
    .sort((a, b) => filePathOf(a.file).localeCompare(filePathOf(b.file)) || a.start_line - b.start_line), [symbols, typesOnly, dq, dir]);
  const { sorted: rows, sort, toggle } = useSort(filtered, {
    kind: s => s.kind, symbol: s => s.signature, file: s => filePathOf(s.file), lines: s => s.end_line - s.start_line + 1,
  });
  useEffect(() => setShown(PAGE), [dq, typesOnly, dir, sort]);
  let last = "";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <input type="search" placeholder="Filter symbols…" aria-label="Filter symbols" value={q} onChange={e => setQ(e.target.value)}
          className="w-full md:w-72 rounded border border-slate-200 bg-white px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-indigo-500" />
        <label className="text-slate-600"><input type="checkbox" checked={typesOnly} onChange={e => setTypesOnly(e.target.checked)} /> Types only</label>
        <span className="text-slate-500" aria-live="polite">{rows.length.toLocaleString()} symbols</span>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-sm border-collapse">
        <thead><tr className="text-left text-slate-500 border-b border-slate-200">
          <SortTh label="Kind" col="kind" sort={sort} toggle={toggle} className="pb-1 w-24" /><SortTh label="Symbol" col="symbol" sort={sort} toggle={toggle} className="pb-1" />
          <SortTh label="File" col="file" sort={sort} toggle={toggle} className="pb-1 pl-3" /><SortTh label="Lines" col="lines" sort={sort} toggle={toggle} className="pb-1 pl-3 text-right" />
        </tr></thead>
        <tbody>
          {rows.slice(0, shown).map(s => {
            const file = filePathOf(s.file), first = file !== last; last = file;
            return (
              <tr key={s.id} className={`hover:bg-slate-50 ${first ? "border-t border-slate-100" : ""}`}>
                <td className="py-0.5 pr-3 text-xs text-slate-400 whitespace-nowrap">{s.kind}</td>
                <td className="py-0.5 break-all">
                  <Link className="text-indigo-600 hover:underline" to={`/symbol/${idPath(s.id)}`}>{s.signature}</Link>
                  {isDeprecated(s) && <span className="ml-2 px-1 rounded bg-amber-100 text-amber-800 text-xs">deprecated</span>}
                </td>
                <td className="py-0.5 pl-3 font-mono text-[11px] text-slate-500 break-all" title={file}>{first ? file.slice(base.length).replace(/^\/?(src\/)?(main\/java\/)?/, "") : ""}
                  {first && <span className="block mt-0.5"><LineageLink repo={s.repository} path={file} /></span>}</td>
                <td className="py-0.5 pl-3 text-xs text-slate-500 whitespace-nowrap text-right">{s.start_line}-{s.end_line}</td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
      {rows.length > shown && <button className={chip(false)} onClick={() => setShown(shown + PAGE)}>Show more ({(rows.length - shown).toLocaleString()} remaining)</button>}
    </div>
  );
}

export function RelationshipsTab({ rels, dir }: { rels: Relationship[]; dir: string }) {
  const [types, setTypes] = useState<Set<string>>(new Set());
  const [evidence, setEvidence] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const dq = useDeferredValue(q.trim().toLowerCase());
  const inDir = useMemo(() => rels.filter(r => !r.source_file || r.source_file.startsWith(dir)), [rels, dir]);
  const typeCounts = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of inDir) c.set(r.type, (c.get(r.type) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [inDir]);
  const filtered = useMemo(() => inDir.filter(r =>
    (!types.size || types.has(r.type)) && (!evidence.size || evidence.has(r.evidence_type)) &&
    (!dq || r.source.toLowerCase().includes(dq) || r.target.toLowerCase().includes(dq))), [inDir, types, evidence, dq]);
  const { sorted: ordered, sort, toggle: sortBy } = useSort(filtered, {
    source: r => r.source, type: r => r.type, target: r => r.target, evidence: r => r.evidence_type, file: r => `${r.source_file ?? ""}:${String(r.source_line ?? 0).padStart(6, "0")}`,
  });
  useEffect(() => setPage(0), [types, evidence, dq, dir, sort]);
  const toggle = (set: Set<string>, v: string, put: (s: Set<string>) => void) => { const n = new Set(set); n.has(v) ? n.delete(v) : n.add(v); put(n); };
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input type="search" placeholder="Filter by source or target…" aria-label="Filter relationships" value={q} onChange={e => setQ(e.target.value)}
          className="w-full md:w-72 rounded border border-slate-200 bg-white px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-indigo-500" />
        <span className="text-slate-500" aria-live="polite">{filtered.length.toLocaleString()} of {inDir.length.toLocaleString()} relationships</span>
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Relationship type">
        {typeCounts.map(([t, n]) => <button key={t} aria-pressed={types.has(t)} className={chip(types.has(t))} onClick={() => toggle(types, t, setTypes)}>{t} ({n.toLocaleString()})</button>)}
      </div>
      <div className="flex flex-wrap gap-1 items-center" role="group" aria-label="Evidence">
        <span className="text-xs text-slate-500">Evidence:</span>
        {EVIDENCE.map(e => <button key={e} aria-pressed={evidence.has(e)} className={chip(evidence.has(e))} onClick={() => toggle(evidence, e, setEvidence)}>{e}</button>)}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead><tr className="text-left text-slate-500 border-b border-slate-200">
            <SortTh label="Source" col="source" sort={sort} toggle={sortBy} className="pb-1" /><SortTh label="Type" col="type" sort={sort} toggle={sortBy} className="pb-1 pl-3" />
            <SortTh label="Target" col="target" sort={sort} toggle={sortBy} className="pb-1 pl-3" /><SortTh label="Evidence" col="evidence" sort={sort} toggle={sortBy} className="pb-1 pl-3" />
            <SortTh label="File:Line" col="file" sort={sort} toggle={sortBy} className="pb-1 pl-3" />
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {ordered.slice(page * PAGE, (page + 1) * PAGE).map((r, i) => (
              <tr key={`${r.source}|${r.target}|${r.type}|${i}`} className="align-top">
                <td className="py-0.5 max-w-[28%]"><Entity id={r.source} /></td>
                <td className="py-0.5 pl-3 whitespace-nowrap">{r.type}</td>
                <td className="py-0.5 pl-3 max-w-[28%]"><Entity id={r.target} /></td>
                <td className="py-0.5 pl-3 text-slate-500">{r.evidence_type}</td>
                <td className="py-0.5 pl-3 text-[11px] font-mono text-slate-500 break-all">{r.source_file || "—"}{r.source_line != null ? `:${r.source_line}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <button className={chip(false)} disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page + 1} of {pages.toLocaleString()}</span>
        <button className={chip(false)} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

/** Edges between modules, from module_graph.json: all modules ranked, or one module's neighbours. */
export function DepsTab() {
  const [addons, setAddons] = useState<AddOn[] | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { loadAddons().then(setAddons).catch(e => setError(e.message)); }, []);
  const rows = useMemo(() => {
    const known = new Set((addons ?? []).map(a => a.id));
    const usedBy = new Map<string, string[]>();
    for (const a of addons ?? []) for (const d of a.dependencies) (usedBy.get(d) ?? usedBy.set(d, []).get(d)!).push(a.id);
    const usedOptionally = new Map<string, string[]>();
    for (const a of addons ?? []) for (const d of a.optional_dependencies ?? []) (usedOptionally.get(d) ?? usedOptionally.set(d, []).get(d)!).push(a.id);
    return (addons ?? []).map(a => ({ a, deps: a.dependencies, optional: a.optional_dependencies ?? [], usedBy: usedBy.get(a.id) ?? [], usedOptionally: usedOptionally.get(a.id) ?? [], known }));
  }, [addons]);
  const term = q.trim().toLowerCase();
  const matching = rows.filter(r => !term || r.a.name.toLowerCase().includes(term) || r.a.id.toLowerCase().includes(term));
  const { sorted: shown, sort, toggle } = useSort(matching, { name: r => r.a.name, deps: r => r.deps.length, usedBy: r => r.usedBy.length }, { key: "usedBy", dir: "desc" });
  if (error) return <ErrorBox message={error} />;
  if (!addons) return <Loading />;
  const name = (id: string, known: Set<string>, optional = false) => known.has(id)
    ? <Link key={id} className={`text-indigo-600 hover:underline mr-2 ${optional ? "italic" : ""}`} title={optional ? "optional" : undefined} to={`/addon/${idPath(id)}`}>{id.replace("addon:", "")}</Link>
    : <span key={id} className={`text-slate-400 mr-2 ${optional ? "italic" : ""}`} title="not in this dataset">{id.replace("addon:", "")}</span>;
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">Add-on dependencies declared in each add-on's Gradle build; names in italics are optional (needed only by one of its extensions), and the counts show them separately. Names in grey are not add-ons of this dataset. <Link className="text-indigo-600" to="/graph?view=deps">Show them as a network</Link>.</p>
      <div className="flex flex-wrap gap-3 items-center text-sm">
        <input type="search" placeholder="Filter add-ons…" aria-label="Filter add-ons" value={q} onChange={e => setQ(e.target.value)}
          className="w-full md:w-72 rounded border border-slate-200 bg-white px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-indigo-500" />
        <span aria-live="polite" className="text-slate-500">{shown.length} add-ons</span>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-sm border-collapse">
        <thead><tr className="text-left text-slate-500 border-b border-slate-200"><SortTh label="Add-on" col="name" sort={sort} toggle={toggle} className="pb-1" /><SortTh label="Depends on" col="deps" sort={sort} toggle={toggle} className="pb-1 pl-4" /><SortTh label="Required by" col="usedBy" sort={sort} toggle={toggle} className="pb-1 pl-4" /></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {shown.map(({ a, deps, optional, usedBy, usedOptionally, known }) => (
            <tr key={a.id} className="align-top">
              <td className="py-0.5 pr-4 whitespace-nowrap">{name(a.id, known)}<span className="text-xs text-slate-400">{a.status}</span></td>
              <td className="py-0.5 pl-4"><span className="text-xs text-slate-400 mr-2">{deps.length}{optional.length ? ` + ${optional.length} optional` : ""}</span>{deps.map(d => name(d, known))}{optional.map(d => name(d, known, true))}</td>
              <td className="py-0.5 pl-4"><span className="text-xs text-slate-400 mr-2">{usedBy.length}{usedOptionally.length ? ` + ${usedOptionally.length} optional` : ""}</span>{usedBy.map(d => name(d, known))}{usedOptionally.map(d => name(d, known, true))}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}

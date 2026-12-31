import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Module, loadDbSchemas, loadModules } from "../../lib/data";
import { PrData, PrMapping, getToken, loadPr, mapPr, parsePr, prKey, setToken } from "../../lib/pr";
import { resolveImports } from "../../lib/pr-imports";
import { externalSchema } from "../../lib/pr-schema";
import { useScope } from "../../lib/scope";
import PrOwner from "../../components/pr-owner";
import { labelOf, plural } from "./deps";

/** The pull request in the address (`pr=owner/repo/12`), fetched and mapped onto modules and tables; null while there is none or it is still loading. */
export function usePrOverlay(): { pr: PrData | null; mapping: PrMapping | null; error: string; loading: boolean; reload: () => void } {
  const [params] = useSearchParams();
  const ref = useMemo(() => parsePr(params.get("pr") ?? ""), [params]);
  const key = ref ? prKey(ref) : "";
  const [state, setState] = useState<{ key: string; pr: PrData | null; mapping: PrMapping | null; error: string }>({ key: "", pr: null, mapping: null, error: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!ref) { setState({ key: "", pr: null, mapping: null, error: "" }); return; }
    let live = true;
    (async () => {
      const [mods, schemas] = await Promise.all([loadModules() as Promise<Module[]>, loadDbSchemas()]);
      const known = mods.some(m => m.repository.toLowerCase() === ref.repo.toLowerCase());
      const pr = await loadPr(ref, tick > 0, !known);                         // a repository Atlas holds is placed by path; any other by what its Java code imports
      const mapping = mapPr(pr, mods, schemas);
      if (!known && pr.sources) {
        const r = await resolveImports(pr.sources, mods);
        mapping.uses = r.uses; mapping.zapImports = r.zap; mapping.otherImports = r.other;
        for (const [id, u] of r.uses) mapping.modules.set(id, u.files);       // so the Code graph lights them like any touched module
        const ext = externalSchema(pr.owner, pr.repo, pr.sql ?? {}, pr.sources, schemas);
        mapping.schema = ext.schema; mapping.sqlFiles = ext.sqlFiles; mapping.jdoClasses = ext.jdoClasses;
        for (const t of ext.schema?.tables ?? []) mapping.tables.set(t.id, t.files);
        mapping.dbTypes = [...r.types].filter(t => t.startsWith("org.parosproxy.paros.db.")).sort();
        const fqn = (path: string) => path.match(/\/java\/(.+)\.java$/)?.[1].replace(/\//g, ".") ?? "";
        for (const sc of schemas) for (const t of sc.tables) if (!t.external && t.owner && r.types.has(fqn(t.owner))) mapping.tables.set(t.id, [fqn(t.owner)]);   // it imports the class that owns the table
      }
      if (live) setState({ key, pr, mapping, error: "" });
    })()
    .catch(e => { if (live) setState({ key, pr: null, mapping: null, error: String(e?.message ?? e) }); });
    return () => { live = false; };
  }, [key, tick]);                                                           // eslint-disable-line react-hooks/exhaustive-deps
  const current = state.key === key;
  return { pr: current ? state.pr : null, mapping: current ? state.mapping : null, error: current ? state.error : "", loading: !!ref && !(current && (state.pr || state.error)), reload: () => setTick(t => t + 1) };
}

const FORMATS = "Accepted:\nhttps://github.com/org/repo/pull/1337 (a pull request)\norg/repo#1337\norg/repo/1337\nhttps://github.com/org/repo (a whole repository)\norg/repo";

/** A box above the Code graph and Database views: paste a pull request and what it touches is lit on both. */
export default function PrBox({ compact: narrow = false, inline = false, explorer }: { compact?: boolean; inline?: boolean; explorer?: ReactNode }) {
  const compact = narrow || inline;
  const scope = useScope();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null), toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {                                                            // a press anywhere outside the panel closes it
    if (!open) return;
    const outside = (e: PointerEvent) => { const t = e.target as Node; if (!panel.current?.contains(t) && !toggle.current?.contains(t)) setOpen(false); };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  const [params, setParams] = useSearchParams();
  const { pr, mapping, error, loading, reload } = usePrOverlay();
  const [text, setText] = useState(params.get("pr")?.replace(/^(.*)\/(\d+)$/, "$1#$2") ?? "");
  const prParam = params.get("pr") ?? "";
  useEffect(() => { setText(prParam.replace(/^(.*)\/(\d+)$/, "$1#$2")); setBad(false); }, [prParam]);   // a tour or a pasted link sets it too
  const [bad, setBad] = useState(false);
  const [token, setTok] = useState(getToken());
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; }, { replace: true });
  const load = () => { const r = parsePr(text); setBad(!r); if (r) put({ pr: prKey(r) }); };
  const clear = () => { setText(""); setBad(false); put({ pr: "" }); };
  const sel = params.get("sel") ?? "";
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(window.location.href).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }, () => {});
  const own = explorer !== undefined && !!pr?.number && !mapping?.known;       // the explorer shows such a pull request's own files and says so itself
  const inner = (
      <div className="mt-2 space-y-2">
        {!(compact && pr) && <p className="text-slate-600">Paste a GitHub pull request or repository to {explorer !== undefined ? "mark" : "light"} what it touches. Your browser asks GitHub directly and keeps the answer for an hour.</p>}
        <form className={compact ? "space-y-2" : "flex flex-wrap items-center gap-2"} onSubmit={e => { e.preventDefault(); load(); }}>
          <label className={compact ? "block" : "flex items-center gap-2"} title={FORMATS}>Address
            <input className={`border border-slate-500 rounded px-2 py-1 max-w-full ${compact ? "w-full block mt-1" : "w-80"}`} value={text} placeholder="ex: https://github.com/org/repo/pull/1337" onChange={e => setText(e.target.value)} aria-invalid={bad} aria-description={FORMATS} /></label>
          <button type="submit" className="border border-slate-500 rounded px-2.5 py-1 bg-white hover:bg-slate-100">Show</button>
          {pr && <button type="button" className="border border-slate-500 rounded px-2.5 py-1 bg-white hover:bg-slate-100" onClick={reload}>Refresh</button>}
          {params.get("pr") && <button type="button" className="border border-slate-500 rounded px-2.5 py-1 bg-white hover:bg-slate-100" onClick={copy}>{copied ? "Link copied" : "Copy link"}</button>}
          {params.get("pr") && <button type="button" className="border border-slate-500 rounded px-2.5 py-1 bg-white hover:bg-slate-100" onClick={clear}>Clear</button>}
        </form>
        {bad && <p role="alert" className="text-red-700">That is not a GitHub address. Use https://github.com/owner/repo/pull/12, owner/repo#12, or https://github.com/owner/repo.</p>}
        <details className="text-slate-600">
          <summary className="cursor-pointer">GitHub token (optional)</summary>
          <label className="mt-1 flex flex-wrap items-center gap-2">Token
            <input type="password" autoComplete="off" className={`border border-slate-500 rounded px-2 py-1 max-w-full ${compact ? "w-full" : "w-80"}`} value={token} onChange={e => { setTok(e.target.value); setToken(e.target.value.trim()); }} /></label>
          <p className="mt-1">Raises GitHub's limit from 60 requests an hour and lets private repositories load. It is kept in this browser's local storage only. Each pull request takes one request plus one per 100 files.</p>
        </details>
        {loading && <p role="status">Asking GitHub…</p>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {pr && mapping && (
          <div className="space-y-1" role="region" aria-label="What the pull request touches">
            <p><a className="text-indigo-600 hover:underline" href={pr.url}>{pr.title}</a> <span className="text-slate-500">({pr.state}{pr.number ? `, by ${pr.author}` : ""}; {plural(pr.files.length, "file")})</span></p>
            {scope && !!pr.number && <PrOwner pr={pr} mapping={mapping} scope={scope} files={explorer !== undefined} />}
            {!own && !mapping.known && pr.sourceInfo && (
              <p>{pr.owner}/{pr.repo} is not one of the repositories Atlas analyses, so its files cannot be placed. Its Java code (read {pr.sourceInfo.read} of {plural(pr.sourceInfo.java, "Java file")}{pr.sourceInfo.read < pr.sourceInfo.java ? ", the largest first" : ""}) has {plural(mapping.zapImports, "import")} of ZAP types
                {mapping.zapImports ? <> in {plural(mapping.modules.size, "ZAP module")}; they are {explorer !== undefined ? "marked in the diagram and tree" : "lit on the Code graph"}</> : <> (and {plural(mapping.otherImports, "other import")} of the JDK and other libraries)</>}.</p>
            )}
            {!own && !mapping.known && mapping.schema && (
              <p>It defines {plural(mapping.schema.tables.length, "database table")} ({mapping.sqlFiles ? `${plural(mapping.sqlFiles, "Flyway migration")}` : ""}{mapping.sqlFiles && mapping.jdoClasses ? " and " : ""}{mapping.jdoClasses ? `${`${mapping.jdoClasses} JDO ${mapping.jdoClasses === 1 ? "class" : "classes"}`}` : ""}); they are drawn on the Database tab beside the core tables, with links to the core tables they point at.</p>
            )}
            {!own && !mapping.known && (mapping.dbTypes.length > 0 || mapping.tables.size > 0) && (
              <p>{mapping.dbTypes.length > 0 && <>It uses ZAP's database layer ({mapping.dbTypes.map(t => t.split(".").pop()).join(", ")}). </>}
                {mapping.schema ? "" : mapping.tables.size > 0 ? `It imports the classes behind ${plural(mapping.tables.size, "core table")}; they are outlined on the Database tab.` : "It imports no class that owns a core table, so no table is outlined on the Database tab, and no Flyway migration or JDO class was found to draw its own."}</p>
            )}
            {mapping.known && <p>Touches {plural(mapping.modules.size, "module")}{mapping.tables.size ? ` and ${plural(mapping.tables.size, "database table")}` : ""}{explorer !== undefined ? "." : "; they are lit on the Code graph."}</p>}
            {explorer}
            {mapping.modules.size > 0 && compact && !inline && (
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={params.get("prfade") === "1"} onChange={e => put({ prfade: e.target.checked ? "1" : "" })} />Fade the other modules</label>
            )}
            {!own && mapping.modules.size > 0 && (
              <ul className="flex flex-wrap gap-x-3 gap-y-1" aria-label="Touched modules">
                {[...mapping.modules].sort((a, b) => b[1].length - a[1].length).map(([id, files]) => (
                  <li key={id}><button type="button" className={`text-indigo-600 hover:underline ${sel === id ? "font-bold" : ""}`} title={mapping.uses.get(id) ? `Imports: ${mapping.uses.get(id)!.types.slice(0, 12).map(([t, n]) => `${t.split(".").pop()} (${n})`).join(", ")}\nIn: ${files.join(", ")}` : files.join("\n")} onClick={() => put({ sel: sel === id ? "" : id })}>{labelOf(id)}</button> <span className="text-slate-500">({files.length})</span></li>
                ))}
              </ul>
            )}
            {mapping.known && mapping.unmatched.length > 0 && (
              <details><summary className="cursor-pointer text-slate-700">{plural(mapping.unmatched.length, "file")} in no module</summary>
                <ul className="mt-1 font-mono text-xs">{mapping.unmatched.slice(0, 200).map(f => <li key={f}>{f}</li>)}{mapping.unmatched.length > 200 && <li>…and {mapping.unmatched.length - 200} more</li>}</ul></details>
            )}
          </div>
        )}
      </div>
  );
  const summary = `Pull request or repository${pr ? `: ${pr.owner}/${pr.repo}${pr.number ? ` #${pr.number}` : ""}` : ""}`;
  if (inline) return (
    <div className="relative text-sm" onKeyDown={e => { if (e.key === "Escape") setOpen(false); }}>
      <div className="flex flex-wrap items-center gap-2">
        <button ref={toggle} type="button" aria-expanded={open} className="border border-slate-500 rounded px-2.5 py-1 bg-white hover:bg-slate-100" onClick={() => setOpen(o => !o)}>{pr ? "Overlay" : "Overlay a pull request or repository"}{open ? " ▴" : " ▾"}</button>
        {pr && <span className="text-slate-700">{pr.owner}/{pr.repo}{pr.number ? ` #${pr.number}` : ""}: {explorer !== undefined ? `${plural(pr.files.length, "file")}${pr.number ? `, by ${pr.author}` : ""}` : mapping?.schema ? plural(mapping.schema.tables.length, "table") : mapping?.known ? `${plural(mapping.tables.size, "table")} touched` : "no tables found"}</span>}
        {pr && <button type="button" className="text-indigo-600 hover:underline" onClick={copy}>{copied ? "Link copied" : "Copy link"}</button>}
        {pr && <button type="button" className="text-indigo-600 hover:underline" onClick={() => { setText(""); setBad(false); put({ pr: "" }); }}>Clear</button>}
        {loading && <span role="status" className="text-slate-600">Asking GitHub…</span>}
        {error && !open && <span role="alert" className="text-red-700">{error}</span>}
      </div>
      {open && <div ref={panel} className={`absolute ${explorer !== undefined ? "left-0" : "right-0"} z-20 mt-1 w-[34rem] max-w-[92vw] max-h-[70vh] overflow-y-auto rounded-xl border border-slate-300 bg-white p-3 shadow-lg`} role="group" aria-label="Pull request or repository">{inner}</div>}
    </div>
  );
  return (
    <details className={`rounded ${compact ? "mt-3 rounded-xl border-slate-200 text-xs" : ""} border border-slate-300 bg-white px-3 py-2 text-sm`} open={!!params.get("pr")}>
      <summary className="cursor-pointer text-slate-700 font-medium">{summary}</summary>
      {inner}
    </details>
  );
}

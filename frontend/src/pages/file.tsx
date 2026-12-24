import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import LineageLink from "../components/lineage-link";
import AuthorsBox from "../components/authors-box";
import ScopeNote from "../components/scope-note";
import { Loading, ErrorBox } from "../components/ui";
import { Module, Relationship, Repo, Symbol, githubBlob, loadFileView, loadModules, loadRepos, loadSymbolFiles } from "../lib/data";
import { idPath, qv } from "../lib/routes";
import { useScope } from "../lib/scope";

const SHOWN = 100;
type Row = { repo: string; path: string; types: Map<string, number>; n: number };
type View = { symbols: Symbol[]; out: Relationship[]; inc: Relationship[] };

const fileLink = (repo: string, path: string) => `/file?repo=${qv(repo)}&path=${qv(path)}`;

/**
 * One source file: what it declares, the files it depends on and the files that depend on it. Edges are grouped by the file that
 * holds each symbol, so this is the module graph one level down. A target that is no declaration in the dataset (a library or JDK type)
 * is listed apart. Not per person: structure is the same for everyone.
 */
export default function FilePage() {
  const [params] = useSearchParams();
  const repo = params.get("repo") ?? "zap-extensions";
  const path = params.get("path") ?? "";
  const scope = useScope();
  const [view, setView] = useState<View | null | undefined>(undefined);        // undefined: loading; null: no such file
  const [files, setFiles] = useState<Map<string, { repo: string; path: string }> | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [mods, setMods] = useState<Module[]>([]);
  const [error, setError] = useState("");
  const [all, setAll] = useState({ out: false, inc: false });

  useEffect(() => { loadRepos().then(setRepos).catch(() => {}); loadModules().then(m => setMods(m as Module[])).catch(() => {}); }, []);
  useEffect(() => {
    setView(undefined); setFiles(null); setAll({ out: false, inc: false });
    if (!path) { setView(null); return; }
    loadFileView(repo, path).then(v => {
      setView(v);
      if (v) loadSymbolFiles([...new Set(v.out.map(r => r.target))]).then(setFiles).catch(e => setError(e.message));
    }).catch(e => setError(e.message));
  }, [repo, path]);

  const outRows = useMemo(() => {
    if (!view || !files) return null;
    const rows = new Map<string, Row>(), external = new Map<string, number>();
    for (const r of view.out) {
      const f = files.get(r.target);
      if (!f) { const n = r.target.split(":").slice(2).join(":"); external.set(n, (external.get(n) ?? 0) + 1); continue; }
      if (f.repo === repo && f.path === path) continue;                              // a link within the file
      const k = `${f.repo}:${f.path}`, row = rows.get(k) ?? { repo: f.repo, path: f.path, types: new Map(), n: 0 };
      row.types.set(r.type, (row.types.get(r.type) ?? 0) + 1); row.n++; rows.set(k, row);
    }
    return { rows: [...rows.values()].sort((a, b) => b.n - a.n), external: [...external].sort((a, b) => b[1] - a[1]) };
  }, [view, files, repo, path]);
  const incRows = useMemo(() => {
    if (!view) return null;
    const rows = new Map<string, Row>();
    for (const r of view.inc) {
      if (!r.source_file || (r.repository === repo && r.source_file === path)) continue;
      const k = `${r.repository}:${r.source_file}`, row = rows.get(k) ?? { repo: r.repository, path: r.source_file, types: new Map(), n: 0 };
      row.types.set(r.type, (row.types.get(r.type) ?? 0) + 1); row.n++; rows.set(k, row);
    }
    return [...rows.values()].sort((a, b) => b.n - a.n);
  }, [view, repo, path]);

  const repoRow = repos.find(r => r.name === repo);
  const module = useMemo(() => mods.filter(m => m.repository === repo && (path === m.path || path.startsWith(m.path + "/"))).sort((a, b) => b.path.length - a.path.length)[0], [mods, repo, path]);
  const sorted = useMemo(() => [...(view?.symbols ?? [])].sort((a, b) => a.start_line - b.start_line), [view]);

  const table = (rows: Row[], key: "out" | "inc", label: string) => (
    <table className="text-sm w-full">
      <caption className="sr-only">{label}</caption>
      <thead><tr className="text-left text-slate-500"><th className="py-1 pr-3 font-normal">File</th><th className="py-1 pr-3 font-normal">Links</th><th className="py-1 font-normal text-right">Count</th></tr></thead>
      <tbody className="divide-y divide-slate-100">
        {(all[key] ? rows : rows.slice(0, SHOWN)).map(r => (
          <tr key={`${r.repo}:${r.path}`}>
            <td className="py-1 pr-3 font-mono text-xs break-all"><Link className="text-indigo-600 hover:underline" to={fileLink(r.repo, r.path)}>{r.repo === repo ? r.path : `${r.repo}: ${r.path}`}</Link></td>
            <td className="py-1 pr-3 text-xs text-slate-600 whitespace-nowrap">{[...r.types].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t.toLowerCase().replace(/_/g, " ")} ${n}`).join(", ")}</td>
            <td className="py-1 text-right tabular-nums">{r.n}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  const more = (rows: Row[], key: "out" | "inc") => rows.length > SHOWN && !all[key] &&
    <button className="mt-1 text-sm text-indigo-600 hover:underline" onClick={() => setAll(a => ({ ...a, [key]: true }))}>Show all {rows.length}</button>;

  if (error) return <ErrorBox message={error} />;
  if (view === undefined) return <Loading />;
  if (!view) return (
    <div className="space-y-2">
      <h1 className="text-2xl font-bold">File</h1>
      <p className="text-sm text-slate-600">{path ? <>No Java file <span className="font-mono">{path}</span> in {repo}: only files with types the analysis found have a page.</> : "Open a file from a symbol page or from a file lineage."}</p>
    </div>
  );
  const lines = Math.max(...view.symbols.map(s => s.end_line));
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold break-all">{path.split("/").pop()}</h1>
        <p className="font-mono text-xs text-slate-600 break-all">{repoRow ? <a className="text-indigo-600 hover:underline" href={githubBlob(repoRow, path)}>{repo}: {path}</a> : `${repo}: ${path}`}</p>
        <p className="text-sm text-slate-600">
          {module && <>In <Link className="text-indigo-600 hover:underline" to={`/module/${repo}/${module.path}`}>{module.name}</Link>. </>}
          {view.symbols.length} symbols over about {lines} lines. <LineageLink repo={repo} path={path} />
        </p>
        {scope && <p className="text-sm text-slate-600"><ScopeNote>A file's structure and links are the same for everyone, so nothing here is split by person; the authors list shows everyone and marks this person.</ScopeNote></p>}
      </div>

      <section aria-label="Symbols"><h2 className="text-lg font-semibold mb-1">Declares ({view.symbols.length})</h2>
        <ul className="text-sm font-mono">
          {sorted.map(s => (
            <li key={s.id} className={`py-0.5 break-all ${s.qualified_name.includes("#") ? "pl-6" : ""}`}>
              <span className="inline-block w-20 text-xs text-slate-400 font-sans">{s.kind}</span>
              <Link className="text-indigo-600 hover:underline" to={`/symbol/${idPath(s.id)}`}>{s.signature}</Link>
              <span className="ml-2 text-xs text-slate-400 font-sans">line {s.start_line}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Depends on"><h2 className="text-lg font-semibold mb-1">Depends on{outRows ? ` (${outRows.rows.length} files)` : ""}</h2>
        {!outRows ? <Loading /> : outRows.rows.length === 0 ? <p className="text-sm italic text-slate-500">No link to another file in the dataset.</p> : <>{table(outRows.rows, "out", "Files this file depends on")}{more(outRows.rows, "out")}</>}
        {outRows && outRows.external.length > 0 && (
          <details className="mt-2 text-sm"><summary className="cursor-pointer text-slate-700">{outRows.external.length} types outside the dataset (libraries and the JDK)</summary>
            <ul className="mt-1 font-mono text-xs break-all">{outRows.external.slice(0, 200).map(([n, c]) => <li key={n}>{n} <span className="text-slate-500 font-sans">{c}</span></li>)}</ul></details>
        )}
      </section>

      <section aria-label="Depended on by"><h2 className="text-lg font-semibold mb-1">Depended on by{incRows ? ` (${incRows.length} files)` : ""}</h2>
        {!incRows ? <Loading /> : incRows.length === 0 ? <p className="text-sm italic text-slate-500">No other file in the dataset links to this one.</p> : <>{table(incRows, "inc", "Files that depend on this file")}{more(incRows, "inc")}</>}
      </section>
      <AuthorsBox repo={repo} paths={[path]} />
    </div>
  );
}

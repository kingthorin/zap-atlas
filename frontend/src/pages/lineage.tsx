import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Lineage, Repo, githubBlob, loadLineage, loadRepos } from "../lib/data";
import { PedigreeIcon } from "../components/lineage-link";
import AuthorsBox from "../components/authors-box";
import { Loading, ErrorBox } from "../components/ui";
import { qv } from "../lib/routes";

const SHOWN = 40;

/**
 * File lineage: a file's earlier names (history follows renames) and the files that change with it most often.
 * Data is `lineage/<repo>.json`, keyed by the file's current path; an earlier name is looked up too. Only files with a rename or
 * regular partners are listed, with big commits, translations and binaries left out.
 */
export default function LineagePage() {
  const [params, setParams] = useSearchParams();
  const [repos, setRepos] = useState<Repo[]>([]);
  const repo = params.get("repo") ?? "zap-extensions";
  const path = params.get("path") ?? "";
  const [rows, setRows] = useState<Record<string, Lineage> | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState(path);

  useEffect(() => { loadRepos().then(setRepos).catch(e => setError(e.message)); }, []);
  useEffect(() => { setRows(null); loadLineage(repo).then(setRows).catch(() => setRows({})); }, [repo]);
  useEffect(() => setQuery(path), [path]);

  const earlier = useMemo(() => {                                    // an earlier name -> the current path
    const m = new Map<string, string>();
    for (const [p, r] of Object.entries(rows ?? {})) for (const [n] of r.names ?? []) m.set(n, p);
    return m;
  }, [rows]);
  const current = rows && (rows[path] ? path : earlier.get(path) ?? "");
  const row = current && rows ? rows[current] : null;
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!rows || q.length < 2) return [];
    return Object.keys(rows).filter(p => p.toLowerCase().includes(q)).slice(0, SHOWN);
  }, [rows, query]);
  const set = (next: Record<string, string>) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(next)) v ? p.set(k, v) : p.delete(k); setParams(p); };
  const repoRow = repos.find(r => r.name === repo);

  if (error) return <ErrorBox message={error} />;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold flex items-center gap-2"><PedigreeIcon className="h-6 w-6 text-indigo-700" />File lineage</h1>
      <p className="text-sm text-slate-600 max-w-3xl">
        A file's earlier names and the files that most often change in the same commit. Commits of more than 30 files are ignored, a pair must change together at least 3 times,
        and translations and binaries are left out. Only files with a rename or regular partners are listed.
      </p>
      <form className="flex flex-wrap items-center gap-2 text-sm" onSubmit={e => { e.preventDefault(); set({ path: query.trim() }); }}>
        <label>Repository <select value={repo} onChange={e => set({ repo: e.target.value, path: "" })} className="border border-slate-300 rounded px-2 py-1 bg-white">
          {(repos.length ? repos.map(r => r.name) : [repo]).map(n => <option key={n}>{n}</option>)}</select></label>
        <label>Path <input value={query} onChange={e => setQuery(e.target.value)} placeholder="e.g. ExtensionAutomation" className="border border-slate-300 rounded px-2 py-1 bg-white w-72 max-w-full" /></label>
        <button className="border border-slate-300 rounded px-2 py-1 bg-white hover:bg-slate-50">Show</button>
      </form>
      {!rows ? <Loading /> : (
        <>
          {!row && matches.length > 0 && (
            <section aria-label="Matching files"><h2 className="font-semibold">{matches.length === SHOWN ? `First ${SHOWN} matching files` : `${matches.length} matching files`}</h2>
              <ul className="text-sm font-mono break-all">{matches.map(p => <li key={p}><Link className="text-indigo-600 hover:underline" to={`/lineage?repo=${repo}&path=${qv(p)}`}>{p}</Link></li>)}</ul></section>
          )}
          {!row && path && <p className="text-sm italic text-slate-500">No lineage for {path} in {repo}: it has no rename and no regular partners, or it is a translation or binary.</p>}
          {row && current && !row.deleted && <AuthorsBox repo={repo} paths={[current]} />}
          {row && current && (
            <section aria-label="Lineage" className="space-y-3">
              <h2 className="font-mono text-sm break-all">{repoRow && !row.deleted ? <a className="text-indigo-600 hover:underline" href={githubBlob(repoRow, current)}>{current}</a> : current}</h2>
              <p className="text-sm text-slate-600">{row.commits} commits from {row.first} to {row.last}{row.deleted ? `; deleted ${row.deleted}` : ""}.
                {!row.deleted && current.endsWith(".java") && <> <Link className="text-indigo-600 hover:underline" to={`/file?repo=${qv(repo)}&path=${qv(current)}`}>Open the file page</Link>.</>}
                {current !== path && <> Found as an earlier name of this file.</>}</p>
              <div>
                <h3 className="font-semibold">Names ({1 + (row.names?.length ?? 0)})</h3>
                <ol className="text-sm font-mono break-all list-decimal pl-5">
                  <li>{current} <span className="text-slate-500 font-sans">now</span></li>
                  {(row.names ?? []).map(([n, a, b]) => <li key={n}>{n} <span className="text-slate-500 font-sans">{a === b ? a : `${a} to ${b}`}</span></li>)}
                </ol>
              </div>
              <div>
                <h3 className="font-semibold">Changes with ({row.with?.length ?? 0})</h3>
                {!row.with?.length ? <p className="text-sm italic text-slate-500">No file changed with this one in at least 3 small commits.</p> : (
                  <ul className="text-sm font-mono break-all">
                    {row.with.map(([p, n]) => <li key={p}>{rows[p] ? <Link className="text-indigo-600 hover:underline" to={`/lineage?repo=${repo}&path=${qv(p)}`}>{p}</Link> : p} <span className="text-slate-500 font-sans">{n} commits together</span></li>)}
                  </ul>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

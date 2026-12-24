import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import LineageLink from "../components/lineage-link";
import ScopeNote from "../components/scope-note";
import { Loading, ErrorBox } from "../components/ui";
import { FileGraph, loadFileGraph } from "../lib/data";
import { FileLinks, blast, degrees, dirOf, nameOf, neighboursOf, shortDir } from "../lib/file-graph";
import { qv } from "../lib/routes";
import { useScope } from "../lib/scope";

const EVIDENCE = ["resolved", "inferred", "syntactic"];
const SHOWN = 60;
const isTest = (path: string) => /\/src\/(test|integrationTest)\//.test(path) || /\/test\//.test(path);

type Tree = { dirs: Map<string, Tree>; files: number[] };
const newTree = (): Tree => ({ dirs: new Map(), files: [] });

/** One directory of the tree, opened on demand so a repository of thousands of files stays light. */
function Dir({ name, tree, path, open, pick, selected, g }: { name: string; tree: Tree; path: string; open: Set<string>; pick: (i: number) => void; selected: number; g: FileGraph }) {
  const [on, setOn] = useState(open.has(path));
  useEffect(() => { if (open.has(path)) setOn(true); }, [open, path]);
  return (
    <li>
      <button type="button" aria-expanded={on} className="flex items-start gap-1 text-left hover:underline text-slate-700 w-full" onClick={() => setOn(o => !o)} title={name}>
        <span aria-hidden="true" className="w-3 shrink-0 text-slate-400">{on ? "▾" : "▸"}</span><span className="min-w-0 break-all">{name}</span>
      </button>
      {on && (
        <ul className="ml-3 border-l border-slate-200 pl-2">
          {[...tree.dirs].sort((a, b) => a[0].localeCompare(b[0])).map(([n, t]) => <Dir key={n} name={n} tree={t} path={`${path}/${n}`} open={open} pick={pick} selected={selected} g={g} />)}
          {tree.files.map(i => (
            <li key={i}><button type="button" className={`text-left hover:underline ${i === selected ? "font-bold text-indigo-700" : "text-indigo-600"}`} onClick={() => pick(i)}>{nameOf(g.files[i][1])}</button></li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Everything a change to the selected file could reach by following "depended on by" links, step by step, and in which modules. */
export function BlastBox({ g, file, evidence, tests, pick }: { g: FileGraph; file: number; evidence: Set<string>; tests: boolean; pick: (i: number) => void }) {
  const levels = useMemo(() => blast(g, file, evidence).levels.map(l => l.filter(i => tests || !isTest(g.files[i][1]))), [g, file, evidence, tests]);
  const total = levels.reduce((s, l) => s + l.length, 0);
  const modules = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of levels) for (const i of l) { const mod = g.files[i][3]; const k = mod >= 0 ? g.modules[mod].split(":").slice(2).join(":") : g.repos[g.files[i][0]]; m.set(k, (m.get(k) ?? 0) + 1); }
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [g, levels]);
  return (
    <section aria-label="Blast radius" className="rounded-xl border border-slate-300 bg-white p-3 space-y-2 text-sm">
      <h2 className="font-semibold">Blast radius <span className="font-normal text-slate-500">({total})</span></h2>
      {total === 0 ? <p className="text-slate-600">No other file depends on this one, directly or through others.</p> : (
        <>
          <p className="text-slate-600">
            A change here could reach {total} {total === 1 ? "file" : "files"} in {modules.length} {modules.length === 1 ? "module" : "modules"}, up to {levels.length} {levels.length === 1 ? "step" : "steps"} away.
            It is an upper bound: it follows every link, whether or not the change would matter to it. <strong>Bars are the number of files at each step.</strong>
          </p>
          <div className="flex items-end gap-1" role="img" aria-label={`Files reached at each step: ${levels.map(l => l.length).join(", ")}`}>
            {levels.map((l, i) => (
              <div key={i} className="text-center text-xs text-slate-600 flex-1 min-w-0"><div className="bg-indigo-500 rounded-sm mx-auto w-full" style={{ height: `${Math.max(4, Math.round(60 * Math.sqrt(l.length / Math.max(...levels.map(x => x.length)))))}px` }} /><div className="tabular-nums">{l.length}</div><div title={`step ${i + 1}`}>{i + 1}</div></div>
            ))}
          </div>
          <details><summary className="cursor-pointer text-indigo-600">By module ({modules.length})</summary>
            <ol className="columns-1 md:columns-2 xl:columns-3 text-xs mt-1">{modules.map(([m, n]) => <li key={m} className="flex justify-between gap-2 break-all"><span>{m}</span><span className="tabular-nums text-slate-600">{n}</span></li>)}</ol>
          </details>
          <details><summary className="cursor-pointer text-indigo-600">Files by step</summary>
            {levels.map((l, i) => (
              <div key={i} className="mt-1"><h3 className="text-xs font-semibold text-slate-600">Step {i + 1} ({l.length})</h3>
                <ul className="font-mono text-xs">{l.slice(0, 40).map(f => <li key={f}><button type="button" className="text-indigo-600 hover:underline text-left break-all" onClick={() => pick(f)}>{g.files[f][1]}</button></li>)}
                  {l.length > 40 && <li className="font-sans text-slate-500">and {l.length - 40} more</li>}</ul></div>
            ))}
          </details>
        </>
      )}
    </section>
  );
}

/**
 * The code explorer: a file in the middle, the files it depends on to the left and the files that depend on it to the right, each grouped by folder.
 * Built from `file_graph.json` (the module graph one level down), so moving from file to file is instant.
 * Not per person: a file's links are the same for everyone.
 */
export default function FilesPage() {
  const [params, setParams] = useSearchParams();
  const scope = useScope();
  const [g, setG] = useState<FileGraph | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [all, setAll] = useState({ out: false, inc: false });
  useEffect(() => { loadFileGraph().then(setG).catch(e => setError(e.message)); }, []);

  const repo = params.get("repo") ?? "zap-extensions";
  const path = params.get("path") ?? "";
  const tests = params.get("tests") !== "0";
  const evParam = params.get("evidence");
  const evidence = useMemo(() => new Set(evParam === null ? EVIDENCE : evParam.split(",").filter(Boolean)), [evParam]);
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; });
  const toggleEv = (e: string) => { const n = new Set(evidence); n.has(e) ? n.delete(e) : n.add(e); put({ evidence: n.size === EVIDENCE.length ? "" : EVIDENCE.filter(x => n.has(x)).join(",") || "-" }); };

  const index = useMemo(() => {
    if (!g) return null;
    const byKey = new Map<string, number>();
    g.files.forEach(([r, p], i) => byKey.set(`${g.repos[r]}\u0000${p}`, i));
    return { byKey, deg: degrees(g) };
  }, [g]);
  const selected = g && index ? index.byKey.get(`${repo}\u0000${path}`) ?? -1 : -1;
  const links: FileLinks | null = useMemo(() => (g && selected >= 0 ? neighboursOf(g, selected, evidence) : null), [g, selected, evidence]);
  useEffect(() => setAll({ out: false, inc: false }), [selected]);

  const tree = useMemo(() => {
    const root = newTree();
    if (!g) return root;
    g.files.forEach(([r, p], i) => {
      if (g.repos[r] !== repo || (!tests && isTest(p))) return;
      let t = root;
      for (const seg of dirOf(p).split("/").filter(Boolean)) { if (!t.dirs.has(seg)) t.dirs.set(seg, newTree()); t = t.dirs.get(seg)!; }
      t.files.push(i);
    });
    // a single-child chain (addOns/foo/src/main/java/...) is shown as one row
    const squash = (t: Tree): Tree => {
      const dirs = new Map<string, Tree>();
      for (const [n, c] of t.dirs) { let name = n, cur = squash(c); while (cur.dirs.size === 1 && cur.files.length === 0) { const [[k, v]] = [...cur.dirs]; name += "/" + k; cur = v; } dirs.set(name, cur); }
      return { dirs, files: t.files };
    };
    return squash(root);
  }, [g, repo, tests]);
  const open = useMemo(() => {                                                // the folders above the selected file
    const s = new Set<string>();
    const segs = dirOf(path).split("/").filter(Boolean);
    for (let i = 1; i <= segs.length; i++) s.add(segs.slice(0, i).join("/"));
    return s;
  }, [path]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!g || q.length < 2) return [];
    const out: number[] = [];
    for (let i = 0; i < g.files.length && out.length < SHOWN; i++) if (g.repos[g.files[i][0]] === repo && (tests || !isTest(g.files[i][1])) && g.files[i][1].toLowerCase().includes(q)) out.push(i);
    return out;
  }, [g, repo, tests, query]);
  const hubs = useMemo(() => {
    if (!g || !index) return [];
    return g.files.map((_, i) => i).filter(i => g.repos[g.files[i][0]] === repo && (tests || !isTest(g.files[i][1]))).sort((a, b) => index.deg.inc[b] - index.deg.inc[a]).slice(0, 12);
  }, [g, index, repo, tests]);

  const pick = (i: number) => g && put({ repo: g.repos[g.files[i][0]], path: g.files[i][1] });

  /** The neighbours of one side, grouped by folder (the busiest folder first); each card moves the explorer to that file. */
  const side = (list: FileLinks["out"], key: "out" | "inc", label: string) => {
    if (!g) return null;
    const rows = list.filter(n => tests || !isTest(g.files[n.file][1]));
    const shown = all[key] ? rows : rows.slice(0, SHOWN);
    const groups = new Map<string, typeof rows>();
    for (const n of shown) { const [r, p] = g.files[n.file]; const k = `${g.repos[r]}: ${shortDir(dirOf(p))}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(n); }
    return (
      <section aria-label={label} className="space-y-2 min-w-0">
        <h2 className="font-semibold">{label} <span className="font-normal text-slate-500">({rows.length})</span></h2>
        {rows.length === 0 && <p className="text-sm italic text-slate-500">No other file in the dataset.</p>}
        {[...groups].sort((a, b) => b[1].reduce((s, n) => s + n.n, 0) - a[1].reduce((s, n) => s + n.n, 0)).map(([dir, ns]) => (
          <div key={dir} className="space-y-1">
            <h3 className="text-xs text-slate-500 font-mono break-all" title={dir}>{dir}</h3>
            {ns.map(n => (
              <button key={n.file} type="button" onClick={() => pick(n.file)} className="file-card w-full text-left rounded border border-slate-300 bg-white hover:border-indigo-400 px-2 py-1 block">
                <span className="font-mono text-xs break-all text-indigo-700">{nameOf(g.files[n.file][1])}</span>
                <span className="block text-xs text-slate-500">{[...n.types].sort((a, b) => b[1] - a[1]).map(([t, c]) => `${t.toLowerCase().replace(/_/g, " ")} ${c}`).join(", ")}</span>
              </button>
            ))}
          </div>
        ))}
        {rows.length > SHOWN && !all[key] && <button className="text-sm text-indigo-600 hover:underline" onClick={() => setAll(a => ({ ...a, [key]: true }))}>Show all {rows.length}</button>}
      </section>
    );
  };

  if (error) return <ErrorBox message={error} />;
  if (!g || !index) return <Loading />;
  const sel = selected >= 0 ? g.files[selected] : null;
  const module = sel && sel[3] >= 0 ? g.modules[sel[3]] : "";
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Files</h1>
        <p className="text-sm text-slate-600">
          A code explorer: pick a file and see the files it depends on on the left and the files that depend on it on the right, grouped by folder. Click a neighbour to move to it.
          Links are the calls, imports, inheritance and API use the analysis found; types from libraries and the JDK are not files here. See also <Link className="text-indigo-600 hover:underline" to="/packages">Packages</Link>.
          {scope && <ScopeNote>A file's links are the same for everyone, so nothing here is split by person.</ScopeNote>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <label>Repository <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={repo} onChange={e => put({ repo: e.target.value, path: "" })}>
          {g.repos.map(r => <option key={r}>{r}</option>)}</select></label>
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Evidence level</legend><span className="text-slate-600">Evidence:</span>
          {EVIDENCE.map(e => <label key={e} className="inline-flex items-center gap-1 text-slate-700"><input type="checkbox" checked={evidence.has(e)} onChange={() => toggleEv(e)} />{e}</label>)}
        </fieldset>
        <label className="inline-flex items-center gap-1 text-slate-700"><input type="checkbox" checked={tests} onChange={e => put({ tests: e.target.checked ? "" : "0" })} />Test files</label>
      </div>
      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)] items-start">
        <nav aria-label="Files" className="rounded-xl border border-slate-300 bg-white p-2 text-sm space-y-2 lg:max-h-[80vh] lg:overflow-y-auto">
          <input className="w-full border border-slate-300 rounded px-2 py-1 bg-white" placeholder="Find a file by path…" aria-label="Find a file by path" value={query} onChange={e => setQuery(e.target.value)} />
          {query.trim().length >= 2 ? (
            <ul aria-label="Matching files" className="space-y-0.5">
              {matches.map(i => <li key={i}><button type="button" className="text-left text-indigo-600 hover:underline font-mono text-xs break-all" onClick={() => { pick(i); setQuery(""); }}>{g.files[i][1]}</button></li>)}
              {matches.length === 0 && <li className="italic text-slate-500">No file matches.</li>}
              {matches.length === SHOWN && <li className="text-xs text-slate-500">First {SHOWN} matches; type more to narrow.</li>}
            </ul>
          ) : (
            <ul aria-label="Folders">
              {[...tree.dirs].sort((a, b) => a[0].localeCompare(b[0])).map(([n, t]) => <Dir key={n} name={n} tree={t} path={n} open={open} pick={pick} selected={selected} g={g} />)}
              {tree.files.map(i => <li key={i}><button type="button" className="text-left text-indigo-600 hover:underline" onClick={() => pick(i)}>{nameOf(g.files[i][1])}</button></li>)}
            </ul>
          )}
        </nav>
        <div className="min-w-0 space-y-4">
        {!sel || !links ? (
          <section aria-label="Start here" className="space-y-2">
            <p className="text-sm text-slate-600">{path ? <>No file <span className="font-mono">{path}</span> in {repo}.</> : "Pick a file in the list, search by path, or start with one of the most depended-on files in this repository:"}</p>
            <ul className="text-sm font-mono break-all">
              {hubs.map(i => <li key={i}><button type="button" className="text-indigo-600 hover:underline text-left" onClick={() => pick(i)}>{g.files[i][1]}</button> <span className="font-sans text-xs text-slate-500">{index.deg.inc[i]} files depend on it</span></li>)}
            </ul>
          </section>
        ) : (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)] items-start">
            {side(links.out, "out", "Depends on")}
            <div className="space-y-4 order-first xl:order-none xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto min-w-0">
            <section aria-label="Selected file" className="rounded-xl border-2 border-indigo-400 bg-white p-3 space-y-1">
              <h2 className="font-bold break-all">{nameOf(sel[1])}</h2>
              <p className="font-mono text-xs text-slate-600 break-all">{repo}: {sel[1]}</p>
              <p className="text-sm text-slate-600">{sel[2]} symbols{module && <> in <Link className="text-indigo-600 hover:underline" to={`/module/${repo}/${module.split(":").slice(2).join(":")}`}>{module.split(":").slice(2).join(":").split("/").pop()}</Link></>}.
                {" "}Links to {index.deg.out[selected]} files, from {index.deg.inc[selected]}.</p>
              <p className="text-sm flex flex-wrap items-center gap-2">
                <Link className="text-indigo-600 hover:underline" to={`/file?repo=${qv(repo)}&path=${qv(sel[1])}`}>File page</Link>
                <LineageLink repo={repo} path={sel[1]} />
              </p>
            </section>
            <BlastBox g={g} file={selected} evidence={evidence} tests={tests} pick={pick} />
            </div>
            {side(links.inc, "inc", "Depended on by")}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

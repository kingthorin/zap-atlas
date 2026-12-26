import { useMemo } from "react";
import { FileGraph } from "../lib/data";
import { blast, isTestPath } from "../lib/file-graph";

/** Everything a change to the selected file could reach by following "depended on by" links, step by step, and in which modules. */
export function BlastBox({ g, file, evidence, tests, pick }: { g: FileGraph; file: number; evidence: Set<string>; tests: boolean; pick: (i: number) => void }) {
  const levels = useMemo(() => blast(g, file, evidence).levels.map(l => l.filter(i => tests || !isTestPath(g.files[i][1]))), [g, file, evidence, tests]);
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

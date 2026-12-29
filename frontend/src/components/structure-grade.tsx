import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AddOn, FileGraph, ModuleGraph, loadFileGraph, loadModuleGraph } from "../lib/data";
import { LETTERS, METRICS, MIN_FILES, MetricKey, structureOf } from "../lib/structure";
import { nameOf } from "../lib/file-graph";
import { idPath, qv } from "../lib/routes";
import { useScope } from "../lib/scope";
import ScopeNote from "./scope-note";

/** An add-on's structure grade: the letter, the inputs behind it, and how it is worked out. */
export default function StructureGrade({ addon, addons }: { addon: AddOn; addons: AddOn[] }) {
  const scope = useScope();
  const [data, setData] = useState<{ files: FileGraph; graph: ModuleGraph } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([loadFileGraph(), loadModuleGraph()]).then(([files, graph]) => setData({ files, graph })).catch(e => setError(e.message));
  }, []);
  const s = useMemo(() => data && structureOf(data.files, data.graph, addon.module, new Set(addons.map(a => a.module))), [data, addon, addons]);

  const fileList = (title: string, ids: number[]) => ids.length > 0 && (
    <details>
      <summary className="cursor-pointer text-indigo-600">{title} ({ids.length})</summary>
      <ul className="pl-4 py-1 font-mono text-xs space-y-0.5">
        {ids.map(i => {
          const [r, path] = data!.files.files[i];
          return <li key={i}><Link className="text-indigo-600 hover:underline break-all" title={path} to={`/code?sel=${qv(`file:${data!.files.repos[r]}:${path}`)}`}>{nameOf(path)}</Link></li>;
        })}
      </ul>
    </details>
  );

  let body = <p className="text-sm text-slate-600">{error ? `Could not load the code links: ${error}` : "Loading…"}</p>;
  if (data && !s) body = <p className="text-sm text-slate-600">No grade: this add-on has no Java or Kotlin code outside tests in the dataset.</p>;
  if (data && s) {
    const of = (n: number) => `${n} of ${s.files} files (${Math.round((100 * n) / s.files)}%)`;
    const value: Record<MetricKey, string> = { cycles: of(s.cyclic.length), coupling: `${s.links.length} other ${s.links.length === 1 ? "add-on" : "add-ons"}`, unused: of(s.unused.length) };
    const byModule = new Map(addons.map(a => [a.module, a.id]));
    body = (
      <>
        <p className="text-sm">
          {s.overall === null
            ? <>No grade: with {s.files} {s.files === 1 ? "file" : "files"} (fewer than {MIN_FILES}), one file moves the numbers too far.</>
            : <><span className="text-3xl font-bold mr-2" data-testid="grade">{LETTERS[s.overall]}</span>from A (best) to E</>}
        </p>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 gap-y-1 text-sm max-w-xl">
          {METRICS.map(m => (
            <div key={m.key} className="contents">
              <dt className="text-slate-500">{m.label}{m.key === "unused" && " (candidates)"}</dt>
              <dd className="tabular-nums">{value[m.key]}</dd>
              <dd className="font-semibold">{s.grades ? LETTERS[s.grades[m.key]] : "—"}</dd>
            </div>
          ))}
        </dl>
        <div className="text-sm space-y-1">
          {fileList("Files in a cycle", s.cyclic)}
          {s.links.length > 0 && (
            <p>Links to: {s.links.map((m, i) => <span key={m}>{i > 0 && ", "}<Link className="text-indigo-600 hover:underline" to={`/addon/${idPath(byModule.get(m)!)}`}>{byModule.get(m)!.replace("addon:", "")}</Link></span>)}</p>
          )}
          {fileList("Files nothing refers to", s.unused)}
          <p><Link className="text-indigo-600 hover:underline" to={`/code?sel=${qv(addon.module)}`}>Open this add-on in the Code explorer</Link></p>
        </div>
      </>
    );
  }
  return (
    <section aria-label="Structure grade" className="space-y-2">
      <h2 className="text-lg font-semibold">Structure grade</h2>
      <p className="text-sm text-slate-600">How tangled the code is, from links between files and add-ons. It says nothing about tests, bugs, or maintenance.</p>
      {scope && <p className="text-sm text-slate-600"><ScopeNote>The code's structure is the same for everyone, so the grade is not split by person.</ScopeNote></p>}
      {body}
      <details className="text-sm">
        <summary className="cursor-pointer">How this is graded</summary>
        <div className="space-y-2 pt-2">
          <div className="overflow-x-auto">
            <table className="text-left">
              <thead><tr className="text-slate-500">{["Metric", "What it counts", ...LETTERS, "Weight"].map(h => <th key={h} className="pr-3 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {METRICS.map(m => (
                  <tr key={m.key} className="align-top"><th scope="row" className="pr-3 font-medium">{m.label}</th><td className="pr-3 min-w-48">{m.what}</td>
                    {m.bands.map((b, i) => <td key={i} className="pr-3 tabular-nums whitespace-nowrap">{b}</td>)}<td>{m.weight}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="list-disc pl-5 space-y-1">
            <li>The overall grade is the weighted average of the three letters (A is 4, down to E as 0), rounded.</li>
            <li>The bands are fixed, so a grade does not move when other add-ons change.</li>
            <li>Small add-ons: under {MIN_FILES} files there is no letter, only the numbers.</li>
            <li>Possibly dead code has half the weight of the others, and its files are only candidates: extensions, scripts, reflection, and anything loaded by name or through a manifest look unused to a static scan.</li>
            <li>Only Java and Kotlin files outside test code are counted. There are no cycles between add-ons' declared dependencies today, so cycles are counted between files. A link from a method to the methods that override it is not counted as a dependency.</li>
          </ul>
        </div>
      </details>
    </section>
  );
}

import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AddOn, ModuleActivity, loadAddons, loadModuleActivity } from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";
import ScopeNote from "../../components/scope-note";
import { routeForEntity } from "../../lib/routes";
import { useScope, scopedModuleCommits } from "../../lib/scope";
import { fillOf, labelOf, plural, repoOf } from "./deps";

const SIZE = 640, C = SIZE / 2, R0 = 70, R1 = 150, R2 = 300, GAP = 0.004;
const SIZES: [string, string][] = [["commits", "Commits"], ["lines", "Lines (includes word lists and translations)"]];
const STATUSES: [string, string][] = [["release", "release"], ["beta", "beta"], ["alpha", "alpha (includes add-ons that declare no status)"], ["none", "not an add-on"]];
const STATUS: Record<string, string> = { release: "#8fd4c9", beta: "#e8d28a", alpha: "#f6b48a", none: "#cbd5e1" };

/** A sunburst of modules: the inner ring is the repositories, the outer ring their modules; angle is commits or lines. Click a module for its details. */
export default function Sunburst() {
  const [params, setParams] = useSearchParams();
  const [activity, setActivity] = useState<Record<string, ModuleActivity> | null>(null);
  const [addons, setAddons] = useState<AddOn[] | null>(null);
  const [error, setError] = useState("");
  const scope = useScope();                                                   // contributor mode: the angle is the person's commits per module, and modules they never changed drop out
  const [hover, setHover] = useState("");                                    // a module id or repository name under the pointer
  const [mine, setMine] = useState<Map<string, number> | null>(null);
  useEffect(() => { Promise.all([loadModuleActivity(), loadAddons()]).then(([a, b]) => { setActivity(a); setAddons(b); }).catch(e => setError(String(e?.message ?? e))); }, []);
  useEffect(() => { setMine(null); if (scope) scopedModuleCommits(scope).then(setMine).catch(e => setError(String(e?.message ?? e))); }, [scope]);

  const size = scope ? "commits" : params.get("usize") === "lines" ? "lines" : "commits";
  const byStatus = params.get("ucolor") === "status", sel = params.get("usel") ?? "", rsel = params.get("urepo") ?? "";
  const rawStatus = params.get("ustatus");                                    // the statuses shown; left out means all, "-" means none
  const shown = useMemo(() => new Set(rawStatus === null ? STATUSES.map(([id]) => id) : rawStatus.split(",").filter(id => STATUSES.some(([k]) => k === id))), [rawStatus]);
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; }, { replace: true });

  const m = useMemo(() => {
    if (!activity || !addons || (scope && !mine)) return null;
    const status = new Map(addons.map(a => [a.module, a.status || "alpha"]));
    const mods = Object.entries(activity).map(([id, a]) => ({ id, a, v: mine ? mine.get(id) ?? 0 : a[size], repo: repoOf(id) })).filter(x => x.v > 0 && shown.has(status.get(x.id) ?? "none")).sort((x, y) => x.repo.localeCompare(y.repo) || y.v - x.v);
    const total = mods.reduce((s, x) => s + x.v, 0);
    const unit = total ? (Math.PI * 2 - GAP * mods.length) / total : 0;
    let at = -Math.PI / 2;
    const modArc = new Map<string, [number, number]>(), repoArc = new Map<string, [number, number]>();
    for (const x of mods) {
      const a0 = at, a1 = at + x.v * unit; at = a1 + GAP;
      modArc.set(x.id, [a0, a1]);
      const r = repoArc.get(x.repo); repoArc.set(x.repo, r ? [r[0], a1] : [a0, a1]);
    }
    return { mods, total, modArc, repoArc, status };
  }, [activity, addons, size, mine, scope, shown]);

  if (error) return <ErrorBox message={error} />;
  if (!m) return <Loading />;
  const { mods, total, modArc, repoArc, status } = m;
  const fmt = (n: number) => n.toLocaleString("en-US");
  const pt = (a: number, r: number) => `${(C + r * Math.cos(a)).toFixed(1)} ${(C + r * Math.sin(a)).toFixed(1)}`;
  const wedge = (a0: number, a1: number, ri: number, ro: number) => {
    const big = a1 - a0 > Math.PI ? 1 : 0;
    if (a1 - a0 > Math.PI * 2 - 0.001) { a1 = a0 + Math.PI * 2 - 0.001; }
    return `M${pt(a0, ro)}A${ro} ${ro} 0 ${big} 1 ${pt(a1, ro)}L${pt(a1, ri)}A${ri} ${ri} 0 ${big} 0 ${pt(a0, ri)}Z`;
  };
  const repos = [...repoArc.keys()];
  const picked = mods.find(x => x.id === sel);
  const radio = (name: string, opts: [string, string][], value: string, key: string, dflt: string) => (
    <fieldset className="inline-flex flex-wrap items-center gap-x-3"><legend className="sr-only">{name}</legend><span className="text-slate-600">{name}:</span>
      {opts.map(([id, label]) => <label key={id} className="inline-flex items-center gap-1 text-slate-700"><input type="radio" name={key} checked={value === id} onChange={() => put({ [key]: id === dflt ? "" : id })} />{label}</label>)}
    </fieldset>
  );
  const colourOf = (x: { id: string; repo: string }) => (byStatus ? STATUS[status.get(x.id) ?? "none"] ?? STATUS.none : fillOf(x.repo)[0]);
  const lit = (x: { id: string; repo: string }) => (!rsel || x.repo === rsel);
  const key: [string, string][] = repos.map(r => [r, fillOf(r)[0]]);
  const toggleStatus = (id: string) => {
    const next = new Set(shown); next.has(id) ? next.delete(id) : next.add(id);
    put({ ustatus: next.size === STATUSES.length ? "" : STATUSES.filter(([k]) => next.has(k)).map(([k]) => k).join(",") || "-" });
  };

  // The tooltip follows the pointer's slice, and stays on the selected module (or repository) when nothing is hovered.
  const tipFor = (id: string) => {
    const x = mods.find(k => k.id === id), arc = modArc.get(id);
    if (x && arc) {
      const mid = (arc[0] + arc[1]) / 2, r = (R1 + R2) / 2;
      return { x: C + r * Math.cos(mid), y: C + r * Math.sin(mid), title: `${labelOf(x.id)} (${x.repo})`,
        lines: [scope ? `${fmt(x.v)} of ${scope.display}'s commits` : `${fmt(x.a.commits)} commits, ${fmt(x.a.lines)} lines`, `last change ${x.a.last}`, `status ${status.get(x.id) ?? "none"}`] };
    }
    const ra = repoArc.get(id);
    if (!ra) return null;
    const mid = (ra[0] + ra[1]) / 2, r = (R0 + R1) / 2, inRepo = mods.filter(k => k.repo === id);
    return { x: C + r * Math.cos(mid), y: C + r * Math.sin(mid), title: id, lines: [plural(inRepo.length, "module"), `${fmt(inRepo.reduce((n, k) => n + k.v, 0))} ${scope ? "of their commits" : size}`] };
  };
  const tip = tipFor(hover) ?? tipFor(sel) ?? (rsel ? tipFor(rsel) : null);

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        The same modules as the Treemap, in rings. The inner ring is the repositories and the outer ring is their modules; the angle is {scope ? `${scope.display}'s commits` : size === "commits" ? "commits" : "lines"} ({fmt(total)} in all).
        {scope && <ScopeNote>Only the modules {scope.display} changed are shown.</ScopeNote>} Untick a status to hide those modules. Click a repository to keep its modules lit, or a module to show its details below the diagram.
      </p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        {!scope && radio("Angle", SIZES, size, "usize", "commits")}
        {radio("Colour", [["repo", "Repository"], ["status", "Add-on status"]], byStatus ? "status" : "repo", "ucolor", "repo")}
        <span className="text-slate-500">{plural(mods.length, "module")}</span>
      </div>
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <legend className="sr-only">Show modules with these statuses</legend><span className="text-slate-600">Status:</span>
        {STATUSES.map(([id, label]) => (
          <label key={id} className="inline-flex items-center gap-1 text-slate-700">
            <input type="checkbox" checked={shown.has(id)} onChange={() => toggleStatus(id)} />
            {byStatus && <span className="inline-block w-3 h-3 rounded-sm border border-slate-400" style={{ background: STATUS[id] }} aria-hidden="true" />}{label}
          </label>
        ))}
      </fieldset>
      {!byStatus && <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Colour key">
        {key.map(([label, c]) => <li key={label} className="inline-flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm border border-slate-400" style={{ background: c }} />{label}</li>)}
      </ul>}
      {mods.length === 0 ? <p className="text-sm italic text-slate-500">No module changes to show.</p> : (
        <div className="relative w-full max-w-[720px] mx-auto">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="block w-full h-auto select-none" role="group" aria-label={`Sunburst of ${mods.length} modules in ${repos.length} repositories; a table of the same numbers follows`}>
          {repos.map(r => {
            const [a0, a1] = repoArc.get(r)!, mid = (a0 + a1) / 2, on = !rsel || rsel === r;
            return (
              <g key={r} onMouseEnter={() => setHover(r)} onMouseLeave={() => setHover("")} onClick={() => put({ urepo: rsel === r ? "" : r, usel: "" })} style={{ cursor: "pointer" }} opacity={on ? 1 : 0.35}>
                                <path d={wedge(a0, a1, R0, R1)} fill={fillOf(r)[0]} stroke={rsel === r ? "#0f172a" : "#ffffff"} strokeWidth={rsel === r ? 2.5 : 1} />
                {(a1 - a0) * ((R0 + R1) / 2) > r.length * 6.5 && <text x={C + ((R0 + R1) / 2) * Math.cos(mid)} y={C + ((R0 + R1) / 2) * Math.sin(mid)} fontSize="10.5" fontWeight={700} textAnchor="middle" dominantBaseline="middle" fill={fillOf(r)[1]}>{r}</text>}
              </g>
            );
          })}
          {mods.map(x => {
            const [a0, a1] = modArc.get(x.id)!, mid = (a0 + a1) / 2, name = labelOf(x.id), big = x.v / total > 0.012, flip = Math.cos(mid) < 0;
            const deg = (mid * 180) / Math.PI;
            return (
              <g key={x.id} onMouseEnter={() => setHover(x.id)} onMouseLeave={() => setHover("")} onClick={() => put({ usel: sel === x.id ? "" : x.id })} style={{ cursor: "pointer" }} opacity={lit(x) ? 1 : 0.25}>
                <path d={wedge(a0, a1, R1 + 2, R2)} fill={colourOf(x)} stroke={sel === x.id ? "#0f172a" : "#ffffff"} strokeWidth={sel === x.id ? 2.5 : 0.6} />
                {big && <text transform={`translate(${C + ((R1 + R2) / 2 + 6) * Math.cos(mid)} ${C + ((R1 + R2) / 2 + 6) * Math.sin(mid)}) rotate(${flip ? deg + 180 : deg})`} fontSize="9.5" textAnchor="middle" dominantBaseline="middle" fill="#0f172a" pointerEvents="none">{name.length > 24 ? `${name.slice(0, 23)}…` : name}</text>}
              </g>
            );
          })}
        </svg>
        {tip && <div role="status" className="absolute z-10 pointer-events-none rounded bg-slate-900 px-2 py-1 text-xs text-white shadow-lg max-w-[16rem]"
          style={{ left: `${Math.min(85, Math.max(15, tip.x / SIZE * 100))}%`, top: `${tip.y / SIZE * 100}%`, transform: "translate(-50%, -115%)" }}>
          <span className="font-semibold">{tip.title}</span>{tip.lines.map(l => <span key={l} className="block">{l}</span>)}</div>}
        </div>
      )}
      {picked && (
        <div className="rounded border border-slate-300 bg-white px-3 py-2 text-sm space-y-1" role="region" aria-label="Selected module">
          <p className="font-semibold">{labelOf(picked.id)} <span className="font-normal text-slate-500">({picked.repo})</span></p>
          <p>{scope ? `${fmt(picked.v)} of ${scope.display}'s commits; ` : ""}{fmt(picked.a.commits)} commits and {fmt(picked.a.lines)} lines in all; first change {picked.a.first}, last change {picked.a.last}; status {status.get(picked.id) ?? "none"}.</p>
          <p className="flex flex-wrap gap-x-4">
            <Link className="text-indigo-600 hover:underline" to={routeForEntity(picked.id) ?? "/graph"}>Open {labelOf(picked.id)}</Link>
            <Link className="text-indigo-600 hover:underline" to={`/graph?sel=${picked.id}`}>Show in the Code graph</Link>
          </p>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-indigo-600">Table: the largest modules</summary>
        <table className="mt-2 text-sm">
          <thead><tr className="text-left text-slate-500"><th className="pr-4 font-normal">Module</th><th className="pr-4 font-normal">Repository</th><th className="pr-4 font-normal">{scope ? "Their commits" : size === "commits" ? "Commits" : "Lines"}</th><th className="font-normal">Last change</th></tr></thead>
          <tbody>{[...mods].sort((a, b) => b.v - a.v).slice(0, 40).map(x => <tr key={x.id}><td className="pr-4"><Link className="text-indigo-600 hover:underline" to={routeForEntity(x.id) ?? "/graph"}>{labelOf(x.id)}</Link></td><td className="pr-4">{x.repo}</td><td className="pr-4 tabular-nums">{fmt(x.v)}</td><td>{x.a.last}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}

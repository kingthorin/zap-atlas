import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AddOn, ModuleActivity, loadAddons, loadModuleActivity } from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";
import ScopeNote from "../../components/scope-note";
import { useScope, scopedModuleCommits } from "../../lib/scope";
import { routeForEntity } from "../../lib/routes";
import { fillOf, labelOf, plural, repoOf } from "./deps";

const W = 1000, H = 600, HEAD = 15;
const SIZES: [string, string][] = [["commits", "Commits"], ["lines", "Lines (includes word lists and translations)"]];
const COLOURS: [string, string][] = [["repo", "Repository"], ["status", "Add-on status"], ["recent", "Last change"]];
/** Fills with the text colour that reads on each (all pass 4.5:1). */
const STATUSES: [string, string][] = [["release", "release"], ["beta", "beta"], ["alpha", "alpha (includes add-ons that declare no status)"], ["none", "not an add-on"]];
const STATUS: Record<string, [string, string]> = { release: ["#8fd4c9", "#0f172a"], beta: ["#e8d28a", "#0f172a"], alpha: ["#f6b48a", "#0f172a"], none: ["#cbd5e1", "#0f172a"] };
const RECENT: [string, [string, string]][] = [["within 3 months", ["#1e4f91", "#ffffff"]], ["3 to 12 months", ["#5b92d6", "#0f172a"]], ["1 to 3 years", ["#9ec5f4", "#0f172a"]], ["3 to 6 years", ["#cfe2f8", "#0f172a"]], ["older", ["#e5e7eb", "#0f172a"]]];

interface Box { x: number; y: number; w: number; h: number }
interface Item { id: string; value: number }

/** Squarified treemap: lays items (largest first) into rows whose cells stay close to square. */
function squarify(items: Item[], box: Box): Map<string, Box> {
  const out = new Map<string, Box>(), list = [...items].sort((a, b) => b.value - a.value), total = list.reduce((s, i) => s + i.value, 0);
  if (!total || box.w <= 0 || box.h <= 0) return out;
  let { x, y, w, h } = box, rest = total, i = 0;
  const worst = (row: Item[], side: number, scale: number) => {
    const sum = row.reduce((s, r) => s + r.value, 0) * scale, max = Math.max(...row.map(r => r.value)) * scale, min = Math.min(...row.map(r => r.value)) * scale;
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };
  while (i < list.length) {
    const side = Math.min(w, h), scale = (w * h) / rest, row: Item[] = [list[i]];
    let j = i + 1;
    while (j < list.length && worst([...row, list[j]], side, scale) <= worst(row, side, scale)) row.push(list[j++]);
    const sum = row.reduce((s, r) => s + r.value, 0), thick = (sum * scale) / side;
    let o = 0;
    for (const r of row) {
      const len = (r.value * scale) / thick;
      out.set(r.id, w >= h ? { x, y: y + o, w: thick, h: len } : { x: x + o, y, w: len, h: thick });
      o += len;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    rest -= sum; i = j;
  }
  return out;
}

/** A treemap of modules grouped by repository: area is commits or lines, colour is the repository, the add-on status or how recently it changed. */
export default function Treemap() {
  const [params, setParams] = useSearchParams();
  const [activity, setActivity] = useState<Record<string, ModuleActivity> | null>(null);
  const [addons, setAddons] = useState<AddOn[] | null>(null);
  const [error, setError] = useState("");
  const scope = useScope();                                                   // contributor mode: the area is the person's commits per module, and modules they never changed drop out
  const [mine, setMine] = useState<Map<string, number> | null>(null);
  useEffect(() => { setMine(null); if (scope) scopedModuleCommits(scope).then(setMine).catch(e => setError(String(e?.message ?? e))); }, [scope]);
  useEffect(() => { Promise.all([loadModuleActivity(), loadAddons()]).then(([a, b]) => { setActivity(a); setAddons(b); }).catch(e => setError(String(e?.message ?? e))); }, []);

  const size = scope ? "commits" : SIZES.some(([id]) => id === params.get("tsize")) ? params.get("tsize")! as "commits" | "lines" : "commits";
  const colour = COLOURS.some(([id]) => id === params.get("tcolor")) ? params.get("tcolor")! : "repo";
  const sel = params.get("tsel") ?? "", rsel = params.get("trepo") ?? "";
  const [hover, setHover] = useState("");                                      // a module id or repository name under the pointer
  const rawStatus = params.get("tstatus");                                     // the statuses shown; left out means all, "-" means none
  const shown = useMemo(() => new Set(rawStatus === null ? STATUSES.map(([id]) => id) : rawStatus.split(",").filter(id => STATUSES.some(([k]) => k === id))), [rawStatus]);
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; }, { replace: true });

  const layout = useMemo(() => {
    if (!activity || !addons || (scope && !mine)) return null;
    const status = new Map(addons.map(a => [a.module, a.status || "alpha"]));
    const mods = Object.entries(activity).map(([id, a]) => ({ id, a, v: mine ? mine.get(id) ?? 0 : a[size], repo: repoOf(id) })).filter(m => m.v > 0 && shown.has(status.get(m.id) ?? "none"));
    const repos = [...new Set(mods.map(m => m.repo))].sort();
    const groups = squarify(repos.map(r => ({ id: r, value: mods.filter(m => m.repo === r).reduce((s, m) => s + m.v, 0) })), { x: 0, y: 0, w: W, h: H });
    const cells = new Map<string, Box>();
    for (const r of repos) {
      const g = groups.get(r)!;
      for (const [id, b] of squarify(mods.filter(m => m.repo === r).map(m => ({ id: m.id, value: m.v })), { x: g.x + 1, y: g.y + HEAD, w: g.w - 2, h: g.h - HEAD - 1 })) cells.set(id, b);
    }
    return { mods, repos, groups, cells, status };
  }, [activity, addons, size, mine, scope, shown]);

  if (error) return <ErrorBox message={error} />;
  if (!layout) return <Loading />;
  const { mods, repos, groups, cells, status } = layout;
  const months = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  const newest = Math.max(...mods.map(m => months(m.a.last)));                // ages count back from the newest change in the data, not from today
  const bucket = (last: string) => { const age = newest - months(last); return age <= 3 ? 0 : age <= 12 ? 1 : age <= 36 ? 2 : age <= 72 ? 3 : 4; };
  const fill = (id: string, a: ModuleActivity): [string, string] =>
    colour === "status" ? STATUS[status.get(id) ?? "none"] ?? STATUS.none : colour === "recent" ? RECENT[bucket(a.last)][1] : fillOf(repoOf(id));
  const key: [string, string][] = colour === "status" ? [["release", STATUS.release[0]], ["beta", STATUS.beta[0]], ["alpha (also add-ons that declare no status)", STATUS.alpha[0]], ["not an add-on", STATUS.none[0]]]
    : colour === "recent" ? RECENT.map(([l, [f]]) => [l, f]) : repos.map(r => [r, fillOf(r)[0]]);
  const picked = mods.find(m => m.id === sel);
  // The tooltip follows the pointer's cell, and stays on the selected module (or repository) when nothing is hovered.
  const fmt = (n: number) => n.toLocaleString("en-US");
  const tipFor = (id: string) => {
    const m = mods.find(k => k.id === id), b = cells.get(id);
    if (m && b) return { x: b.x + b.w / 2, y: b.y + Math.min(b.h, 30), title: `${labelOf(m.id)} (${m.repo})`, lines: [scope ? `${fmt(m.v)} of ${scope.display}'s commits` : `${fmt(m.a.commits)} commits, ${fmt(m.a.lines)} lines`, `last change ${m.a.last}`, `status ${status.get(m.id) ?? "none"}`] };
    const g = groups.get(id);
    if (!g) return null;
    const inRepo = mods.filter(k => k.repo === id);
    return { x: g.x + Math.min(g.w, 120) / 2, y: g.y + 12, title: id, lines: [plural(inRepo.length, "module"), `${fmt(inRepo.reduce((n, k) => n + k.v, 0))} ${scope ? "of their commits" : size}`] };
  };
  const tip = tipFor(hover) ?? tipFor(sel) ?? (rsel ? tipFor(rsel) : null);
  const toggleStatus = (id: string) => {
    const next = new Set(shown); next.has(id) ? next.delete(id) : next.add(id);
    put({ tstatus: next.size === STATUSES.length ? "" : STATUSES.filter(([k]) => next.has(k)).map(([k]) => k).join(",") || "-" });
  };
  const total = mods.reduce((s, m) => s + m.v, 0);
  const radio = (name: string, opts: [string, string][], value: string, key: string, dflt: string) => (
    <fieldset className="inline-flex flex-wrap items-center gap-x-3"><legend className="sr-only">{name}</legend><span className="text-slate-600">{name}:</span>
      {opts.map(([id, label]) => <label key={id} className="inline-flex items-center gap-1 text-slate-700"><input type="radio" name={key} checked={value === id} onChange={() => put({ [key]: id === dflt ? "" : id })} />{label}</label>)}
    </fieldset>
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Every module as a rectangle, grouped by repository. The area is {scope ? `${scope.display}'s commits in the module` : `the module's ${size === "commits" ? "commits" : "lines"}`} ({fmt(total)} in all) and the colour shows {colour === "repo" ? "its repository" : colour === "status" ? "its add-on status" : "when it last changed"}. {scope && <ScopeNote>Only the modules {scope.display} changed are shown.</ScopeNote>} Untick a status to hide those modules. Click a repository to keep its modules lit, or a module to show its details below the treemap.
      </p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        {!scope && radio("Area", SIZES, size, "tsize", "commits")}
        {radio("Colour", COLOURS, colour, "tcolor", "repo")}
        <span className="text-slate-500">{plural(mods.length, "module")}</span>
      </div>
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <legend className="sr-only">Show modules with these statuses</legend><span className="text-slate-600">Status:</span>
        {STATUSES.map(([id, label]) => (
          <label key={id} className="inline-flex items-center gap-1 text-slate-700">
            <input type="checkbox" checked={shown.has(id)} onChange={() => toggleStatus(id)} />
            {colour === "status" && <span className="inline-block w-3 h-3 rounded-sm border border-slate-400" style={{ background: STATUS[id][0] }} aria-hidden="true" />}{label}
          </label>
        ))}
      </fieldset>
      {colour !== "status" && <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Colour key">
        {key.map(([label, c]) => <li key={label} className="inline-flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm border border-slate-400" style={{ background: c }} />{label}</li>)}
      </ul>}
      <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto select-none" role="group" aria-label={`Treemap of ${mods.length} modules; a table of the same numbers follows`}>
        {repos.map(r => { const g = groups.get(r)!; return <g key={r} onMouseEnter={() => setHover(r)} onMouseLeave={() => setHover("")} onClick={() => put({ trepo: rsel === r ? "" : r, tsel: "" })} style={{ cursor: "pointer" }}>
          <rect x={g.x} y={g.y} width={g.w} height={g.h} className="tm-group" stroke={rsel === r ? "#0f172a" : undefined} strokeWidth={rsel === r ? 2.5 : undefined} />
          <text x={g.x + 4} y={g.y + 11} fontSize="10.5" fontWeight={700} fill="currentColor" className="text-slate-700">{g.w > 60 ? r : ""}</text>
        </g>; })}
        {mods.map(m => {
          const b = cells.get(m.id); if (!b) return null;
          const [bg, fg] = fill(m.id, m.a), name = labelOf(m.id), room = b.w > name.length * 5.2 + 6 && b.h > 14;
          return (
            <g key={m.id} onMouseEnter={() => setHover(m.id)} onMouseLeave={() => setHover("")} onClick={() => put({ tsel: sel === m.id ? "" : m.id })} style={{ cursor: "pointer" }} opacity={!rsel || m.repo === rsel ? 1 : 0.25}>
              <rect x={b.x} y={b.y} width={Math.max(b.w - 1, 0)} height={Math.max(b.h - 1, 0)} fill={bg} stroke={sel === m.id ? "#0f172a" : "#ffffff"} strokeWidth={sel === m.id ? 2.5 : 0.8} />
              {room && <text x={b.x + 3} y={b.y + 11} fontSize="9.5" fill={fg}>{name}</text>}
            </g>
          );
        })}
      </svg>
      {tip && <div role="status" className="absolute z-10 pointer-events-none rounded bg-slate-900 px-2 py-1 text-xs text-white shadow-lg max-w-[16rem]"
        style={{ left: `${Math.min(85, Math.max(15, tip.x / W * 100))}%`, top: `${tip.y / H * 100}%`, transform: "translate(-50%, 8%)" }}>
        <span className="font-semibold">{tip.title}</span>{tip.lines.map(l => <span key={l} className="block">{l}</span>)}</div>}
      </div>
      {picked && (
        <div className="rounded border border-slate-300 bg-white px-3 py-2 text-sm space-y-1" role="region" aria-label="Selected module">
          <p className="font-semibold">{labelOf(picked.id)} <span className="font-normal text-slate-500">({picked.repo})</span></p>
          <p>{fmt(picked.a.commits)} commits and {fmt(picked.a.lines)} lines; first change {picked.a.first}, last change {picked.a.last}; status {status.get(picked.id) ?? "none"}.</p>
          <p className="flex flex-wrap gap-x-4">
            <Link className="text-indigo-600 hover:underline" to={routeForEntity(picked.id) ?? "/graph"}>Open {labelOf(picked.id)}</Link>
            <Link className="text-indigo-600 hover:underline" to={`/graph?sel=${picked.id}`}>Show in the Code graph</Link>
          </p>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-indigo-600">Table: the largest modules</summary>
        <table className="mt-2 text-sm">
          <thead><tr className="text-left text-slate-500"><th className="pr-4 font-normal">Module</th><th className="pr-4 font-normal">Repository</th>{scope && <th className="pr-4 font-normal">Their commits</th>}<th className="pr-4 font-normal">Commits</th><th className="pr-4 font-normal">Lines</th><th className="font-normal">Last change</th></tr></thead>
          <tbody>{[...mods].sort((a, b) => b.v - a.v).slice(0, 40).map(m => <tr key={m.id}><td className="pr-4"><Link className="text-indigo-600 hover:underline" to={routeForEntity(m.id) ?? "/graph"}>{labelOf(m.id)}</Link></td><td className="pr-4">{m.repo}</td>{scope && <td className="pr-4 tabular-nums">{fmt(m.v)}</td>}<td className="pr-4 tabular-nums">{fmt(m.a.commits)}</td><td className="pr-4 tabular-nums">{fmt(m.a.lines)}</td><td>{m.a.last}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}

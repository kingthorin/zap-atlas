import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AddOn, Milestone, loadAddons, loadMilestones } from "../lib/data";
import { Lifecycle, Phase, addonLifecycles } from "../lib/lifecycle";
import { SortTh, useSort } from "./sortable";
import { Loading, ErrorBox } from "./ui";
import { idPath } from "../lib/routes";

const PHASES: [Phase, string][] = [["current", "Current"], ["dormant", "Dormant"], ["gone", "Retired"]];
const DEFAULT: Phase[] = ["current", "dormant"];
const BAR: Record<Phase, string> = { current: "bg-indigo-500", dormant: "bg-amber-500", gone: "bg-slate-400" };
const t = (d: string) => Date.parse(d);

/** Add-ons from first to latest release: where each stands now (current, dormant, or no longer an add-on). Built from release tags only. */
export default function LifecycleView() {
  const [data, setData] = useState<{ ms: Milestone[]; addons: AddOn[] } | null>(null);
  const [error, setError] = useState("");
  const [params, setParams] = useSearchParams();
  const raw = params.get("life");                                  // absent: the default; "none": nothing chosen
  const chosen: Phase[] = raw === null ? DEFAULT : PHASES.map(p => p[0]).filter(k => raw.split(",").includes(k));
  const toggleSet = (k: Phase) => setParams(p => {
    const next = PHASES.map(x => x[0]).filter(x => (x === k ? !chosen.includes(x) : chosen.includes(x)));
    const n = new URLSearchParams(p);
    next.join() === DEFAULT.join() ? n.delete("life") : n.set("life", next.join(",") || "none");
    return n;
  }, { replace: true });
  useEffect(() => { Promise.all([loadMilestones(), loadAddons()]).then(([ms, addons]) => setData({ ms, addons })).catch(e => setError(e.message)); }, []);
  const life = useMemo(() => (data ? addonLifecycles(data.ms, data.addons) : null), [data]);
  const shown0 = useMemo(() => (life?.rows ?? []).filter(r => chosen.includes(r.phase)), [life, raw]);
  const { sorted, sort, toggle } = useSort<Lifecycle>(shown0, {
    name: r => r.name, status: r => r.phase, first: r => r.first, last: r => r.last, releases: r => r.releases,
  }, { key: "first", dir: "desc" });
  if (error) return <ErrorBox message={error} />;
  if (!life) return <Loading />;
  const min = Math.min(...life.rows.map(r => t(r.first))), max = t(life.latest), span = Math.max(1, max - min);
  const pos = (d: string) => ((t(d) - min) / span) * 100;
  const count = (p: Phase) => life.rows.filter(r => r.phase === p).length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        Each add-on from its first release tag to its latest (add-on release tags begin in 2019, so earlier history is not shown). Dormant: a current add-on with no release for two years. Retired: a release tag with no add-on of that name now,
        and no release for a year. Status changes over time (alpha, beta, release) are not shown because the dataset keeps the status only for the current revision.
        Names are matched to current add-ons by tag, so renamed or merged add-ons can appear under Retired{life.skipped ? `, and ${life.skipped} tags that are still released but match no current add-on are left out` : ""}. The per-platform webdriver packages are counted with webdrivers.
      </p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Lifecycle phases">
        {PHASES.map(([k, l]) => (
          <button key={k} aria-pressed={chosen.includes(k)} onClick={() => toggleSet(k)}
            className={`px-2 py-0.5 rounded text-xs border ${chosen.includes(k) ? "bg-zap-orange-deep text-white border-zap-orange-deep" : "bg-white text-slate-700 border-slate-300"}`}><span className={`inline-block w-2 h-2 rounded-full ring-1 ring-white mr-1 ${BAR[k]}`} aria-hidden="true" />{l} ({count(k)})</button>
        ))}
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[40rem] table-fixed text-sm border-collapse">
        <colgroup><col className="w-56" /><col className="w-20" /><col className="w-32" /><col className="w-36" /><col className="w-20" /><col /></colgroup>
        <thead><tr className="text-left text-slate-500 border-b border-slate-200">
          <SortTh label="Add-on" col="name" sort={sort} toggle={toggle} className="pb-1" /><SortTh label="Phase" col="status" sort={sort} toggle={toggle} className="pb-1 pl-3" />
          <SortTh label="First release" col="first" sort={sort} toggle={toggle} className="pb-1 pl-3" /><SortTh label="Latest release" col="last" sort={sort} toggle={toggle} className="pb-1 pl-3" />
          <SortTh label="Releases" col="releases" sort={sort} toggle={toggle} className="pb-1 text-right pl-3" />
          <th className="pb-1 pl-3 font-semibold">{life.rows.length ? `${new Date(min).getUTCFullYear()} to ${new Date(max).getUTCFullYear()}` : ""}</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {sorted.map(r => (
            <tr key={r.key}>
              <td className="py-0.5 truncate" title={r.name}>{r.id ? <Link className="text-indigo-600 hover:underline" to={`/addon/${idPath(r.id)}`}>{r.name}</Link> : r.name}</td>
              <td className="py-0.5 pl-3 text-xs whitespace-nowrap">{PHASES.find(p => p[0] === r.phase)![1]}</td>
              <td className="py-0.5 pl-3 whitespace-nowrap tabular-nums">{r.first}</td>
              <td className="py-0.5 pl-3 whitespace-nowrap tabular-nums">{r.last}</td>
              <td className="py-0.5 pl-3 text-right tabular-nums">{r.releases}</td>
              <td className="py-0.5 pl-3" aria-hidden="true">
                <div className="relative h-2 rounded bg-slate-500/20"><div className={`absolute h-2 rounded ${BAR[r.phase]}`} style={{ left: `${pos(r.first)}%`, width: `max(3px, ${pos(r.last) - pos(r.first)}%)` }} /></div>
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}

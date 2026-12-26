import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AddOn, CodeDocs, loadAddons, loadCodeDocs } from "../lib/data";
import { SortTh, useSort } from "../components/sortable";
import { Loading, ErrorBox } from "../components/ui";
import { idPath } from "../lib/routes";

const PERIODS: [string, string, number][] = [["all", "All time", 0], ["12", "Last 12 months", 12], ["24", "Last 24 months", 24], ["60", "Last 5 years", 60]];
const MIN_CODE = 3;      // fewer code commits than this in the period is not a pattern

interface Row { addon: AddOn; code: number; help: number; both: number; lastCode: string; lastHelp: string; everHelp: boolean; ratio: number }

const monthsBack = (month: string, n: number) => { const [y, m] = month.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 - n, 1)); return d.toISOString().slice(0, 7); };

/**
 * The Code explorer's Code and docs view: for each add-on, commits that changed its Java or Kotlin code against commits that changed its help pages,
 * in a period. Add-ons with a lot of code change and no help change come first. Counts are commits, not size, and many code changes need no doc
 * change, so this is a list to look at, not a verdict.
 */
export default function CodeDocsTab({ selected }: { selected: string }) {
  const [data, setData] = useState<{ docs: CodeDocs; addons: AddOn[] } | null>(null);
  const [error, setError] = useState("");
  const [period, setPeriod] = useState("24");
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  useEffect(() => { Promise.all([loadCodeDocs(), loadAddons()]).then(([docs, addons]) => setData({ docs, addons })).catch(e => setError(e.message)); }, []);

  const view = useMemo(() => {
    if (!data) return null;
    const latest = Object.values(data.docs).flatMap(m => Object.keys(m)).sort().pop() ?? "";
    const back = PERIODS.find(p => p[0] === period)![2];
    const from = back && latest ? monthsBack(latest, back - 1) : "";
    const rows: Row[] = [];
    for (const addon of data.addons) {
      const months = data.docs[addon.module];
      if (!months) continue;
      let code = 0, help = 0, both = 0, lastCode = "", lastHelp = "", everHelp = false;
      for (const [month, [c, h, b]] of Object.entries(months)) {
        if (h) everHelp = true;
        if (from && month < from) continue;
        code += c; help += h; both += b;
        if (c && month > lastCode) lastCode = month;
        if (h && month > lastHelp) lastHelp = month;
      }
      if (code >= MIN_CODE) rows.push({ addon, code, help, both, lastCode, lastHelp, everHelp, ratio: code / (help + 1) });
    }
    rows.sort((a, b) => b.ratio - a.ratio || b.code - a.code || a.addon.name.localeCompare(b.addon.name));
    return { rows, from, latest };
  }, [data, period]);

  const flagged = (r: Row) => r.help === 0;
  const matching = (view?.rows ?? []).filter(r => (!flaggedOnly || flagged(r)) && (!selected || r.addon.module === selected));
  const { sorted: shown, sort, toggle } = useSort(matching, {          // a hook: it stays above the early returns
    name: r => r.addon.name, code: r => r.code, help: r => r.help, both: r => r.both, lastCode: r => r.lastCode, lastHelp: r => r.lastHelp,
    note: r => (!r.everHelp ? 2 : flagged(r) ? 1 : 0),
  });
  if (error) return <ErrorBox message={error} />;
  if (!data || !view) return <Loading />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600 max-w-3xl">
        Commits that changed an add-on's Java or Kotlin code (not tests) against commits that changed its English help pages. Add-ons with the most code change per help change come first.
        Many code changes need no doc change, so read this as a list to look at, not a verdict. Only add-ons with at least {MIN_CODE} code commits in the period are listed.
        {selected ? " Showing the selected module; clear the selection for all add-ons." : ""}
      </p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label>Period <select value={period} onChange={e => setPeriod(e.target.value)} className="border border-slate-300 rounded px-2 py-1 bg-white">
          {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={flaggedOnly} onChange={e => setFlaggedOnly(e.target.checked)} />Only add-ons with no help change</label>
        <span className="text-slate-500" aria-live="polite">{shown.length} add-ons{view.from ? `, ${view.from} to ${view.latest}` : ""}</span>
      </div>
      {shown.length === 0 ? <p className="text-sm italic text-slate-500">No add-ons match.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-sm border-collapse">
          <thead><tr className="text-left text-slate-500 border-b border-slate-200">
            <SortTh label="Add-on" col="name" sort={sort} toggle={toggle} className="pb-1" /><SortTh label="Code" col="code" sort={sort} toggle={toggle} className="pb-1 text-right pl-3" />
            <SortTh label="Help" col="help" sort={sort} toggle={toggle} className="pb-1 text-right pl-3" /><SortTh label="Both" col="both" sort={sort} toggle={toggle} className="pb-1 text-right pl-3" />
            <SortTh label="Last code" col="lastCode" sort={sort} toggle={toggle} className="pb-1 pl-3" /><SortTh label="Last help" col="lastHelp" sort={sort} toggle={toggle} className="pb-1 pl-3" />
            <SortTh label="Note" col="note" sort={sort} toggle={toggle} className="pb-1 pl-3" />
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map(r => (
              <tr key={r.addon.id}>
                <td className="py-0.5"><Link className="text-indigo-600 hover:underline" to={`/addon/${idPath(r.addon.id)}`}>{r.addon.name}</Link></td>
                <td className="py-0.5 text-right pl-3 tabular-nums">{r.code}</td>
                <td className="py-0.5 text-right pl-3 tabular-nums">{r.help}</td>
                <td className="py-0.5 text-right pl-3 tabular-nums">{r.both}</td>
                <td className="py-0.5 pl-3 whitespace-nowrap">{r.lastCode || "-"}</td>
                <td className="py-0.5 pl-3 whitespace-nowrap">{r.lastHelp || "-"}</td>
                <td className="py-0.5 pl-3 text-xs">{!r.everHelp ? <span className="px-1 rounded bg-amber-100 text-amber-800">no help pages</span>
                  : flagged(r) ? <span className="px-1 rounded bg-amber-100 text-amber-800">no help change</span> : ""}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

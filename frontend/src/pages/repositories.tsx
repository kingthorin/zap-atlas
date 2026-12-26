import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CodeDocs, LanguageRow, ModuleActivity, Timeline, loadCodeDocs, loadModuleActivity, loadRepos, loadModules, loadLanguages, loadTimeline, loadMilestones, historyLink } from "../lib/data";
import { Sparkline, recentMonths } from "../components/activity";
import { Loading, ErrorBox } from "../components/ui";
import { idPath, qv } from "../lib/routes";

const FOLD_ABOVE = 5; // repositories with more modules than this fold the list away

function ModuleList({ repo, mods }: { repo: string; mods: any[] }) {
  return (
    <ul className="divide-y divide-slate-100">
      {mods.map(m => (
        <li key={m.id} className="p-2">
          <div className="font-medium truncate">
            <Link className="text-indigo-600 hover:underline" to={`/module/${repo}/${m.path}`}>{m.name}</Link>
            {m.addon && <Link className="ml-2 text-xs text-slate-500 hover:underline" to={`/addon/${idPath(`addon:${m.name}`)}`}>add-on</Link>}
          </div>
          <div className="text-xs text-slate-500">{m.path}</div>
        </li>
      ))}
    </ul>
  );
}

/** Add-ons with at least 3 code commits and no help commit in the given months (the Code and docs tab's flag). */
function driftCount(drift: CodeDocs, repo: string, months: string[]): number {
  const keep = new Set(months);
  let n = 0;
  for (const [id, rows] of Object.entries(drift)) {
    if (!id.startsWith(`module:${repo}:`)) continue;
    let code = 0, help = 0;
    for (const [m, v] of Object.entries(rows)) if (keep.has(m)) { code += v[0] + v[2]; help += v[1] + v[2]; }
    if (code >= 3 && help === 0) n++;
  }
  return n;
}

export default function Repositories() {
  const [repos, setRepos] = useState<any[]>([]);
  const [modules, setModules] = useState<any[]>([]);
  const [langs, setLangs] = useState<LanguageRow[]>([]);
  const [error, setError] = useState("");
  const [tl, setTl] = useState<Timeline | null>(null);
  const [activity, setActivity] = useState<Record<string, ModuleActivity>>({});
  const [drift, setDrift] = useState<CodeDocs>({});
  const [releaseKinds, setReleaseKinds] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    Promise.all([loadRepos(), loadModules(), loadLanguages()])
      .then(([r, m, l]) => { setRepos(r); setModules(m); setLangs(l); })
      .catch(e => setError(e.message));
    loadTimeline().then(setTl).catch(() => {});
    loadModuleActivity().then(setActivity).catch(() => {});
    loadCodeDocs().then(setDrift).catch(() => {});
    loadMilestones().then(ms => {
      const n = new Map<string, Map<string, number>>();
      for (const m of ms) { const k = n.get(m.repository) ?? n.set(m.repository, new Map()).get(m.repository)!; k.set(m.kind, (k.get(m.kind) ?? 0) + 1); }
      setReleaseKinds(new Map([...n].map(([r, k]) => [r, [...k].sort((a, b) => b[1] - a[1])[0][0]])));
    }).catch(() => {});
  }, []);

  if (error) return <ErrorBox message={error} />;
  if (!repos.length && !modules.length) return <Loading />;

  const byRepo: Record<string, any[]> = {};
  for (const m of modules) {
    (byRepo[m.repository] ||= []).push(m);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Repositories</h1>
      <p className="text-slate-600">
        Module boundaries discovered from Gradle. Each add-on is a Gradle
        module with its own ZapAddOn.xml metadata.
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {repos.map(repo => {
          const mods = byRepo[repo.name] || [];
          const months = tl ? recentMonths(tl, repo.name, 60) : [];
          const recent = months.reduce((n, d) => n + d.commits, 0);
          const lastActive = tl ? Object.keys(tl[repo.name] ?? {}).sort().at(-1) : undefined;
          const busiest = mods.map(m => ({ m, c: activity[m.id]?.commits ?? 0 })).filter(x => x.c > 0).sort((a, b) => b.c - a.c).slice(0, 3);
          const stale = tl ? driftCount(drift, repo.name, months.slice(-24).map(d => d.month)) : 0;
          return (
            <div key={repo.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 mb-3">
                <span className="font-semibold">{repo.name}</span>
                <span className="text-xs bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded">{mods.length} modules</span>
              </div>
              <div className="text-xs text-slate-500 mb-3">{repo.url}</div>
              <div className="text-sm font-mono text-slate-400 mb-3">SHA {repo.sha?.slice(0,10)}…</div>
              {months.length > 0 && (
                <div className="mb-3">
                  <Sparkline data={months} label={`Commits per month for the last 5 years: ${recent} in total`} />
                  <div className="text-xs text-slate-500">{recent.toLocaleString()} commits in 5 years{lastActive ? `, last active ${lastActive}` : ""}</div>
                </div>
              )}
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm mb-3">
                <Link className="text-indigo-600 hover:underline" to={historyLink(repo.name, (lastActive ?? "0000-00").slice(0, 4) + "-01", (lastActive ?? "0000-00").slice(0, 4) + "-12")}>History</Link>
                <Link className="text-indigo-600 hover:underline" to={`/timeline?hide=${repos.filter(r => r.name !== repo.name).map(r => r.name).join(",")}`}>Timeline</Link>
                {releaseKinds.has(repo.name) && <Link className="text-indigo-600 hover:underline" to={`/releases?${releaseKinds.get(repo.name) === "core-release" ? "" : `kind=${releaseKinds.get(repo.name)}&`}repo=${repo.name}`}>Releases</Link>}
              </div>
              {busiest.length > 0 && (
                <div className="text-xs text-slate-600 mb-3">Busiest: {busiest.map(({ m, c }, i) => (
                  <span key={m.id}>{i > 0 && ", "}<Link className="text-indigo-600 hover:underline" to={`/module/${repo.name}/${m.path}`}>{m.name}</Link> ({c.toLocaleString()})</span>
                ))}</div>
              )}
              {stale > 0 && (
                <div className="text-xs mb-3"><Link className="text-indigo-600 hover:underline" to={`/code?view=docs&sel=${qv(`repo:${repo.name}`)}`}>{stale} add-on{stale === 1 ? "" : "s"}</Link> <span className="text-slate-600">with code changes and no help change in 2 years</span></div>
              )}
              <LanguageBars rows={langs.filter(l => l.repository === repo.name)} />
              {mods.length === 0
                ? <div className="text-xs text-slate-400 p-2 italic">no modules discovered</div>
                : mods.length > FOLD_ABOVE
                  ? <details><summary className="cursor-pointer text-sm text-indigo-600 mb-1">Modules ({mods.length})</summary><ModuleList repo={repo.name} mods={mods} /></details>
                  : <ModuleList repo={repo.name} mods={mods} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Lines per language for one repo, as a labelled table with bars (not colour-only). */
function LanguageBars({ rows }: { rows: LanguageRow[] }) {
  const totals = new Map<string, { files: number; lines: number }>();
  for (const r of rows) {
    const t = totals.get(r.language) ?? { files: 0, lines: 0 };
    t.files += r.files; t.lines += r.lines; totals.set(r.language, t);
  }
  const top = [...totals.entries()].filter(([, t]) => t.lines > 0).sort((a, b) => b[1].lines - a[1].lines).slice(0, 5);
  const max = top[0]?.[1].lines || 1;
  if (!top.length) return null;
  return (
    <table className="w-full text-xs mb-3" aria-label="Lines of code by language">
      <tbody>
        {top.map(([lang, t]) => (
          <tr key={lang}>
            <td className="pr-2 w-20">{lang}</td>
            <td className="w-full"><div className="h-2 rounded bg-indigo-500" style={{ width: `${Math.max(2, (t.lines / max) * 100)}%` }} /></td>
            <td className="pl-2 whitespace-nowrap text-right text-slate-500">{t.lines.toLocaleString()} lines · {t.files.toLocaleString()} files</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

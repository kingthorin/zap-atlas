import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AddOn, Commit, Doc, Milestone, loadAddons, loadCommitAddons, loadCommits, loadDocs, loadHistoryIndex, loadMilestones } from "../../lib/data";
import { idPath, qv } from "../../lib/routes";

interface Info { addon?: AddOn; docs: Doc[]; releases: Milestone[]; commits: Commit[]; lastYear: string }
const SHOWN = 5;

/** What a module's own page would show, in brief and with links out: releases, recent commits, help pages, drift. Add-ons also get the page and the commits. */
export default function NodeDrawer({ moduleId, repo, path }: { moduleId: string; repo: string; path: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    let live = true;
    setInfo(null);
    (async () => {
      const [addons, docs, milestones] = await Promise.all([loadAddons(), loadDocs(), loadMilestones()]);
      const addon = addons.find(a => a.module === moduleId);
      let commits: Commit[] = [], lastYear = "";
      if (addon && repo === "zap-extensions") {                       // the commit-to-add-on index exists for this repository only
        const key = addon.id.replace("addon:", "");
        const years = Object.keys((await loadHistoryIndex())[repo] ?? {}).sort().reverse();
        for (const y of years) {
          const touched = await loadCommitAddons(y);
          const rows = (await loadCommits(repo, y)).filter(c => (touched[c.sha.slice(0, 10)] ?? []).includes(key));
          commits = [...commits, ...rows.sort((a, b) => b.committer_date.localeCompare(a.committer_date))];
          if (!lastYear && rows.length) lastYear = y;
          if (commits.length >= SHOWN) break;
        }
      }
      if (live) setInfo({
        addon, commits: commits.slice(0, SHOWN), lastYear,
        docs: docs.filter(d => d.module === moduleId),
        releases: addon ? milestones.filter(m => m.addon === addon.id).sort((a, b) => b.date.localeCompare(a.date)) : [],
      });
    })().catch(() => live && setInfo({ docs: [], releases: [], commits: [], lastYear: "" }));
    return () => { live = false; };
  }, [moduleId, repo]);

  const link = "text-indigo-600 hover:underline";
  if (!info) return <p className="mt-3 text-xs text-slate-500">Loading details…</p>;
  const { addon, docs, releases, commits, lastYear } = info;
  return (
    <section aria-label={`Details of ${path}`} className="mt-3 pt-3 border-t border-slate-200 space-y-2 text-xs">
      <h3 className="font-semibold text-sm">Details</h3>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {addon && <Link className={link} to={`/addon/${idPath(addon.id)}`}>Add-on page</Link>}
        <Link className={link} to={`/module/${repo}/${path}`}>Module page</Link>
        <Link className={link} to={`/code?view=docs&sel=${qv(`module:${repo}:${path}`)}`}>Code against help changes</Link>
        {addon && repo === "zap-extensions" && lastYear && (
          <Link className={link} to={`/history?${new URLSearchParams({ repo, from: `${lastYear}-01`, to: `${lastYear}-12`, addon: addon.id.replace("addon:", "") })}`}>History</Link>)}
      </div>
      {addon && (
        <div><span className="text-slate-500">Releases ({releases.length}):</span>{" "}
          {releases.length === 0 ? "none found" : releases.slice(0, SHOWN).map(r => (
            <Link key={r.id} className={`${link} mr-2`} to={`/release/${idPath(r.id)}`}>{r.version}</Link>))}
          {releases.length > SHOWN && <Link className={link} to={`/releases?kind=addon-release&q=${encodeURIComponent(addon.id.replace("addon:", ""))}`}>all</Link>}
        </div>
      )}
      {commits.length > 0 && (
        <div><span className="text-slate-500">Recent commits:</span>
          <ul className="mt-0.5 space-y-0.5">
            {commits.map(c => (
              <li key={c.id}><Link className={`${link} font-mono`} to={`/commit/${repo}/${c.sha}?y=${c.committer_date.slice(0, 4)}`}>{c.sha.slice(0, 7)}</Link>{" "}
                <span className="text-slate-500">{c.committer_date.slice(0, 10)}</span> {c.subject}</li>
            ))}
          </ul>
        </div>
      )}
      <div><span className="text-slate-500">Help pages ({docs.length}):</span>
        {docs.length > 0 && (
          <ul className="mt-0.5 space-y-0.5">
            {docs.slice(0, SHOWN).map(d => <li key={d.id}><Link className={link} to={`/doc/${idPath(d.id)}`}>{d.title}</Link></li>)}
            {docs.length > SHOWN && addon && <li><Link className={link} to={`/addon/${idPath(addon.id)}`}>{docs.length - SHOWN} more on the add-on page</Link></li>}
          </ul>
        )}
      </div>
    </section>
  );
}

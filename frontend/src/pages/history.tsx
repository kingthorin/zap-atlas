import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import MovedFromCore from "../components/migrations";
import OnThisDay from "../components/on-this-day";
import { AddOn, CommitAddons, Milestone, Timeline, loadAddons, loadCommitAddons, loadFileChurn, loadRenames, RenameRow, loadModuleGraph, loadModuleTimeline, loadCommits, loadContributorAliases, loadHistoryIndex, loadMilestones, loadTimeline, HistoryIndex, historyLink, shaOf } from "../lib/data";
import { isBot } from "../components/sweep";
import { EraBars, Heatmap, HeatmapLegend } from "../components/activity";
import { Loading, ErrorBox } from "../components/ui";
import { idPath, qv } from "../lib/routes";
import { useScope } from "../lib/scope";
import { TitleRow } from "../components/width";

const PAGE = 100;

export default function History() {
  const [params, setParams] = useSearchParams();
  const [index, setIndex] = useState<HistoryIndex | null>(null);
  const [commits, setCommits] = useState<any[]>([]);
  const [shown, setShown] = useState(PAGE);
  const [all, setAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [timeline, setTimeline] = useState<Timeline>({});
  const [day, setDay] = useState("");
  const [addons, setAddons] = useState<AddOn[]>([]);
  const [renames, setRenames] = useState<RenameRow[]>([]);
  const [allMoves, setAllMoves] = useState(false);
  const [churn, setChurn] = useState<Record<string, Record<string, Record<string, number>>>>({});    // year -> path -> month -> commits
  const [graphRepos, setGraphRepos] = useState<Set<string>>(new Set());
  const [touched, setTouched] = useState<CommitAddons>({});
  const [moduleMonths, setModuleMonths] = useState<Record<string, Record<string, number[]>>>({});
  const [error, setError] = useState("");

  const years = (r: string) => Object.keys(index?.[r] ?? {}).sort().reverse();
  const repo = params.get("repo") || (index ? ("zap-extensions" in index ? "zap-extensions" : Object.keys(index)[0] ?? "") : "");
  const bots = params.get("bots") !== "0";
  const addon = repo === "zap-extensions" ? params.get("addon") ?? "" : "";
  const newest = years(repo)[0] ?? "";
  const from = params.get("from") || (newest ? `${newest}-01` : "");
  const to = params.get("to") || (newest ? `${newest}-12` : "");
  const setRange = (f: string, t: string, r = repo) => {
    const next = new URLSearchParams({ repo: r, from: f, to: t });
    if (!bots) next.set("bots", "0");
    if (r === repo) { for (const a of authors) next.append("author", a); if (addon) next.set("addon", addon); }
    setParams(next);
  };
  const setAuthors = (list: string[]) => {
    const next = new URLSearchParams({ repo, from, to });
    for (const a of list) next.append("author", a);
    if (addon) next.set("addon", addon);
    if (!bots) next.set("bots", "0");
    setParams(next);
  };
  const setBots = (on: boolean) => {          // a filter, so it replaces the history entry; the default (included) stays out of the address
    const next = new URLSearchParams(params);
    if (on) next.delete("bots"); else next.set("bots", "0");
    setParams(next, { replace: true });
  };
  const setAddon = (id: string) => {          // a filter, so it replaces the history entry
    const next = new URLSearchParams(params);
    if (id) next.set("addon", id); else next.delete("addon");
    setParams(next, { replace: true });
  };
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const scope = useScope();                   // contributor mode: only their commits, and the author filter is fixed
  const authors = scope ? [scope.display] : params.getAll("author").map(a => names.get(a) ?? a);   // a git name in the URL stands for the person it belongs to
  useEffect(() => {
    loadContributorAliases().then(a => setNames(new Map(a.people.flatMap(p => p.names.map(n => [n, p.display] as [string, string]))))).catch(() => {});
  }, []);
  const who = (c: any): string => names.get(c.author_name) ?? c.author_name;
  const rangeYears = (index ? Object.keys(index[repo] ?? {}) : []).filter(y => y >= from.slice(0, 4) && y <= to.slice(0, 4)).sort();

  useEffect(() => { loadHistoryIndex().then(setIndex).catch(e => setError(e.message)); }, []);
  useEffect(() => { loadTimeline().then(setTimeline).catch(() => {}); }, []);
  useEffect(() => { loadAddons().then(setAddons).catch(() => {}); loadModuleTimeline().then(setModuleMonths).catch(() => {}); loadModuleGraph().then(g => setGraphRepos(new Set(g.nodes.map(n => n.split(":")[1])))).catch(() => {}); }, []);
  useEffect(() => { loadMilestones().then(setMilestones).catch(() => {}); }, []);

  const wanted = rangeYears.join(",");
  useEffect(() => {
    if (!repo || !wanted) return;
    setLoading(true); setShown(PAGE); setDay("");
    Promise.all(wanted.split(",").map(y => loadCommits(repo, y)))
      .then(parts => setCommits(parts.flat().filter(c => { const m = c.committer_date.slice(0, 7); return m >= from && m <= to; })
        .sort((a, b) => b.committer_date.localeCompare(a.committer_date))))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [repo, wanted, from, to]);

  const wantedKey = repo === "zap-extensions" ? wanted : "";
  useEffect(() => {
    if (!wantedKey) { setTouched({}); return; }
    Promise.all(wantedKey.split(",").map(loadCommitAddons)).then(parts => setTouched(Object.assign({}, ...parts)));
  }, [wantedKey]);

  useEffect(() => {
    if (!repo || !wanted) { setChurn({}); return; }
    let live = true;
    Promise.all(wanted.split(",").map(y => loadFileChurn(repo, y).then(c => [y, c] as const)))
      .then(parts => live && setChurn(Object.fromEntries(parts)));
    return () => { live = false; };
  }, [repo, wanted]);
  useEffect(() => {
    if (!repo || !wanted) { setRenames([]); return; }
    let live = true;
    Promise.all(wanted.split(",").map(y => loadRenames(repo, y))).then(parts => live && setRenames(parts.flat()));
    return () => { live = false; };
  }, [repo, wanted]);
  const addonPrefix = (() => { const m = addons.find(a => a.id === `addon:${addon}`)?.module; return m ? `${m.split(":").slice(2).join(":")}/` : ""; })();
  const hotFiles = useMemo(() => {
    const total = new Map<string, number>();
    for (const [y, paths] of Object.entries(churn)) for (const [path, months] of Object.entries(paths)) {
      if (addonPrefix && !path.startsWith(addonPrefix)) continue;
      for (const [m, n] of Object.entries(months)) if (`${y}-${m}` >= from && `${y}-${m}` <= to) total.set(path, (total.get(path) ?? 0) + n);
    }
    return [...total].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 15);
  }, [churn, addonPrefix, from, to]);

  const moves = useMemo(() => {
    const dir = (p: string) => p.split("/").slice(0, -1).join("/");
    const groups = new Map<string, RenameRow[]>();
    for (const r of renames) {
      if (r[0].slice(0, 7) < from || r[0].slice(0, 7) > to) continue;
      if (addonPrefix && !r[1].startsWith(addonPrefix) && !r[2].startsWith(addonPrefix)) continue;
      const k = `${r[0]}\n${dir(r[1])}\n${dir(r[2])}\n${r[3]}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    return [...groups.values()].sort((a, b) => b[0][0].localeCompare(a[0][0]) || a[0][1].localeCompare(b[0][1]));
  }, [renames, addonPrefix, from, to]);

  if (error) return <ErrorBox message={error} />;
  if (!index) return <Loading />;

  const inRange = milestones.filter(m => m.repository === repo && m.date.slice(0, 7) >= from && m.date.slice(0, 7) <= to);
  const markers = inRange.filter(m => m.kind !== "addon-release").sort((a, b) => a.date.localeCompare(b.date));
  const addonReleases = inRange.length - markers.length;
  const graphModule = addons.find(a => a.id === `addon:${addon}`)?.module;
  const graphQuery = new URLSearchParams({ from, to });
  if (graphModule) graphQuery.set("sel", graphModule);
  if (bots) graphQuery.set("bots", "1");
  if (authors.length) { graphQuery.set("who", authors.join(",")); graphQuery.set("whomode", "only"); }
  const label = from === to ? from : `${from} to ${to}`;
  const releaseAt = new Map<string, Milestone[]>();
  for (const m of markers) releaseAt.set(m.commits[0], [...(releaseAt.get(m.commits[0]) ?? []), m]);
  const dayOf = (c: any) => c.committer_date.slice(0, 10);
  const perDay = new Map<string, number>();
  const people = bots ? commits : commits.filter(c => !isBot(c.author_name) && !isBot(who(c)));   // bots are included unless switched off
  const addonCounts = new Map<string, number>();
  for (const c of people) for (const a of touched[c.sha.slice(0, 10)] ?? []) addonCounts.set(a, (addonCounts.get(a) ?? 0) + 1);
  const addonChoices = addons.filter(a => addonCounts.has(a.id.replace("addon:", "")) || a.id === `addon:${addon}`)
    .sort((a, b) => a.name.localeCompare(b.name));
  const inAddon = addon ? people.filter(c => (touched[c.sha.slice(0, 10)] ?? []).includes(addon)) : people;
  const byAuthor = authors.length ? inAddon.filter(c => authors.includes(who(c))) : inAddon;
  const addonModule = addons.find(a => a.id === `addon:${addon}`)?.module;
  const barMonths = addon && addonModule && timeline[repo]
    ? Object.fromEntries(Object.keys(timeline[repo]).map(m => [m, moduleMonths[addonModule]?.[m] ?? [0, 0, 0, 0]])) : timeline[repo];
  for (const c of byAuthor) perDay.set(dayOf(c), (perDay.get(dayOf(c)) ?? 0) + 1);
  const rows = day ? byAuthor.filter(c => dayOf(c) === day) : byAuthor;
  const authorCounts = new Map<string, number>();
  for (const c of inAddon) authorCounts.set(who(c), (authorCounts.get(who(c)) ?? 0) + 1);
  const authorChoices = [...authorCounts].sort((a, b) => b[1] - a[1]).slice(0, 300);
  const limit = all ? rows.length : shown;
  const coreReleases = milestones.filter(m => m.repository === repo && m.kind !== "addon-release").map(m => ({ date: m.date, version: m.version }));
  const addonDates = milestones.filter(m => m.repository === repo && m.kind === "addon-release").map(m => m.date);
  const lastDay = (ym: string) => `${ym}-${String(new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).getUTCDate()).padStart(2, "0")}`;

  return (
    <div className="space-y-6">
      <TitleRow><h1 className="text-2xl font-bold">Git history explorer</h1></TitleRow>
      <p className="text-sm text-slate-600">
        Full commit DAG preserved: merge parents, branches, tags, changed files,
        and renames. The DAG is not flattened into a date list.
      </p>
      <OnThisDay />
      <div className="flex flex-wrap gap-4 items-center text-sm">
        <label>Repository{" "}
          <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={repo}
            onChange={e => { const y = years(e.target.value)[0] ?? ""; setRange(`${y}-01`, `${y}-12`, e.target.value); }}>
            {Object.keys(index).map(r => <option key={r}>{r}</option>)}
          </select>
        </label>
        <label>Year{" "}
          <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={from.slice(0, 4) === to.slice(0, 4) && from.endsWith("-01") && to.endsWith("-12") ? from.slice(0, 4) : ""}
            onChange={e => e.target.value && setRange(`${e.target.value}-01`, `${e.target.value}-12`)}>
            <option value="">Custom range</option>
            {years(repo).map(y => <option key={y} value={y}>{y} ({index[repo][y].commits ?? 0})</option>)}
          </select>
        </label>
        {repo === "zap-extensions" && (
          <label>Add-on filter{" "}
            <select className="border border-slate-300 rounded px-2 py-1 bg-white max-w-[16rem]" value={addon} onChange={e => setAddon(e.target.value)}>
              <option value="">Full repo content</option>
              {addonChoices.map(a => { const id = a.id.replace("addon:", ""); return <option key={a.id} value={id}>{a.name} ({addonCounts.get(id) ?? 0})</option>; })}
            </select>
          </label>
        )}
        {graphRepos.has(repo) && (
          <Link className="text-indigo-600 hover:underline" to={`/graph?${graphQuery.toString().replace(/%3A/gi, ":").replace(/%2F/gi, "/").replace(/%2C/gi, ",")}`}>Show what changed in the graph</Link>)}
        <span className="text-slate-600">Showing {label}{addon && addons.length ? `, ${addons.find(a => a.id === `addon:${addon}`)?.name ?? addon}` : ""}</span>
      </div>
      {barMonths && <EraBars repo={repo} months={barMonths} releases={coreReleases} addonReleases={addonDates} from={from} to={to} onRange={(f, t) => setRange(f, t)} />}
      {!scope && <AuthorFilter choices={authorChoices} aliases={names} chosen={authors} onChange={setAuthors} bots={bots} onBots={setBots} />}
      {!loading && commits.length > 0 && (
        <div className="space-y-2">
          <Heatmap counts={perDay} day={day} onPick={setDay} from={`${from}-01`} to={lastDay(to)} />
          <HeatmapLegend />
        </div>
      )}
      {hotFiles.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-slate-700">Most changed files in {label}{addon ? `, ${addons.find(a => a.id === `addon:${addon}`)?.name ?? addon}` : ""}</summary>
          <ol className="mt-2 max-w-4xl text-sm divide-y divide-slate-100" aria-label="Most changed files">
            {hotFiles.map(([path, n]) => (
              <li key={path} className="py-0.5 flex gap-3 items-baseline">
                <span className="flex-1 min-w-0 font-mono break-all" title={path}>{path.split("/").pop()} <span className="text-slate-500">{path.split("/").slice(0, -1).join("/")}</span></span>
                <span className="tabular-nums">{n.toLocaleString()} commits</span>
                <Link className="text-indigo-600 hover:underline" aria-label={`Lineage of ${path}`} to={`/lineage?repo=${repo}&path=${qv(path)}`}>Lineage</Link>
              </li>
            ))}
          </ol>
          <p className="mt-1 text-xs text-slate-600">Counts every commit in the range, translations and binaries left out. The author and bots filters do not apply, and a file that was renamed counts under its current name.</p>
        </details>
      )}
      {repo === "zaproxy" && <MovedFromCore from={from} to={to} />}
      {moves.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-slate-700">Moves and renames in {label}{addon ? `, ${addons.find(a => a.id === `addon:${addon}`)?.name ?? addon}` : ""} ({moves.length.toLocaleString()})</summary>
          <ol className="mt-2 max-w-4xl text-sm divide-y divide-slate-100" aria-label="Moves and renames">
            {(allMoves ? moves : moves.slice(0, 25)).map(g => {
              const [day, old, now, sha] = g[0];
              const dir = (p: string) => p.split("/").slice(0, -1).join("/") || "the top level";
              const base = (p: string) => p.split("/").pop();
              return (
                <li key={`${day}${old}${sha}`} className="py-0.5 flex gap-3 items-baseline">
                  <span className="tabular-nums text-slate-500">{day}</span>
                  <span className="flex-1 min-w-0 font-mono break-all">
                    {g.length > 1
                      ? <>{g.length} files moved from <span title={dir(old)}>{dir(old)}</span> to <span title={dir(now)}>{dir(now)}</span></>
                      : <>{base(old)} {base(old) === base(now) ? "moved" : "renamed"} from <span title={old}>{base(old) === base(now) ? dir(old) : old}</span> to <span title={now}>{base(old) === base(now) ? dir(now) : now}</span></>}
                  </span>
                  <Link className="text-indigo-600 hover:underline" aria-label={`Lineage of ${now}`} to={`/lineage?repo=${repo}&path=${qv(now)}`}>Lineage</Link>
                  <Link className="text-indigo-600 hover:underline" aria-label={`Commit ${sha}`} to={`/commit/${repo}/${sha}?y=${day.slice(0, 4)}`}>{sha.slice(0, 7)}</Link>
                </li>
              );
            })}
          </ol>
          {moves.length > 25 && <button className="mt-1 text-xs text-indigo-600 hover:underline" onClick={() => setAllMoves(!allMoves)}>{allMoves ? "Show only the newest 25" : `Show all ${moves.length.toLocaleString()}`}</button>}
          <p className="mt-1 text-xs text-slate-600">Files moved together in one commit between the same two folders are grouped. Translations and binaries are left out. The author and bots filters do not apply.</p>
        </details>
      )}
      {day && <p className="text-sm text-slate-600">Showing {rows.length} commits on {day}. <button className="text-indigo-600 hover:underline" onClick={() => setDay("")}>Show the whole range</button></p>}
      {(markers.length > 0 || addonReleases > 0) && (
        <div className="text-sm flex flex-wrap items-center gap-x-3 gap-y-1" aria-label="Releases this year">
          <span className="text-slate-500">Releases in {label}:</span>
          {markers.map(m => (
            <Link key={m.id} className="px-2 rounded bg-indigo-100 text-indigo-700 hover:underline" to={`/release/${idPath(m.id)}`}>{m.version} · {m.date.slice(5, 10)}</Link>
          ))}
          {addonReleases > 0 && <Link className="text-indigo-600 hover:underline" to="/releases?kind=addon-release">{addonReleases} add-on {addonReleases === 1 ? "release" : "releases"}</Link>}
        </div>
      )}
      {!loading && rows.length > PAGE && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button className="px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:border-indigo-400" aria-pressed={all} onClick={() => setAll(!all)}>
            {all ? `Show only the newest ${PAGE}` : `Show all ${rows.length.toLocaleString()} commits`}
          </button>
          {all && rows.length > 2000 && <span className="text-slate-500">That is a long page; use Bottom to jump to the end.</span>}
        </div>
      )}
      {loading ? <Loading /> : (
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-200">
              <th className="pb-2 pr-4">SHA</th><th className="pb-2">Parents</th>
              <th className="pb-2">Author</th><th className="pb-2">Date</th>
              <th className="pb-2">Subject</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.slice(0, limit).map(c => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="pb-2 pr-4 text-[11px] font-mono text-slate-600 truncate max-w-[20%]">
                  <Link className="text-indigo-600 hover:underline" to={`/commit/${repo}/${c.sha}?y=${c.committer_date.slice(0, 4)}`}>{c.sha.slice(0,10)}</Link>
                  {(releaseAt.get(c.id) ?? []).map(m => (
                    <Link key={m.id} className="ml-2 px-1 rounded bg-indigo-100 text-indigo-700 text-xs" to={`/release/${idPath(m.id)}`}>{m.tag}</Link>
                  ))}
                </td>
                <td className="pb-2 text-[11px] font-mono text-slate-500">
                  {c.parents.length ? c.parents.map((p: string) => (
                    <Link key={p} className="mr-2 text-indigo-600 hover:underline" to={`/commit/${repo}/${shaOf(p)}?y=${c.committer_date.slice(0, 4)}`}>{shaOf(p).slice(0, 7)}</Link>
                  )) : "root"}
                  {c.parents.length > 1 && <span className="ml-2 px-1.5 rounded bg-indigo-100 text-indigo-700">merge</span>}
                </td>
                <td className="pb-2 text-slate-600" title={who(c) !== c.author_name ? `Git name: ${c.author_name}` : undefined}>
                  <Link className="text-indigo-600 hover:underline" to={historyLink(repo, from, to, c.author_name)}>{who(c)}</Link></td>
                <td className="pb-2 text-slate-500">{new Date(c.author_date).toLocaleString()}</td>
                <td className="pb-2 text-slate-700">{c.subject}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
      {!all && rows.length > shown && (
        <button className="px-3 py-1 rounded text-sm border border-slate-300 bg-white text-slate-700"
          onClick={() => setShown(shown + PAGE)}>Show more ({rows.length - shown} remaining)</button>
      )}
      <p className="text-xs text-slate-400">
        Showing {Math.min(limit, rows.length)} of {rows.length} commits, newest first. Raw author emails are never published — only
        normalized contributor identifiers.
      </p>
      <div className="fixed bottom-4 right-4 z-20 flex flex-col gap-1 print:hidden">
        <button aria-label="Jump to top" title="Top" onClick={() => window.scrollTo({ top: 0 })} className="w-9 h-9 rounded-full border border-slate-300 bg-white text-slate-700 shadow hover:border-indigo-400">↑</button>
        <button aria-label="Jump to bottom" title="Bottom" onClick={() => window.scrollTo({ top: document.documentElement.scrollHeight })} className="w-9 h-9 rounded-full border border-slate-300 bg-white text-slate-700 shadow hover:border-indigo-400">↓</button>
      </div>
    </div>
  );
}

/** Pick authors (by display name, merged through the alias list); the commit list and the calendar show only their commits. */
function AuthorFilter({ choices, chosen, aliases, onChange, bots, onBots }: { choices: [string, number][]; chosen: string[]; aliases: Map<string, string>; onChange: (list: string[]) => void; bots: boolean; onBots: (on: boolean) => void }) {
  const [text, setText] = useState("");
  // Every name a person goes by (their display name and git names), so "kingthorin" finds "kingthorin (Rick M)".
  const known = (display: string) => [display, ...[...aliases].filter(([, d]) => d === display).map(([n]) => n)].map(x => x.toLowerCase());
  const t = text.trim().toLowerCase();
  const open = choices.filter(([n]) => !chosen.includes(n));
  const tier = (n: string) => { const k = known(n); return k.includes(t) ? 0 : k.some(x => x.startsWith(t)) ? 1 : k.some(x => x.includes(t)) ? 2 : 3; };
  const matches = t ? open.filter(([n]) => tier(n) < 3).sort((a, b) => tier(a[0]) - tier(b[0]) || b[1] - a[1]) : [];
  const add = (list: string[]) => { onChange([...chosen, ...list.filter(v => !chosen.includes(v))]); setText(""); };
  const shownMatches = matches.slice(0, 8);
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label>Author{" "}
          <input value={text} placeholder="Type a name" className="border border-slate-300 rounded px-2 py-1 bg-white"
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (matches.length === 1 || (matches[0] && tier(matches[0][0]) === 0)) add([matches[0][0]]); } else if (e.key === "Escape") setText(""); }} />
        </label>
        {chosen.map(a => (
          <button key={a} type="button" aria-label={`Remove author ${a}`} onClick={() => onChange(chosen.filter(x => x !== a))}
            className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-700 hover:line-through">{a} ×</button>
        ))}
        {chosen.length > 1 && <button type="button" className="text-indigo-600 hover:underline" onClick={() => onChange([])}>Clear authors</button>}
        <label className="flex items-center gap-1"><input type="checkbox" checked={bots} onChange={e => onBots(e.target.checked)} />Include bots</label>
      </div>
      {t && (
        <div role="status" className="text-slate-600">
          {matches.length === 0 ? <span>No author in this range matches "{text}".</span> : (
            <div className="flex flex-wrap items-center gap-2">
              <span>{matches.length === 1 ? "1 match:" : `${matches.length} matches, commits in this range:`}</span>
              {shownMatches.map(([n, c]) => (
                <button key={n} type="button" onClick={() => add([n])} className="px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-700 hover:border-indigo-400">
                  {n} <span className="text-slate-500">({c.toLocaleString()})</span>
                </button>
              ))}
              {matches.length > shownMatches.length && <span className="text-slate-500">and {matches.length - shownMatches.length} more, keep typing</span>}
              {matches.length > 1 && matches.length <= 8 && <button type="button" onClick={() => add(matches.map(m => m[0]))} className="text-indigo-600 hover:underline">Add all {matches.length}</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

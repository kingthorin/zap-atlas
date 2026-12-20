import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { NAV } from "../components/layout";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui";
import { AuthorMonths, Commit, CoreWindows, Milestone, Story, loadAuthorModules, loadCommits, loadCoreWindows, loadHistoryIndex, loadMilestones, loadStories, storyShare } from "../lib/data";
import { useScope } from "../lib/scope";
import { qv, routeForEntity } from "../lib/routes";

const Runner = () => (
  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="15" cy="4.5" r="1.7" /><path d="M13.5 8.5l-3 2.2-2.5-.7M13.5 8.5l1.8 3.2 3 .8M12.2 12l-2.2 3.3-3.5 1.7M12.2 12l3 3.5.7 4" />
  </svg>
);
/** A card title with an icon: the header's icon for the page it relates to, in the orange the Overview tiles use. */
function Title({ to, children }: { to?: string; children: React.ReactNode }) {
  const Icon: any = to ? NAV.find(n => n.to === to)?.icon : null;
  return <CardTitle><span className="flex items-center gap-2"><span className="text-zap-orange-dark">{Icon ? <Icon /> : <Runner />}</span>{children}</span></CardTitle>;
}
const nf = (n: number) => n.toLocaleString();
const lastPart = (id: string) => id.split(":").slice(2).join(":") || id;

/** Scale labels beside a chart: 0, half and the peak at the heights the line uses (the chart's own units). */
function Ticks({ max, y, H, className, label }: { max: number; y: (v: number) => number; H: number; className: string; label: string }) {
  return (
    <div className={`relative w-9 text-xs tabular-nums ${className}`} title={label} aria-hidden="true">
      {[max, Math.round(max / 2), 0].map((v, i) => <span key={i} className="absolute right-0 left-0 -translate-y-1/2" style={{ top: `${(y(v) / H) * 100}%` }}>{nf(v)}</span>)}
    </div>
  );
}

/** A contributor's overview: what they changed and when, from the author-by-module-by-month data and the commit shards. */
export default function Profile() {
  const scope = useScope()!;
  const [years, setYears] = useState<Record<string, AuthorMonths> | null>(null);
  const [recent, setRecent] = useState<Commit[]>([]);
  const [tales, setTales] = useState<{ s: Story; n: number }[]>([]);
  const [releases, setReleases] = useState<{ m: Milestone; n: number }[]>([]);
  const navigate = useNavigate();
  const [hover, setHover] = useState<{ i: number; px: number } | null>(null);          // the month under the pointer and where to put the tip
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);               // a Shift+drag selection, as month positions
  const drag = useRef<{ a: number } | null>(null), dragged = useRef(false);        // dragged: the click that ends a drag is not a click
  const mine = useMemo(() => new Set(scope.names.map(n => n.toLowerCase())), [scope]);

  useEffect(() => {
    let live = true;
    loadHistoryIndex().then(async ix => {
      const ys = [...new Set(Object.values(ix).flatMap(y => Object.keys(y)))].sort();
      const parts = await Promise.all(ys.map(async y => [y, await loadAuthorModules(+y)] as const));
      if (live) setYears(Object.fromEntries(parts));
      const newest = ys.slice(-3);                                             // the latest commits come from the newest year shards
      const all = await Promise.all(Object.entries(ix).flatMap(([repo, y]) => newest.filter(n => y[n]).map(n => loadCommits(repo, n))));
      if (live) setRecent(all.flat().filter(c => mine.has(c.author_name.toLowerCase()) && c.parents.length < 2).sort((a, b) => b.committer_date.localeCompare(a.committer_date)).slice(0, 10));
    }).catch(() => {});
    loadStories().then(all => live && setTales(all.map(s => ({ s, n: storyShare(s, scope.names) })).filter(t => t.n).sort((a, b) => b.n - a.n))).catch(() => {});
    Promise.all([loadMilestones(), loadCoreWindows()]).then(([ms, w]: [Milestone[], CoreWindows]) => {
      if (!live) return;
      const found = ms.flatMap(m => { const by = w[m.id]?.by ?? {}; const n = Object.entries(by).filter(([who]) => mine.has(who.toLowerCase())).reduce((a, [, c]) => a + c, 0); return n ? [{ m, n }] : []; });
      setReleases(found.sort((a, b) => b.m.date.localeCompare(a.m.date)).slice(0, 8));
    }).catch(() => {});
    return () => { live = false; };
  }, [scope, mine]);

  const stats = useMemo(() => {
    if (!years) return null;
    const everyone = new Map<string, number>(), month = new Map<string, number>(), repo = new Map<string, number>(), mod = new Map<string, number>();
    for (const data of Object.values(years)) for (const [m, rows] of Object.entries(data)) for (const [who, id, n] of rows) {
      everyone.set(m, (everyone.get(m) ?? 0) + n);
      if (!mine.has(who.toLowerCase())) continue;
      month.set(m, (month.get(m) ?? 0) + n);
      repo.set(id.split(":")[1], (repo.get(id.split(":")[1]) ?? 0) + n);
      mod.set(id, (mod.get(id) ?? 0) + n);
    }
    const months = [...month.keys()].sort();
    return { everyone, month, months, repo: [...repo].sort((a, b) => b[1] - a[1]), mods: [...mod].sort((a, b) => b[1] - a[1]), total: [...month.values()].reduce((a, b) => a + b, 0) };
  }, [years, mine]);

  if (!stats) return <div className="p-4">Loading {scope.display}'s contributions…</div>;
  if (!stats.months.length) return <div className="p-4">No contributions found for {scope.display}.</div>;
  const first = stats.months[0], last = stats.months[stats.months.length - 1];
  const all: string[] = [];                                                     // every month from first to last, so quiet months show as gaps
  for (let y = +first.slice(0, 4), m = +first.slice(5); `${y}-${String(m).padStart(2, "0")}` <= last; m === 12 ? (y++, m = 1) : m++) all.push(`${y}-${String(m).padStart(2, "0")}`);
  const max = Math.max(...all.map(m => stats.month.get(m) ?? 0), 1);
  const to = last;
  const W = 600, H = 120, P = 4, span = all.length - 1 || 1;
  const x = (i: number) => P + (i / span) * (W - 2 * P), y = (v: number) => H - 16 - (v / max) * (H - 24);
  const maxAll = Math.max(...all.map(m => stats.everyone.get(m) ?? 0), 1);
  const yAll = (v: number) => H - 16 - (v / maxAll) * (H - 24);
  const lineAll = all.map((m, i) => `${x(i).toFixed(1)},${yAll(stats.everyone.get(m) ?? 0).toFixed(1)}`).join(" ");
  const marks = all.flatMap((m, i) => (m.endsWith("-01") ? [[m.slice(0, 4), i] as [string, number]] : []));       // each January: a year marker
  const toTimeline = (from: string, to: string) => navigate(`/timeline?from=${from}&to=${to}`);
  const at = (e: React.PointerEvent | React.MouseEvent): number => {                  // the month position under the pointer
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(all.length - 1, Math.round(((vx - P) / (W - 2 * P)) * span)));
  };
  const line = all.map((m, i) => `${x(i).toFixed(1)},${y(stats.month.get(m) ?? 0).toFixed(1)}`).join(" ");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{scope.display}</h1>
        <p className="mt-2 text-slate-600">
          Active from {first} to {last}. Every page here shows only their work: the Graph fades modules they never touched, and History lists their commits.
          {scope.names.length > 1 && <> Also known as {scope.names.join(", ")}.</>}
        </p>
        <p className="mt-2 flex flex-wrap gap-3 text-sm">
          <Link className="text-indigo-600 hover:underline" to={`/graph?from=${first}&to=${to}`}>Graph</Link>
          <Link className="text-indigo-600 hover:underline" to={`/timeline?from=${first}&to=${to}`}>Timeline</Link>
          <Link className="text-indigo-600 hover:underline" to={`/history?repo=${stats.repo[0]?.[0] ?? "zap-extensions"}&from=${first}&to=${to}&author=${qv(scope.names[0])}`}>History</Link>
          <Link className="text-indigo-600 hover:underline" to={`/releases?from=${first}-01&to=${+to.slice(5) === 12 ? +to.slice(0, 4) + 1 : to.slice(0, 4)}-${String(+to.slice(5) === 12 ? 1 : +to.slice(5) + 1).padStart(2, "0")}-01`}>Releases</Link>
        </p>
      </div>

      <Card>
        <CardHeader><Title>Activity</Title></CardHeader>
        <CardContent>
          <div className="grid grid-cols-[auto_1fr_auto] gap-x-2">
            <Ticks max={max} y={y} H={H} className="text-zap-orange-dark text-right" label={`${scope.display}: module changes per month`} />
<div className="relative text-zap-orange-dark select-none touch-pan-y cursor-crosshair" role="img"
              aria-label={`Module changes per month, ${first} to ${last}, ${nf(stats.total)} in all, peak ${nf(max)} in a month. Click a month for a six-month Timeline view, or Shift and drag to pick a range.`}
              onPointerDown={e => { dragged.current = false; if (!e.shiftKey || e.button) return; const i = at(e); drag.current = { a: i }; setSel({ a: i, b: i });
                window.addEventListener("pointerup", () => { const d = drag.current; drag.current = null; dragged.current = true;
                  setSel(c => (c && d && c.a === c.b ? null : c)); }, { once: true }); }}
              onPointerMove={e => { const i = at(e); setHover({ i, px: e.clientX - e.currentTarget.getBoundingClientRect().left }); if (drag.current) setSel({ a: drag.current.a, b: i }); }}
              onPointerLeave={() => setHover(null)}
              onClick={e => {
                if (e.shiftKey || dragged.current) return;
                const i = at(e);
                if (sel && Math.abs(sel.a - sel.b) >= 1) {                       // inside the selection opens it; outside clears it
                  const lo = Math.min(sel.a, sel.b), hi = Math.max(sel.a, sel.b);
                  if (i >= lo && i <= hi) return toTimeline(all[lo], all[hi]);
                  return setSel(null);
                }
                toTimeline(all[Math.max(0, i - 3)], all[Math.min(all.length - 1, i + 2)]);          // six months around the click
              }}>
              <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-hidden="true">
                {marks.map(([yr, i]) => <line key={yr} x1={x(i)} x2={x(i)} y1={H - 16} y2={H - 11} className="stroke-slate-400" strokeWidth={1} />)}
              <polygon points={`${x(0)},${H - 16} ${lineAll} ${x(all.length - 1)},${H - 16}`} className="fill-blue-500 dark:fill-blue-400 [fill-opacity:0.3] dark:[fill-opacity:0.4]" />
                <polyline points={lineAll} fill="none" className="stroke-blue-500 dark:stroke-blue-400" strokeWidth={1.5} />
                <polygon points={`${x(0)},${H - 16} ${line} ${x(all.length - 1)},${H - 16}`} fill="currentColor" className="[fill-opacity:0.4] dark:[fill-opacity:0.2]" />
                <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.5} />
                <line x1={P} x2={W - P} y1={H - 16} y2={H - 16} className="stroke-slate-400" strokeWidth={1} />
              {sel && <rect x={x(Math.min(sel.a, sel.b))} y={0} width={Math.max(1, x(Math.max(sel.a, sel.b)) - x(Math.min(sel.a, sel.b)))} height={H - 16} className="fill-indigo-500" fillOpacity={0.18} stroke="currentColor" strokeOpacity={0.5} />}
                {hover && !drag.current && <line x1={x(hover.i)} x2={x(hover.i)} y1={0} y2={H - 16} className="stroke-slate-500" strokeWidth={1} strokeDasharray="2 2" />}
              </svg>
              {hover && (
                <div className="absolute z-10 pointer-events-none -top-1 whitespace-nowrap rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 shadow dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600"
                  style={{ left: hover.px, transform: hover.px > 280 ? "translateX(-105%)" : "translateX(8px)" }}>
                  <b>{all[hover.i]}</b>: <span className="text-zap-orange-dark">{nf(stats.month.get(all[hover.i]) ?? 0)}</span> by {scope.display}, <span className="text-blue-600 dark:text-blue-400">{nf(stats.everyone.get(all[hover.i]) ?? 0)}</span> by everyone
                </div>
              )}
            </div>
            <Ticks max={maxAll} y={yAll} H={H} className="text-blue-600 dark:text-blue-400" label="Everyone: module changes per month" />
          </div>
          <div className="grid grid-cols-[auto_1fr_auto] gap-x-2 text-xs text-slate-500" aria-hidden="true">
            <span className="w-9" />
            <div className="relative h-4">
              {marks.map(([yr, i]) => <span key={yr} className={`absolute -translate-x-1/2 ${(+yr % 2) && marks.length > 14 ? "hidden" : (+yr % 2) ? "hidden sm:inline" : ""}`} style={{ left: `${(x(i) / W) * 100}%` }}>{yr}</span>)}
            </div>
            <span className="w-9" />
          </div>
          <div className="mt-1 text-sm text-slate-600 space-y-1">
            <p><span className="text-zap-orange-dark font-semibold">Orange</span> is {scope.display}, scaled on the left. <span className="text-blue-600 dark:text-blue-400 font-semibold">Blue</span> is everyone over the same months, scaled on the right.</p>
            <p>Hover for a month, or click one for a six-month Timeline view. Shift and drag to select a range: click inside it to open it in the Timeline, or outside it to clear it.</p>
            <p>Module changes per month: {nf(stats.total)} in all, peaking at {nf(max)} in a month. A commit touching several modules counts in each. <Link to="/timeline" className="text-indigo-600 hover:underline">Open the Timeline</Link></p>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><Title to="/repositories">By repository</Title></CardHeader>
          <CardContent><ul className="text-sm space-y-1">
            {stats.repo.map(([r, n]) => <li key={r} className="flex justify-between"><Link className="text-indigo-600 hover:underline" to={`/history?repo=${r}&from=${first}&to=${to}&author=${qv(scope.names[0])}`}>{r}</Link><span className="tabular-nums">{nf(n)}</span></li>)}
          </ul></CardContent>
        </Card>
        <Card>
          <CardHeader><Title to="/graph">Most changed modules</Title></CardHeader>
          <CardContent><ul className="text-sm space-y-1">
            {stats.mods.slice(0, 12).map(([id, n]) => <li key={id} className="flex justify-between gap-2"><Link className="text-indigo-600 hover:underline truncate" to={routeForEntity(id) ?? "/graph"}>{lastPart(id)}</Link><span className="tabular-nums">{nf(n)}</span></li>)}
          </ul></CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><Title to="/history">Latest commits by {scope.display}</Title><p className="text-sm text-slate-600">Merge commits are left out.</p></CardHeader>
          <CardContent>{recent.length ? <ul className="text-sm space-y-1">
            {recent.map(c => <li key={c.id}><Link className="text-indigo-600 hover:underline" to={`/commit/${c.repository}/${c.sha}?y=${c.committer_date.slice(0, 4)}`}>{c.subject}</Link> <span className="text-slate-500">{c.repository}, {c.committer_date.slice(0, 10)}</span></li>)}
          </ul> : <p className="text-sm text-slate-600">Loading…</p>}</CardContent>
        </Card>
        <Card>
          <CardHeader><Title to="/releases">Releases they wrote commits for</Title></CardHeader>
          <CardContent>{releases.length ? <ul className="text-sm space-y-1">
            {releases.map(({ m, n }) => <li key={m.id}><Link className="text-indigo-600 hover:underline" to={routeForEntity(m.id) ?? "/releases"}>{m.title}</Link> <span className="text-slate-500">{m.date.slice(0, 10)}, {n} commits written</span></li>)}
          </ul> : <p className="text-sm text-slate-600">No release window lists commits they wrote.</p>}</CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader><Title to="/stories">Stories citing their commits</Title></CardHeader>
        <CardContent>{tales.length ? <ul className="text-sm space-y-1">
          {tales.map(({ s, n }) => <li key={s.id}><Link className="text-indigo-600 hover:underline" to={routeForEntity(s.id) ?? "/stories"}>{s.title}</Link> <span className="text-slate-500">{n} {n === 1 ? "commit" : "commits"}</span></li>)}
        </ul> : <p className="text-sm text-slate-600">No story cites their commits.</p>}</CardContent>
      </Card>
    </div>
  );
}

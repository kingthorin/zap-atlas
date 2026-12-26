import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { NAV } from "../components/layout";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui";
import { Commit, Milestone, Story, Timeline, loadAddons, loadCommits, loadDocs, loadHistoryIndex, loadManifest, loadMilestones, loadModules, loadRepos, loadStories, loadTimeline, loadCoreWindows, CoreWindows } from "../lib/data";
import OnThisDay from "../components/on-this-day";
import { idPath } from "../lib/routes";
import { resolveScope } from "../lib/scope";

const day = (iso: string) => iso.slice(0, 10);
const nf = (n: number) => n.toLocaleString();
type Extra = { ms: Milestone[]; stories: Story[]; tl: Timeline; modules: number; windows: CoreWindows };

export default function Home() {
  const [repos, setRepos] = useState<any[]>([]);
  const [addons, setAddons] = useState<any[]>([]);
  const [docs, setDocs] = useState<any[]>([]);
  const [manifest, setManifest] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [extra, setExtra] = useState<Extra | null>(null);
  const [newest, setNewest] = useState<Commit | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [r, a, d, m] = await Promise.all([
          loadRepos(), loadAddons(), loadDocs(), loadManifest(),
        ]);
        setRepos(r); setAddons(a); setDocs(d); setManifest(m);
      } finally { setLoading(false); }
    })();
  }, []);

  useEffect(() => {                                              // the extra panels load after the page shows
    Promise.all([loadMilestones(), loadStories(), loadTimeline(), loadModules(), loadCoreWindows()])
      .then(([ms, stories, tl, mods, windows]) => setExtra({ ms, stories, tl, modules: mods.length, windows })).catch(() => {});
    (async () => {                                               // the newest commit: the latest year's shard of each repository
      const ix = await loadHistoryIndex();
      const all = await Promise.all(Object.entries(ix).map(async ([repo, years]) => {
        const y = Object.keys(years).sort().pop();
        return y ? (await loadCommits(repo, y)).reduce<Commit | null>((a, c) => (!a || c.committer_date > a.committer_date ? c : a), null) : null;
      }));
      setNewest(all.reduce<Commit | null>((a, c) => (c && (!a || c.committer_date > a.committer_date) ? c : a), null));
    })().catch(() => {});
  }, []);

  if (loading) return <div className="p-4">Loading ecosystem…</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">ZAP Atlas</h1>
        <p className="mt-2 text-slate-600">
          Interactive exploration of the ZAP ecosystem: core, add-ons, and
          documentation. All data is derived from pinned Git revisions — nothing
          is executed, no backend required.
        </p>
      </div>

      <OnThisDay home />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatCard label="Repositories" value={repos.length} />
        <StatCard label="Add-ons" value={addons.length} />
        <StatCard label="Help topics" value={docs.length} />
      </div>

      <Card>
        <CardContent className="!p-3 text-sm text-center">
          <span className="font-bold">Generated at</span>{" "}
          {manifest?.generated_at ? <span className="text-slate-600">{new Date(manifest.generated_at).toUTCString()}</span> : <span className="text-slate-400 italic">n/a</span>}
        </CardContent>
      </Card>

      {extra && <Explore repos={repos.length} addons={addons.length} extra={extra} />}
      {extra && <div className="grid grid-cols-1 lg:grid-cols-2 gap-6"><Activity tl={extra.tl} /><Latest extra={extra} newest={newest} /></div>}
      {extra && <Featured stories={extra.stories} />}

      <ContributorEntry />
      <div className="flex justify-end"><HatTip /></div>
    </div>
  );
}

/** Opens the site scoped to one person (/name); the name may be any of their known names. */
function ContributorEntry() {
  const [name, setName] = useState(""), [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = name.trim();
    if (!v) return;
    setBusy(true); setMsg("");
    const found = await resolveScope(v).catch(() => null);
    setBusy(false);
    if (!found) return setMsg(`No contributor found for "${v}". Try a GitHub username or a git author name.`);
    window.location.assign(`${import.meta.env.BASE_URL}${encodeURIComponent(found.slug)}`);   // a full load: the scope sets the router's base path
  };
  return (
    <Card>
      <CardContent className="!p-3">
        <form onSubmit={go} className="flex flex-wrap items-center justify-center gap-2 text-sm">
          <img src={`${import.meta.env.BASE_URL}zap-icon.png`} alt="" width={24} height={24} />
          <label htmlFor="contributor-name" className="font-semibold">Contributor mode</label>
          <input id="contributor-name" value={name} onChange={e => setName(e.target.value)} placeholder="ex: psiinon"
            className="border border-slate-300 rounded px-2.5 py-1 text-sm bg-white w-56" />
          <button type="submit" disabled={busy || !name.trim()} className="px-3 py-1 rounded-md bg-indigo-600 text-white text-sm font-semibold border border-indigo-700 hover:bg-indigo-700 disabled:opacity-50">View their work</button>
          <span className="text-slate-600">Show the whole site focused on one person's involvement.</span>
        </form>
        {msg && <p role="alert" className="mt-2 text-sm text-red-700 text-center">{msg}</p>}
      </CardContent>
    </Card>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <Card>
      <CardContent className="p-6 text-center">
        <div className="text-3xl font-bold text-indigo-600">{value}</div>
        <div className="text-sm text-slate-500 mt-2">{label}</div>
      </CardContent>
    </Card>
  );
}

/** One tile per page, each with a live number. */
function Explore({ extra, addons }: { repos: number; addons: number; extra: Extra }) {
  const core = extra.ms.filter(m => m.kind === "core-release").length;
  const commits = Object.values(extra.tl).reduce((a, months) => a + Object.values(months).reduce((b, r) => b + r[0], 0), 0);
  const reviewed = extra.stories.filter(s => s.status === "reviewed").length;
  const tiles: [string, string, string][] = [
    ["/timeline", "Timeline", `${nf(commits)} commits over time, with releases, stories, and the core team.`],
    ["/graph", "Graph", `${nf(extra.modules)} modules and how they call each other; sweep through time.`],
    ["/releases", "Releases", `${core} ZAP releases and ${nf(extra.ms.length - core)} others, with commits and contributors per release.`],
    ["/stories", "Stories", `${extra.stories.length} evidence-backed stories (${reviewed} reviewed).`],
    ["/history", "History", `All ${nf(commits)} commits by year or range, with a calendar, release markers, and an author filter.`],
    ["/code", "Code explorer", `Browse ${nf(extra.modules)} modules, types, and their relationships; ${nf(addons)} add-ons.`],
  ];
  return (
    <section aria-labelledby="explore-h" className="space-y-2">
      <h2 id="explore-h" className="text-xl font-semibold">Explore</h2>
      <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {tiles.map(([to, title, text]) => (
          <li key={to}><Link to={to} className="block h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-400">
            <span className="flex items-center gap-2 text-lg font-bold text-indigo-600">{(() => { const Icon: any = NAV.find(n => n.to === to)?.icon; return Icon && <span className="text-zap-orange-dark"><Icon /></span>; })()}{title}</span>
            <span className="mt-1 block text-sm text-slate-600">{text}</span>
          </Link></li>
        ))}
      </ul>
    </section>
  );
}

/** Commits per month across all repositories; opens the Timeline. */
function Activity({ tl }: { tl: Timeline }) {
  const pts = useMemo(() => {
    const m = new Map<string, number>();
    Object.values(tl).forEach(months => Object.entries(months).forEach(([k, r]) => m.set(k, (m.get(k) ?? 0) + r[0])));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [tl]);
  if (!pts.length) return null;
  const W = 600, H = 120, P = 4, max = Math.max(...pts.map(p => p[1]));
  const idx = (k: string) => (+k.slice(0, 4) - +pts[0][0].slice(0, 4)) * 12 + +k.slice(5, 7) - +pts[0][0].slice(5, 7);
  const span = idx(pts[pts.length - 1][0]) || 1;
  const x = (k: string) => P + (idx(k) / span) * (W - 2 * P), y = (v: number) => H - 16 - (v / max) * (H - 24);
  const line = pts.map(([k, v]) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const total = pts.reduce((a, p) => a + p[1], 0);
  return (
    <Card>
      <CardHeader><CardTitle>Activity</CardTitle></CardHeader>
      <CardContent>
        <Link to="/timeline" className="block text-zap-orange-dark" aria-label={`Commits per month, ${pts[0][0]} to ${pts[pts.length - 1][0]}, ${nf(total)} in all, peak ${nf(max)} in a month. Open the Timeline.`}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-hidden="true">
            <polygon points={`${x(pts[0][0])},${H - 16} ${line} ${x(pts[pts.length - 1][0])},${H - 16}`} fill="currentColor" className="[fill-opacity:0.4] dark:[fill-opacity:0.2]" />
            <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.5} />
            <line x1={P} x2={W - P} y1={H - 16} y2={H - 16} className="stroke-slate-400" strokeWidth={1} />
          </svg>
        </Link>
        <div className="flex justify-between text-xs text-slate-500" aria-hidden="true"><span>{pts[0][0].slice(0, 4)}</span><span>{pts[pts.length - 1][0].slice(0, 4)}</span></div>
        <p className="mt-1 text-sm text-slate-600">Commits per month in all repositories: {nf(total)} in all, peaking at {nf(max)} in a month. <Link to="/timeline" className="text-indigo-600 hover:underline">Open the Timeline</Link></p>
      </CardContent>
    </Card>
  );
}

function Latest({ extra, newest }: { extra: Extra; newest: Commit | null }) {
  const newer = (kind: string) => extra.ms.filter(m => m.kind === kind).reduce<Milestone | undefined>((a, m) => (!a || m.date > a.date ? m : a), undefined);
  const core = newer("core-release"), addon = newer("addon-release");
  const win = core && extra.windows[core.id];
  return (
    <Card>
      <CardHeader><CardTitle>Latest</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {core && <p>
          <span className="block text-slate-500">ZAP release</span>
          <Link className="text-indigo-600 hover:underline font-semibold" to={`/release/${idPath(core.id)}`}>{core.title}</Link> ({day(core.date)})
          {win && <span className="block text-slate-600">{nf(win.n)} commits in its window; top contributors {win.top.map(t => t[0]).join(", ")}</span>}
        </p>}
        {addon && <p>
          <span className="block text-slate-500">Add-on release</span>
          <Link className="text-indigo-600 hover:underline font-semibold" to={`/release/${idPath(addon.id)}`}>{addon.title}</Link> ({day(addon.date)})
        </p>}
        {newest && <p>
          <span className="block text-slate-500">Newest commit</span>
          <Link className="text-indigo-600 hover:underline font-semibold break-words" to={`/commit/${newest.repository}/${newest.sha}?y=${newest.committer_date.slice(0, 4)}`}>{newest.subject}</Link>
          <span className="block text-slate-600">{newest.repository}, {day(newest.committer_date)}</span>
        </p>}
      </CardContent>
    </Card>
  );
}

/** A hat tip to The Net (1995): a small π that opens a card. Nothing is shown until it is pressed. */
function HatTip() {
  const [open, setOpen] = useState(false);
  const card = useRef<HTMLSpanElement>(null);
  // Bring the card into view when it opens; "nearest" moves the page only as far as needed.
  useEffect(() => {
    if (!open || !card.current) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.current.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }, [open]);
  return (
    <span className="block text-right" onKeyDown={e => { if (e.key === "Escape" && open) { setOpen(false); (e.currentTarget.querySelector("button") as HTMLButtonElement | null)?.focus(); } }}>
      <button type="button" aria-expanded={open} aria-controls="hat-tip-card" onClick={() => setOpen(o => !o)}
        className="px-1 rounded text-slate-500 hover:text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
        π<span className="sr-only"> (a hat tip)</span>
      </button>
      {open && (
        <span ref={card} id="hat-tip-card" className="block mt-2 ml-auto max-w-sm p-3 rounded-lg border border-slate-200 text-left text-slate-600">
          <a className="text-indigo-600 hover:underline" href="https://en.wikipedia.org/wiki/The_Net_(1995_film)" rel="noopener noreferrer">the Praetorians</a>
        </span>
      )}
    </span>
  );
}

const STORY_GROUP: Record<string, string> = { projects: "Student project", features: "Feature", history: "History" };

/** The four newest reviewed stories. */
function Featured({ stories }: { stories: Story[] }) {
  const reviewed = stories.filter(s => s.status === "reviewed").sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const picks = reviewed.slice(0, 4);
  if (!picks.length) return null;
  return (
    <section aria-labelledby="latest-stories-h" className="space-y-2">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="latest-stories-h" className="text-xl font-semibold">Latest stories</h2>
        <Link to="/stories" className="text-sm text-indigo-600 hover:underline">Browse all {stories.length}</Link>
      </div>
      <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {picks.map(s => (
          <li key={s.id}><Link to={`/stories/${s.id.split(":").pop()}`} className="block h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-400">
            <span className="text-xs text-slate-500"><span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 mr-2">{STORY_GROUP[s.group ?? ""] ?? s.group}</span>{s.date}</span>
            <span className="block text-lg font-bold">{s.title}</span>
            <span className="mt-1 block text-sm text-slate-600 line-clamp-3">{s.description}</span>
          </Link></li>
        ))}
      </ul>
    </section>
  );
}

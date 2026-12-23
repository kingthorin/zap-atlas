import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { scopedTimeline, useScope } from "../lib/scope";
import { TitleRow } from "../components/width";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { scaleUtc } from "d3-scale";
import { select } from "d3-selection";
import { zoom as d3zoom, zoomIdentity, ZoomBehavior, ZoomTransform } from "d3-zoom";
import { utcMonday } from "d3-time";
import { contributorHref, knownContributors, slugOf as nameSlug } from "../lib/scope";
import { CoreTeam, Milestone, ModuleTimeline, Story, Timeline, loadCommits, loadCoreTeam, loadMilestones, loadModuleTimeline, loadRepos, loadSectionTimeline, loadStories, historyLink, loadTimeline } from "../lib/data";
import { Loading, ErrorBox } from "../components/ui";
import { idPath } from "../lib/routes";

const TEAM_ROW = 12, TEAM_HEAD = 24;      // the core team lane: one row per concurrent member
const GROUP_COLOR: Record<string, [string, string]> = { projects: ["#e08e00", "#7a4f00"], features: ["#4389ff", "#00457f"], history: ["#94a3b8", "#475569"] };
const GROUP_NAME: Record<string, string> = { projects: "student project", features: "feature", history: "project history" };
const W = 1000, ML = 124, MR = 12, LANE_H = 120, TOP = 18, STORY_H = 68, STORY_ROWS = 5, MARK_GAP = 14, AXIS_H = 26;
const REPO_COLOR: Record<string, string> = { zaproxy: "#4389ff", "zap-extensions": "#e08e00", "zap-core-help": "#2f9e6f", "zap-hud": "#8e5bd0", zest: "#d94f70", "browser-extension": "#14a3b8" };
// Cursor over the chart; "grabbing" shows while dragging. Try "crosshair", "grab" or "pointer".
const CURSOR = "crosshair";
const DETAIL_MONTHS = 30; // at or below this visible span, weekly bars come from the commit shards
type Metric = "commits" | "authors" | "added" | "deleted";
type Bar = { x0: Date; x1: Date; v: number };

const binStart = (d: Date, mode: "weekly" | "monthly") => (mode === "weekly" ? utcMonday.floor(d) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
const binEnd = (start: Date, mode: "weekly" | "monthly") => (mode === "weekly" ? new Date(start.getTime() + 7 * 864e5) : new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)));
type RelBin = { x0: Date; x1: Date; items: Milestone[] };
const pick = (metric: Metric, [commits, authors, added, deleted]: number[]) => ({ commits, authors, added, deleted })[metric];
const unit = (metric: Metric, n: number) =>
  metric === "commits" ? (n === 1 ? "commit" : "commits") : metric === "authors" ? (n === 1 ? "active author" : "active authors")
  : metric === "added" ? (n === 1 ? "line added" : "lines added") : (n === 1 ? "line deleted" : "lines deleted");
const monthStart = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 1));
const monthEnd = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1));
const storyDate = (d?: string) => d ? new Date(`${d.length === 4 ? d + "-01-01" : d.length === 7 ? d + "-01" : d}T00:00:00Z`) : null;
const slugOf = (id: string) => id.split(":").pop()!;

export default function TimelinePage() {
  const scope = useScope(), scopeNames = new Set((scope?.names ?? []).map(n => n.toLowerCase()));
  const [tl, setTl] = useState<Timeline | null>(null);
  const [modTl, setModTl] = useState<ModuleTimeline>({});
  const [team, setTeam] = useState<CoreTeam | null>(null);
  const { hash } = useLocation();
  const anchorReady = !!tl && !!team;                                              // a lane or the core team lane exists once the data is in
  useEffect(() => {                                                                  // an address like /timeline#core_team scrolls to that part of the chart
    if (!hash || !anchorReady) return;
    const id = decodeURIComponent(hash.slice(1));
    const go = () => document.getElementById(id)?.scrollIntoView({ block: "center" });
    go();
    const again = window.setTimeout(go, 400);                                        // the page can still be settling (fonts, tables, the chart's size), which moves the target
    return () => window.clearTimeout(again);
  }, [hash, anchorReady]);
  const [known, setKnown] = useState<Set<string>>(new Set());                     // credited people who also have commits, so a profile exists for them
  useEffect(() => { knownContributors().then(setKnown).catch(() => {}); }, []);
  const profileOf = (name: string) => (known.has(nameSlug(name)) ? contributorHref(name) : null);
  const [showTeam, setShowTeam] = useState(true);
  const [focus, setFocus] = useState("");                       // module id, or "" for all activity
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [error, setError] = useState("");
  const [metric, setMetric] = useState<Metric>("commits");
  const [t, setT] = useState<ZoomTransform>(zoomIdentity);
  const navigate = useNavigate();
  const [dragging, setDragging] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // repo -> year -> [[weekStartMs, author]] for the weekly detail view
  const [detail, setDetail] = useState<Record<string, Record<string, { w: number; a: string; add: number; del: number }[]>>>({});
  const overlay = useRef<SVGRectElement>(null);
  // Drag pans, or selects a range to zoom to ("select" mode, or hold Shift while dragging).
  const [selectMode, setSelectMode] = useState(false);
  const selectModeRef = useRef(false);
  selectModeRef.current = selectMode;
  const [band, setBand] = useState<{ a: number; b: number } | null>(null);
  const bandRef = useRef<{ a: number; b: number } | null>(null);
  const justSelected = useRef(false);
  const zoomRef = useRef<ZoomBehavior<SVGRectElement, unknown> | null>(null);

  useEffect(() => {
    (scope ? scopedTimeline(scope) : loadTimeline()).then(setTl).catch(e => setError(e.message));
    Promise.all([loadModuleTimeline(), loadSectionTimeline()]).then(([m, s]) => setModTl({ ...m, ...s })).catch(() => loadModuleTimeline().then(setModTl).catch(() => {}));
    loadCoreTeam().then(setTeam).catch(() => {});
    loadMilestones().then(setMilestones).catch(() => {});
    loadStories().then(setStories).catch(() => {});
  }, []);

  /** Members packed into rows so that people who were not listed together share a row. */
  const teamRows = useMemo(() => {
    const ends: number[] = [], rows = new Map<string, number>();
    const people = [...(team?.people ?? [])].sort((a, b) => a.intervals[0][0].localeCompare(b.intervals[0][0]));
    for (const p of people) {
      const start = Date.parse(p.intervals[0][0]);
      let row = ends.findIndex(e => e <= start);
      if (row < 0) row = ends.length;
      const last = p.intervals[p.intervals.length - 1][1];
      ends[row] = last ? Date.parse(last) : Infinity;
      rows.set(p.name, row);
    }
    return { rows, count: ends.length };
  }, [team]);
  const [repoOrder, setRepoOrder] = useState<string[]>([]);       // the order of the Repositories page
  useEffect(() => { loadRepos().then(r => setRepoOrder(r.map(x => x.name))).catch(() => {}); }, []);
  const allRepos = useMemo(() => Object.keys(tl ?? {}).sort((a, b) => (repoOrder.indexOf(a) + 1 || 99) - (repoOrder.indexOf(b) + 1 || 99)), [tl, repoOrder]);
  // Repositories hidden with the checkboxes, kept in the URL as ?hide=a,b; at least one stays visible.
  const [params, setParams] = useSearchParams();
  const hidden = useMemo(() => new Set((params.get("hide") ?? "").split(",").filter(r => allRepos.includes(r))), [params, allRepos]);
  const repos = useMemo(() => allRepos.filter(r => !hidden.has(r)), [allRepos, hidden]);
  const toggleRepo = (r: string) => {
    const next = new Set(hidden);
    if (next.has(r)) next.delete(r); else if (repos.length > 1) next.add(r);
    setParams(p => { const q = new URLSearchParams(p); next.size ? q.set("hide", [...next].join(",")) : q.delete("hide"); return q; }, { replace: true });
  };
  const base = useMemo(() => {
    const months = Object.values(tl ?? {}).flatMap(m => Object.keys(m)).sort();
    if (!months.length) return null;
    return scaleUtc().domain([monthStart(months[0]), monthEnd(months[months.length - 1])]).range([ML, W - MR]);
  }, [tl]);
  const x = useMemo(() => (base ? t.rescaleX(base) : null), [base, t]);

  // d3-zoom on the overlay rect: drag to pan, ctrl or cmd + wheel (or double click) to zoom.
  useEffect(() => {
    if (!base || !overlay.current) return;
    const z = d3zoom<SVGRectElement, unknown>()
      .scaleExtent([1, 600])
      .extent([[ML, 0], [W - MR, 1]])
      .translateExtent([[ML, 0], [W - MR, 1]])
      .filter(e => (e.type !== "wheel" || e.ctrlKey || e.metaKey) && !e.button
        && !((e.type === "mousedown" || e.type === "touchstart") && (selectModeRef.current || e.shiftKey)))   // those start a range selection instead
      .on("start", e => setDragging(e.sourceEvent?.type === "mousedown"))
      .on("end", () => setDragging(false))
      .on("zoom", e => setT(e.transform));
    zoomRef.current = z;
    select(overlay.current).call(z);
  }, [base]);

  useEffect(() => {                                              // ?from=YYYY-MM&to=YYYY-MM opens zoomed to that range
    const f = params.get("from") ?? "", t2 = params.get("to") ?? "";
    if (!base || !zoomRef.current || !/^\d{4}-\d{2}$/.test(f) || !/^\d{4}-\d{2}$/.test(t2) || t2 < f) return;
    const x0 = base(monthStart(f)), x1 = base(monthEnd(t2));
    const k = Math.min(600, (W - MR - ML) / (x1 - x0));
    if (overlay.current) select(overlay.current).call(zoomRef.current.transform, zoomIdentity.translate(ML - k * x0, 0).scale(k));
  }, [base]);   // eslint-disable-line react-hooks/exhaustive-deps

  const call = useCallback((fn: (sel: any, z: ZoomBehavior<SVGRectElement, unknown>) => void) => {
    if (overlay.current && zoomRef.current) fn(select(overlay.current), zoomRef.current);
  }, []);
  const zoomBy = (f: number) => call((s, z) => z.scaleBy(s, f, [(ML + W - MR) / 2, 0]));
  const panBy = (px: number) => call((s, z) => z.translateBy(s, px / t.k, 0));
  const reset = () => { setDragLane(""); call((s, z) => z.transform(s, zoomIdentity)); };
  const jumpToYear = (y: number) => {
    if (!base) return;
    const x0 = base(new Date(Date.UTC(y, 0, 1))), x1 = base(new Date(Date.UTC(y + 1, 0, 1)));
    const k = (W - MR - ML) / (x1 - x0);
    call((s, z) => z.transform(s, zoomIdentity.translate(ML - k * x0, 0).scale(k)));
  };

  const svgX = (e: React.PointerEvent<SVGRectElement>) => {
    const ctm = e.currentTarget.ownerSVGElement?.getScreenCTM();
    return ctm ? new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()).x : 0;
  };
  const clampX = (v: number) => Math.max(ML, Math.min(W - MR, v));
  const [dragLane, setDragLane] = useState("");                    // the repository whose lane the last range selection started in
  const onSelectStart = (e: React.PointerEvent<SVGRectElement>) => {
    if (e.button || !(selectMode || e.shiftKey)) return;
    const ctm = e.currentTarget.ownerSVGElement?.getScreenCTM();
    const y = ctm ? new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()).y : -1;
    setDragLane(repos[Math.floor((y - TOP - STORY_H) / LANE_H)] ?? "");      // "" for the margins, the story row and the team lane
    e.currentTarget.setPointerCapture(e.pointerId);
    bandRef.current = { a: clampX(svgX(e)), b: clampX(svgX(e)) };
    setBand(bandRef.current); setTip(null);
  };
  const onSelectMove = (e: React.PointerEvent<SVGRectElement>) => {
    if (!bandRef.current) return;
    bandRef.current = { ...bandRef.current, b: clampX(svgX(e)) };
    setBand(bandRef.current);
  };
  const onSelectEnd = () => {
    const r = bandRef.current;
    bandRef.current = null; setBand(null);
    if (!r) return;
    const [a, b] = [Math.min(r.a, r.b), Math.max(r.a, r.b)];
    if (b - a < 6) return;                                       // a click, not a selection
    justSelected.current = true;
    const k = Math.min(600, t.k * (W - MR - ML) / (b - a)), xa = (a - t.x) / t.k;
    call((s, z) => z.transform(s, zoomIdentity.translate(ML - k * xa, 0).scale(k)));
  };

  const [d0, d1] = x ? x.domain() : [new Date(), new Date()];
  const spanMonths = (d1.getTime() - d0.getTime()) / (30.44 * 864e5);
  const weekly = spanMonths <= DETAIL_MONTHS;
  const visibleYears = useMemo(() => {
    const out: string[] = [];
    for (let y = d0.getUTCFullYear(); y <= d1.getUTCFullYear(); y++) out.push(String(y));
    return out;
  }, [d0.getUTCFullYear(), d1.getUTCFullYear()]);

  // Weekly detail: lazily load the per-year commit shards that are in view.
  useEffect(() => {
    if (!weekly || !tl) return;
    for (const repo of repos) for (const y of visibleYears) {
      if (detail[repo]?.[y] || !Object.keys(tl[repo]).some(m => m.startsWith(y))) continue;
      loadCommits(repo, y).then(cs => {
        const rows = cs.filter(c => !scope || scopeNames.has(c.author_name.toLowerCase())).map(c => ({ w: utcMonday.floor(new Date(c.committer_date)).getTime(), a: c.author_name, add: c.additions ?? 0, del: c.deletions ?? 0 }));
        setDetail(d => ({ ...d, [repo]: { ...d[repo], [y]: rows } }));
      }).catch(() => setDetail(d => ({ ...d, [repo]: { ...d[repo], [y]: [] } })));
    }
  }, [weekly, tl, repos, visibleYears, detail]);

  const focusRepo = focus.split(":")[1] ?? "", focusPath = focus.split(":").slice(2).join(":");
  const bars = (repo: string): { bars: Bar[]; mode: "weekly" | "monthly" } => {
    // One module's activity is monthly only: weekly detail would need the file-change shards.
    if (focus && repo === focusRepo && modTl[focus])
      return { mode: "monthly", bars: Object.entries(modTl[focus]).map(([m, row]) => ({ x0: monthStart(m), x1: monthEnd(m), v: pick(metric, row) })) };
    const ready = weekly && visibleYears.every(y => detail[repo]?.[y] || !Object.keys(tl![repo]).some(m => m.startsWith(y)));
    if (ready) {
      const byWeek = new Map<number, { n: number; a: Set<string>; add: number; del: number }>();
      for (const y of visibleYears) for (const r of detail[repo]?.[y] ?? []) {
        const e = byWeek.get(r.w) ?? { n: 0, a: new Set<string>(), add: 0, del: 0 };
        e.n++; e.a.add(r.a); e.add += r.add; e.del += r.del; byWeek.set(r.w, e);
      }
      return { mode: "weekly", bars: [...byWeek].map(([w, e]) => ({ x0: new Date(w), x1: new Date(w + 7 * 864e5), v: pick(metric, [e.n, e.a.size, e.add, e.del]) })) };
    }
    return { mode: "monthly", bars: Object.entries(tl![repo]).map(([m, row]) => ({ x0: monthStart(m), x1: monthEnd(m), v: pick(metric, row) })) };
  };

  if (error) return <ErrorBox message={error} />;
  if (!tl || !x || !base) return <Loading />;

  const laneData = repos.map(r => bars(r));
  // Add-on release tags (thousands in zap-extensions) are binned like the bars and drawn as a strip under each lane.
  const releaseBins = repos.map((repo, i) => {
    const mode = laneData[i].mode, out = new Map<number, RelBin>();
    for (const m of milestones) {
      if (m.repository !== repo || m.kind !== "addon-release") continue;
      if (focus && repo === focusRepo && (!focus.startsWith("module:") || m.addon !== `addon:${focusPath.split("/").pop()}`)) continue;      // the focused add-on's releases only (none for a directory or language)
      const start = binStart(new Date(m.date), mode), key = start.getTime();
      (out.get(key) ?? out.set(key, { x0: start, x1: binEnd(start, mode), items: [] }).get(key)!).items.push(m);
    }
    return out;
  });
  const lanesBottom = TOP + STORY_H + repos.length * LANE_H;
  const teamH = showTeam && team ? TEAM_HEAD + teamRows.count * TEAM_ROW + 8 : 0;
  const plotBottom = lanesBottom + teamH;
  const H = plotBottom + AXIS_H;
  const inView = (a: Date, b: Date = a) => x(b) >= ML && x(a) <= W - MR;
  const releases = milestones.filter(m => m.kind !== "addon-release" && inView(new Date(m.date)));
  const dated = stories.map(s => ({ s, d: storyDate(s.date) })).filter((r): r is { s: Story; d: Date } => !!r.d);
  // Story markers are packed into rows by where they are on screen: a marker goes on the first row that is free
  // MARK_GAP pixels to its left; if every row is busy it takes the one with most room. Every story is packed, in view
  // or not, so the rows stay put while panning and only change when zooming.
  const rowOf = new Map<string, number>();
  {
    const ends = Array<number>(STORY_ROWS).fill(-Infinity);
    for (const { s, d } of [...dated].sort((a, b) => a.d.getTime() - b.d.getTime())) {
      const cx = x(d);
      let row = ends.findIndex(e => cx - e >= MARK_GAP);
      if (row < 0) row = ends.indexOf(Math.min(...ends));
      ends[row] = cx; rowOf.set(s.id, row);
    }
  }
  const ticks = x.ticks(8);
  const fmt = x.tickFormat(8);
  const years = base.ticks(20).map(d => d.getUTCFullYear());
  const yearly = repos.map(r => {
    const out: Record<string, number> = {};
    for (const [m, [n]] of Object.entries(tl[r])) out[m.slice(0, 4)] = (out[m.slice(0, 4)] ?? 0) + n;
    return out;
  });
  const allYears = [...new Set(yearly.flatMap(o => Object.keys(o)))].sort();

  // Bars sit under the zoom overlay so dragging works everywhere; hover is resolved from the pointer position.
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement, box = wrap.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !box || !ctm) return;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const lane = Math.floor((pt.y - TOP - STORY_H) / LANE_H);
    const at = x.invert(pt.x).getTime();
    if (showTeam && team && pt.y >= lanesBottom + TEAM_HEAD) {                      // the core team lane
      const row = Math.floor((pt.y - lanesBottom - TEAM_HEAD) / TEAM_ROW), box0 = wrap.current;
      const who = team.people.find(p => teamRows.rows.get(p.name) === row && p.intervals.some(([a, b]) => Date.parse(a) <= at && at < (b ? Date.parse(b) : Infinity)));
      if (!who || !box0) return setTip(null);
      const iv = who.intervals.find(([a, b]) => Date.parse(a) <= at && at < (b ? Date.parse(b) : Infinity))!;
      const r0 = box0.getBoundingClientRect();
      return setTip({ x: e.clientX - r0.left, y: e.clientY - r0.top, text: `${who.name} · in the credits' core team from ${iv[0]} ${iv[1] ? `to ${iv[1]}` : "to now"}${profileOf(who.name) ? " · click for their contributor mode" : ""}` });
    }
    if (lane < 0 || lane >= repos.length) return setTip(null);
    const { bars: lb, mode } = laneData[lane];
    const hit = lb.find(b => b.x0.getTime() <= at && at < b.x1.getTime());
    const rel = releaseBins[lane].get(binStart(new Date(at), mode).getTime());
    const inStrip = pt.y >= TOP + STORY_H + lane * LANE_H + LANE_H - 26 + 5;
    const rect = box.getBoundingClientRect();
    const laneName = (i: number) => (focus && repos[i] === focusRepo ? `${repos[i]} · ${focusPath}` : repos[i]);
    const label = (d: Date) => (mode === "weekly" ? `week of ${d.toISOString().slice(0, 10)}` : d.toISOString().slice(0, 7));
    const at2 = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const names = (r: RelBin) => `${r.items.length} add-on ${r.items.length === 1 ? "release" : "releases"}`;
    if (inStrip) {
      if (!rel) return setTip(null);
      const list = rel.items.slice(0, 6).map(m => m.title).join(", ") + (rel.items.length > 6 ? ` and ${rel.items.length - 6} more` : "");
      return setTip({ ...at2, text: `${laneName(lane)} · ${label(rel.x0)} · ${names(rel)}: ${list}` });
    }
    if (!hit) return setTip(null);
    const when = label(hit.x0);
    const what = `${hit.v.toLocaleString()} ${unit(metric, hit.v)}`;
    setTip({ ...at2, text: `${laneName(lane)} · ${when} · ${what}${rel ? ` · ${names(rel)}` : ""} · click to see these months in the Graph` });
  };
  // A click on a release block opens the Releases page for that repository and period.
  const onClick = (e: React.MouseEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement, ctm = svg?.getScreenCTM();
    if (!ctm) return;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const lane = Math.floor((pt.y - TOP - STORY_H) / LANE_H);
    if (showTeam && team && pt.y >= lanesBottom + TEAM_HEAD) {                      // a core team bar: open that person's contributor mode
      const row = Math.floor((pt.y - lanesBottom - TEAM_HEAD) / TEAM_ROW), t = x.invert(pt.x).getTime();
      const who = team.people.find(p => teamRows.rows.get(p.name) === row && p.intervals.some(([a, b]) => Date.parse(a) <= t && t < (b ? Date.parse(b) : Infinity)));
      const href = who && profileOf(who.name);
      if (href) window.location.assign(href);
      return;
    }
    if (lane < 0 || lane >= repos.length) return;
    const at = x.invert(pt.x).getTime();
    if (pt.y < TOP + STORY_H + lane * LANE_H + LANE_H - 26 + 5) {                  // a burst of commits: open the Graph on its months
      const hit = laneData[lane].bars.find(b => b.x0.getTime() <= at && at < b.x1.getTime());
      if (hit) navigate(`/graph?from=${hit.x0.toISOString().slice(0, 7)}&to=${new Date(hit.x1.getTime() - 1).toISOString().slice(0, 7)}`);
      return;
    }
    const rel = releaseBins[lane].get(binStart(new Date(x.invert(pt.x).getTime()), laneData[lane].mode).getTime());
    if (!rel) return;
    const day = (d: Date) => d.toISOString().slice(0, 10);
    navigate(`/releases?kind=addon-release&repo=${repos[lane]}&from=${day(rel.x0)}&to=${day(rel.x1)}`);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") panBy(120); else if (e.key === "ArrowRight") panBy(-120);
    else if (e.key === "+" || e.key === "=") zoomBy(1.5); else if (e.key === "-") zoomBy(1 / 1.5);
    else if (e.key === "0") reset(); else return;
    e.preventDefault();
  };
  const btn = "px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-sm hover:border-indigo-400";

  return (
    <div className="space-y-4">
      <TitleRow><h1 className="text-2xl font-bold">Timeline</h1></TitleRow>
      <p className="text-sm text-slate-600">
        Activity in each repository, stacked on one time axis. Diamonds are stories (orange: student projects, blue: features, grey: project history), vertical lines are release tags (ZAP, HUD, Zest, and Browser Extension), and the small blocks under a lane count its add-on releases. Click a release block to list those releases, or click a bar to open the Graph with the modules that changed in those months highlighted. Zoom in to see weekly bars; zoom out for monthly totals.
      </p>
      <div className="flex flex-wrap gap-2 items-center text-sm">
        <label>Show{" "}
          <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={metric} onChange={e => setMetric(e.target.value as Metric)}>
            <option value="commits">Commits</option>
            <option value="authors">Active authors</option>
            <option value="added">Lines added</option>
            <option value="deleted">Lines deleted</option>
          </select>
        </label>
        {Object.keys(modTl).length > 0 && (
          <label>Focus{" "}
            <select className="border border-slate-300 rounded px-2 py-1 bg-white max-w-[13rem]" value={focus} onChange={e => setFocus(e.target.value)}>
              <option value="">all activity</option>
              {([["module", "Modules"], ["path", "Directories"], ["lang", "Languages"]] as const).map(([kind, label]) => (
                <optgroup key={kind} label={label}>
                  {Object.keys(modTl).filter(id => id.startsWith(kind + ":")).sort((a, b) => a.split(":").slice(1).join(":").localeCompare(b.split(":").slice(1).join(":"))).map(id => (
                    <option key={id} value={id}>{id.split(":")[1]} · {id.split(":").slice(2).join(":")}{kind === "path" ? "/" : ""}</option>))}
                </optgroup>))}
            </select>
          </label>
        )}
        <fieldset className="flex flex-wrap gap-x-3 items-center">
          <legend className="sr-only">Repositories shown</legend>
          {allRepos.map(r => (
            <label key={r} className="flex items-center gap-1 text-slate-600">
              <input type="checkbox" checked={!hidden.has(r)} disabled={!hidden.has(r) && repos.length === 1} onChange={() => toggleRepo(r)} />
              <span className="inline-block w-2 h-2 rounded-sm" style={{ background: REPO_COLOR[r] ?? "#7e92a4" }} aria-hidden="true" />{r}
            </label>
          ))}
        </fieldset>
        {team && <label className="text-slate-600"><input type="checkbox" checked={showTeam} onChange={e => setShowTeam(e.target.checked)} /> Core team</label>}
        <label>Jump to{" "}
          <select className="border border-slate-300 rounded px-2 py-1 bg-white" value="" onChange={e => e.target.value && jumpToYear(+e.target.value)}>
            <option value="">year</option>
            {years.map(y => <option key={y}>{y}</option>)}
          </select>
        </label>
        <button className={btn} onClick={() => panBy(120)} aria-label="Pan earlier">←</button>
        <button className={btn} onClick={() => panBy(-120)} aria-label="Pan later">→</button>
        <button className={btn} onClick={() => zoomBy(1.5)} aria-label="Zoom in">+</button>
        <button className={btn} onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out">−</button>
        <button className={btn} onClick={reset}>Reset</button>
        <button className={`${btn} ${selectMode ? "!bg-zap-orange-deep !text-white !border-zap-orange-deep" : ""}`} aria-pressed={selectMode} onClick={() => setSelectMode(m => !m)}
          title="When on, dragging selects a range to zoom to. Shift+drag does the same when off.">Select range</button>
        <span className="text-slate-500">
          {d0.toISOString().slice(0, 10)} to {d1.toISOString().slice(0, 10)} · {weekly ? "weekly" : "monthly"} bars{focus && weekly ? " (the focused module, directory, or language is monthly only)" : ""}
        </span>
        <Link className="text-indigo-600 hover:underline" to={`/graph?from=${d0.toISOString().slice(0, 7)}&to=${d1.toISOString().slice(0, 7)}`}
          title="Open the Graph with the modules that had commits in this range highlighted">Open this range in the Graph</Link>
        <span className="text-slate-500">Open this range in History:{" "}
          {[...repos].sort((a, b) => +(b === dragLane) - +(a === dragLane)).map((r, i) => <span key={r}>{i > 0 && ", "}
            <Link className={`text-indigo-600 hover:underline ${r === dragLane ? "font-semibold" : ""}`} to={historyLink(r, d0.toISOString().slice(0, 7), d1.toISOString().slice(0, 7))}
              title={r === dragLane ? `List the commits of ${r} in this range (where you made the selection)` : `List the commits of ${r} in this range`}>{r}</Link></span>)}</span>
      </div>
      <div ref={wrap} className="relative rounded-xl border border-slate-200 bg-white p-2" tabIndex={0} role="group" onKeyDown={onKey}
        aria-label="Timeline chart. Arrow keys pan, plus and minus zoom, and zero resets.">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none" role="group" aria-label="Commits per repository over time with release and story markers; a table follows">
          <defs><clipPath id="plot"><rect x={ML} y={0} width={W - ML - MR} height={H} /></clipPath></defs>
          <g className="text-slate-500" fill="currentColor" fontSize="11">
            {ticks.map(d => (
              <g key={d.getTime()}>
                <line x1={x(d)} x2={x(d)} y1={TOP} y2={plotBottom} stroke="currentColor" strokeOpacity={0.35} />
                <text x={x(d)} y={H - 8} textAnchor="middle">{fmt(d)}</text>
              </g>
            ))}
          </g>
          <rect ref={overlay} x={ML} y={0} width={W - ML - MR} height={plotBottom} fill="transparent" style={{ cursor: dragging ? "grabbing" : CURSOR, touchAction: "none" }}
            onPointerDown={onSelectStart} onPointerMove={onSelectMove} onPointerUp={onSelectEnd} onPointerCancel={onSelectEnd}
            onMouseMove={e => { if (!bandRef.current) onMove(e); }} onClick={e => { if (justSelected.current) { justSelected.current = false; return; } onClick(e); }} onMouseLeave={() => setTip(null)} />
          {band && <rect x={Math.min(band.a, band.b)} y={0} width={Math.abs(band.b - band.a)} height={plotBottom} fill="#4389ff" fillOpacity={0.18} stroke="#4389ff" strokeOpacity={0.6} pointerEvents="none" />}
          <g clipPath="url(#plot)">
            {repos.map((repo, i) => {
              const top = TOP + STORY_H + i * LANE_H, h = LANE_H - 26;
              const { bars: all } = laneData[i];
              const vis = all.filter(b => inView(b.x0, b.x1));
              const max = Math.max(1, ...vis.map(b => b.v));
              return (
                <g key={repo} id={repo} pointerEvents="none" opacity={focus && repo !== focusRepo ? 0.25 : 1}>
                  <line x1={ML} x2={W - MR} y1={top + h + 4} y2={top + h + 4} stroke="currentColor" strokeOpacity={0.8} className="text-slate-500" />
                  {vis.map(b => {
                    const bh = Math.max(1, (b.v / max) * h);
                    return <rect key={b.x0.getTime()} x={x(b.x0)} y={top + 4 + h - bh} width={Math.max(1, x(b.x1) - x(b.x0) - 1)} height={bh} fill={REPO_COLOR[repo] ?? "#7e92a4"} />;
                  })}
                  {(() => {
                    const vis = [...releaseBins[i].values()].filter(b => inView(b.x0, b.x1));
                    const top2 = Math.max(1, ...vis.map(b => b.items.length));
                    return (
                      <g className="text-indigo-600" fill="currentColor">
                        {vis.map(b => <rect key={b.x0.getTime()} x={x(b.x0)} y={top + h + 8} width={Math.max(1.5, x(b.x1) - x(b.x0) - 1)} height={2 + 10 * (b.items.length / top2)} opacity={0.85} />)}
                      </g>
                    );
                  })()}
                </g>
              );
            })}
          </g>
          {repos.map((repo, i) => (
            <text key={repo} x={8} y={TOP + STORY_H + i * LANE_H + 22} fontSize="12" fontWeight="bold" fill="currentColor" className="text-slate-700">{repo}</text>
          ))}
          <text id="stories" x={8} y={TOP + 14} fontSize="12" fontWeight="bold" fill="currentColor" className="text-slate-700">Stories</text>
          <g clipPath="url(#plot)">
            {repos.map((repo, i) => releases.filter(m => m.repository === repo).map(m => {
              const top = TOP + STORY_H + i * LANE_H, mx = x(new Date(m.date));
              return (
                <Link key={m.id} to={`/release/${idPath(m.id)}`} style={{ cursor: dragging ? "grabbing" : CURSOR, pointerEvents: selectMode ? "none" : undefined }}>
                  <title>{`${m.title} · ${m.date.slice(0, 10)}`}</title>
                  <line x1={mx} x2={mx} y1={top + 2} y2={top + LANE_H - 22} stroke="#00549e" strokeWidth={1.2} strokeOpacity={0.7} />
                  <line x1={mx} x2={mx} y1={top + 2} y2={top + LANE_H - 22} stroke="transparent" strokeWidth={8} />
                </Link>
              );
            }))}
            {dated.filter(r => inView(r.d)).map(({ s, d }) => {
              const cx = x(d), cy = TOP + 8 + (rowOf.get(s.id) ?? 0) * 12;
              return (
                <Link key={s.id} to={`/stories/${slugOf(s.id)}`}>
                  <title>{`${s.title} · ${s.date} · ${GROUP_NAME[s.group ?? ""] ?? "story"}`}</title>
                  <path d={`M${cx} ${cy - 5}L${cx + 5} ${cy}L${cx} ${cy + 5}L${cx - 5} ${cy}Z`} fill={(GROUP_COLOR[s.group ?? ""] ?? GROUP_COLOR.projects)[0]} stroke={(GROUP_COLOR[s.group ?? ""] ?? GROUP_COLOR.projects)[1]} strokeWidth={0.8} />
                </Link>
              );
            })}
          </g>
          {repos.map((repo, i) => {       // the max label sits above the release lines; pointer events pass through to them
            const { bars: all, mode } = laneData[i];
            const max = Math.max(1, ...all.filter(b => inView(b.x0, b.x1)).map(b => b.v));
            return (
              <text key={`max-${repo}`} pointerEvents="none" x={W - MR - 4} y={TOP + STORY_H + i * LANE_H + 14} textAnchor="end" fontSize="10" fill="currentColor" className="halo text-slate-600">max {max} per {mode === "weekly" ? "week" : "month"}{focus && repo === focusRepo ? ` · ${focusPath}` : ""}</text>
            );
          })}
          {showTeam && team && (
            <g id="core_team">
              <text x={8} y={lanesBottom + 16} fontSize="12" fontWeight="bold" fill="currentColor" className="text-slate-700">Core team</text>
              <text x={8} y={lanesBottom + 30} fontSize="9" fill="currentColor" className="text-slate-500">from the credits page</text>
              <g clipPath="url(#plot)">
                {team.people.flatMap(p => p.intervals.map(([a, b], k) => {
                  const x0 = x(new Date(a)), x1 = b ? x(new Date(b)) : x(d1), row = teamRows.rows.get(p.name) ?? 0, y0 = lanesBottom + TEAM_HEAD + row * TEAM_ROW;
                  if (x1 < ML || x0 > W - MR) return null;
                  return (
                    <g key={`${p.name}-${k}`} pointerEvents="none">
                      <rect x={x0} y={y0 + 1} width={Math.max(2, x1 - x0 - 1)} height={TEAM_ROW - 3} rx={2} fill="#6d5bd0" opacity={0.85} />
                      {x1 - x0 > 70 && <text x={Math.max(x0, ML) + 3} y={y0 + TEAM_ROW - 4} fontSize="8.5" fill="#fff">{p.name}</text>}
                    </g>
                  );
                }))}
              </g>
            </g>
          )}
        </svg>
        {tip && (
          <div role="tooltip" className="pointer-events-none absolute z-10 rounded bg-slate-800 text-white text-xs px-2 py-1 shadow max-w-xs"
            style={{ left: tip.x > (wrap.current?.clientWidth ?? 0) * 0.55 ? tip.x - 12 : tip.x + 12, top: tip.y + 12,
              transform: tip.x > (wrap.current?.clientWidth ?? 0) * 0.55 ? "translateX(-100%)" : undefined }}>{tip.text}</div>
        )}
      </div>
      <p className="text-xs text-slate-400">
        Drag to pan, or turn on Select range (or hold Shift) and drag to zoom to that range. Ctrl or cmd + scroll, double click, or the buttons zoom. Dates are committer dates. Line counts come from each
        commit's diff (merges have none) and include generated and translated files, so one bot commit can dominate a month. Every release is listed on the <Link className="text-indigo-600 hover:underline" to="/releases">Releases</Link> page.
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer text-indigo-600">Table: commits per year</summary>
        <div className="overflow-x-auto mt-2">
          <table className="text-sm border-collapse" aria-label="Commits per year by repository">
            <thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="pr-4 pb-1">Year</th>{repos.map(r => <th key={r} className="pr-4 pb-1">{r}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {allYears.map(y => (
                <tr key={y}><td className="pr-4">{y}</td>{yearly.map((o, i) => <td key={repos[i]} className="pr-4">{o[y] ?? 0}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {team && (
        <details className="text-sm">
          <summary className="cursor-pointer text-indigo-600">Table: core team from the credits page</summary>
          <p className="text-xs text-slate-500 mt-2">The first section of the help credits page ("ZAP", "ZAP development", then "ZAP Core Team"), from {team.first}.
            A person is listed from the first version of the page that names them until the first later version that does not.</p>
          <div className="overflow-x-auto mt-2">
            <table className="text-sm border-collapse" aria-label="Core team members and the periods they were listed">
              <thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="pr-4 pb-1">Member</th><th className="pb-1">Listed</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {team.people.map(p => <tr key={p.name}><td className="pr-4">{profileOf(p.name) ? <a className="text-indigo-600 hover:underline" href={profileOf(p.name)!}>{p.name}</a> : p.name}</td><td>{p.intervals.map(([a, b]) => `${a} to ${b ?? "now"}`).join("; ")}</td></tr>)}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

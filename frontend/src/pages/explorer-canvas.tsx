import { useEffect, useMemo, useState } from "react";
import CodeCanvas, { LAYER_COLOUR } from "../components/code-canvas";
import { isBot } from "../components/sweep";
import { CanvasModel, GENERATION, blastSizes, dominant, expandFocus, filesOfKey, focusModel, isTypeAt, layerOf, levelsOfFiles, levelsOfSymbols, symbolsByFile } from "../lib/canvas";
import FlowMenu from "../components/flow-menu";
import { FLOWS } from "../lib/flows";
import { groupGraph, pathModel, shortestPaths, symbolGraph } from "../lib/trace";
import { CodeGraph, FileActivity, FileAuthors, Repo, githubBlob, loadContributorAliases, loadFileActivity, loadFileAuthors, loadRepos } from "../lib/data";
import { Index, LAYERS, Link as NLink, Neighbours, Sel, contextOf, labelOf, neighboursAt, parseSel, selKey, symbolNeighbours } from "../lib/explorer";
import { isTestPath, packageOf } from "../lib/file-graph";
import { useScope } from "../lib/scope";
import { OTHER_REPO_COLOR, REPO_COLOR, tint } from "../lib/colours";

export const MODES = [["levels", "Levels"], ["focus", "Focus"]] as const;
export const COLOURS = [["folder", "Folder"], ["churn", "Churn"], ["blast", "Blast radius"], ["layer", "Layer"], ["owner", "Owner"]] as const;
export type Mode = (typeof MODES)[number][0];
export type Colour = (typeof COLOURS)[number][0];
const CAP = 40, FOCUS_CAP = 14;
const PALETTE = ["#c7d2fe", "#bbf7d0", "#fde68a", "#fecaca", "#bae6fd", "#e9d5ff", "#fed7aa", "#a7f3d0", "#fbcfe8", "#d9f99d"];
const PASTEL_LAYER: Record<string, string> = { calls: "#c7d2fe", inherit: "#a7f3d0", imports: "#fde68a", typeflow: "#fecdd3" };
const NONE = "#e2e8f0";
/** From slate-100 to the given colour, by a value from 0 to 1. */
const ramp = (to: [number, number, number]) => (v: number) => { const from = [241, 245, 249]; return `rgb(${from.map((f, i) => Math.round(f + (to[i] - f) * v)).join(",")})`; };
const CHURN = ramp([251, 146, 60]), BLAST = ramp([248, 113, 113]);

/** The folder a node sits in, one level up: a member's type, a type's package, a file's package, a package's module, a module's repository. */
function folderOf(key: string): string {
  const s = parseSel(key);
  if (s.level === "symbol") { const q = s.symbol.split(":").slice(2).join(":"); const h = q.indexOf("#"); return h >= 0 ? q.slice(0, h) : q.slice(0, q.lastIndexOf(".")); }
  if (s.level === "file") return packageOf(s.path) ?? s.path.slice(0, s.path.lastIndexOf("/"));
  if (s.level === "pkg") return selKey.module(s.repo, s.module);
  return s.repo;
}
const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };

/** The diagram view: Levels or Focus on the selection, coloured by folder, churn, blast radius, layer, or owner, with a legend. */
export default function ExplorerCanvas({ touched, ix, sel, selected, cg, cgIndex, neighbours, types, evidence, repos, tests, fileIdx, pick, mode, setMode, colour, setColour, all, setAll, to, via, alt, exp, flow, set }: {
  touched?: Set<string>; ix: Index; sel: Sel; selected: string; cg: CodeGraph | null; cgIndex: Map<string, number> | null; neighbours: Neighbours | null; types: Set<string>; evidence: Set<string>; repos: Set<string>; tests: boolean;
  fileIdx: number; pick: (k: string) => void; mode: Mode | null; setMode: (m: Mode) => void; colour: Colour; setColour: (c: Colour) => void; all: boolean; setAll: (b: boolean) => void;
  to: string; via: string; alt: string; exp: Set<string>; flow: string; set: (next: Record<string, string>) => void;
}) {
  const scope = useScope();
  const byFile = useMemo(() => (cg ? symbolsByFile(cg) : null), [cg]);
  const at = cgIndex?.get(sel.symbol);
  const cap = all ? 400 : CAP;
  const levels: CanvasModel | null = useMemo(() => {
    if (sel.level === "file" || sel.level === "symbol") return cg && byFile ? levelsOfSymbols(cg, byFile, sel, at, fileIdx, types, evidence, cap) : null;
    return levelsOfFiles(ix, sel, types, evidence, repos, tests, cap);
  }, [ix, sel, cg, byFile, at, fileIdx, types, evidence, repos, tests, cap]);
  const focus: CanvasModel | null = useMemo(() => {
    if (!neighbours || sel.level === "all") return null;
    const centre = { key: selected, label: labelOf(selected), sub: contextOf(selected), files: filesOfKey(ix, cg, cgIndex ?? null, selected) };
    return focusModel(centre, neighbours, k => filesOfKey(ix, cg, cgIndex ?? null, k), contextOf, FOCUS_CAP);
  }, [neighbours, selected, ix, cg, cgIndex, at]);
  const filesOf = (k: string) => filesOfKey(ix, cg, cgIndex ?? null, k);
  // Expand from a point: a Focus box's own neighbours, one column further out.
  const nbOf = (key: string): Neighbours | null => {
    const s = parseSel(key);
    if (s.level === "symbol") { const i = cgIndex?.get(key); return cg && i !== undefined ? symbolNeighbours(cg, i, types, evidence) : null; }
    const n = neighboursAt(ix, s, types, evidence, repos);
    if (tests) return n;
    const keep = (l: NLink) => { const p = parseSel(l.key); return p.level !== "file" || !isTestPath(p.path); };
    return { out: n.out.filter(keep), inc: n.inc.filter(keep) };
  };
  const focusOpen = useMemo(() => (focus ? expandFocus(focus, exp, nbOf, filesOf, contextOf) : null), [focus, exp, types, evidence, repos, tests, cg, cgIndex]);

  // From A to B: the few shortest paths at the selection's level (types for a type, members for a member).
  const [query, setQuery] = useState("");
  const isTypeSel = sel.level === "symbol" && !!cg && at !== undefined && isTypeAt(cg, at);
  const needGraph = !!to || query.trim().length >= 2;
  const tg = useMemo(() => {
    if (!needGraph || sel.level === "all") return null;
    if (sel.level === "symbol") return cg ? symbolGraph(cg, types, evidence, isTypeSel) : null;
    return groupGraph(ix, sel.level, types, evidence, repos, f => tests || !isTestPath(ix.g.files[f][1]));
  }, [needGraph, sel.level, cg, types, evidence, isTypeSel, ix, repos, tests]);
  // Waypoints (`via`, joined by |) make the path a walk: the shortest path for each leg, end to end. `alt` ends branch from the last waypoint.
  const waypoints = useMemo(() => via.split("|").filter(Boolean), [via]);
  const branches = useMemo(() => alt.split("|").filter(Boolean), [alt]);
  const trace = useMemo(() => {
    if (!to || !tg) return null;
    const ids = [selected, ...waypoints, to].map(k => tg.at.get(k));
    const none = { model: null, reversed: false, steps: 0, count: 0, all: [] as number[][], failed: "" };
    if (ids.some(i => i === undefined)) return none;
    const leg = (a: number, b: number) => shortestPaths(tg, a, b, 1)[0];
    if (!waypoints.length && !branches.length) {
      let paths = shortestPaths(tg, ids[0]!, ids[1]!), reversed = false;
      if (!paths.length) { paths = shortestPaths(tg, ids[1]!, ids[0]!); reversed = paths.length > 0; }
      return { model: paths.length ? pathModel(tg, paths, contextOf, filesOf) : null, reversed, steps: (paths[0]?.length ?? 1) - 1, count: paths.length, all: paths, failed: "" };
    }
    let walk: number[] = [ids[0]!];
    for (let k = 1; k < ids.length; k++) {
      const p = leg(ids[k - 1]!, ids[k]!);
      if (!p) return { ...none, failed: `No path from ${labelOf([selected, ...waypoints][k - 1])} to ${labelOf([...waypoints, to][k - 1])}, a stop on this flow, with these layers.` };
      walk = [...walk, ...p.slice(1)];
    }
    const all = [walk];
    const base = [selected, ...waypoints][waypoints.length];            // a branch with no start of its own leaves from the last stop
    for (const b of branches) {
      const stops = b.includes("~") ? b.split("~") : [base, b];          // "A~B~C": from A (a stop on the walk, or a start of its own) to B, then to C
      const ids2 = stops.map(k => tg.at.get(k));
      if (ids2.some(i => i === undefined)) continue;
      const at0 = walk.indexOf(ids2[0]!);
      let cur: number[] | null = at0 >= 0 ? walk.slice(0, at0 + 1) : [ids2[0]!];
      for (let k = 1; k < ids2.length && cur; k++) { const p = leg(ids2[k - 1]!, ids2[k]!); cur = p ? [...cur, ...p.slice(1)] : null; }
      if (cur) all.push(cur);
    }
    return { model: pathModel(tg, all, contextOf, filesOf), reversed: false, steps: walk.length - 1, count: all.length, all, failed: "" };
  }, [to, tg, selected, waypoints, branches]);
  // Where each step of the first path happens in the source: members only (a type-level step stands for many calls).
  const [repoList, setRepoList] = useState<Repo[]>([]);
  useEffect(() => { if (to && !repoList.length) loadRepos().then(setRepoList).catch(() => undefined); }, [to]);
  const sites = useMemo(() => {
    if (!to || !tg || !cg || isTypeSel || sel.level !== "symbol" || !trace || !trace.all.length || trace.all[0].length < 2) return [];
    const VERB: Record<string, string> = { CALLS: "calls", DISPATCHES_TO: "is overridden by", EXTENDS: "extends", IMPLEMENTS: "implements", ACCEPTS: "accepts", RETURNS: "returns", FIELD_OF: "holds" };
    const where = (i: number, line: number) => {
      const [r, path] = ix.g.files[cg.file[i]] ?? [], repo = repoList.find(x => x.name === ix.g.repos[r]);
      return line > 0 && path ? { text: `${path.split("/").pop()}:${line}`, href: repo ? githubBlob(repo, path, line) : undefined } : null;
    };
    const steps: [number, number][] = [], seen = new Set<string>();
    for (const p of trace.all.slice(0, waypoints.length || branches.length ? undefined : 1)) p.slice(1).forEach((b, k) => { const id = `${p[k]},${b}`; if (!seen.has(id)) { seen.add(id); steps.push([p[k], b]); } });
    return steps.map(([a, b]) => {
      const link = tg.out.get(a)?.get(b), type = link ? [...link.types.keys()][0] : "";
      const dispatch = type === "DISPATCHES_TO";
      return { a, b, verb: VERB[type] ?? "uses", at: link?.site ? where(a, link.site) : dispatch ? where(b, cg.line[b]) : where(a, cg.line[a]), callSite: !!link?.site };
    });
  }, [to, tg, cg, trace, isTypeSel, sel.level, repoList, ix, waypoints, branches]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!tg || q.length < 2) return [];
    const hits = tg.keys.filter(k => k !== selected && tg.at.has(k) && labelOf(k).toLowerCase().includes(q));
    return hits.sort((x, y) => Number(!labelOf(x).toLowerCase().startsWith(q)) - Number(!labelOf(y).toLowerCase().startsWith(q)) || labelOf(x).length - labelOf(y).length).slice(0, 8);
  }, [tg, query, selected]);
  const theFlow = FLOWS.find(f => f.id === flow && f.from === selected && f.to === to && (f.via ?? []).join("|") === via && (f.alt ?? []).join("|") === alt);

  // Levels when the selection has something inside it to show, otherwise Focus; the address can ask for either. A path wins over both.
  const want: Mode = mode ?? (levels && levels.nodes.length > 1 ? "levels" : "focus");
  const base = want === "levels" ? levels ?? focusOpen : focusOpen ?? levels;
  const used: Mode = base === levels ? "levels" : "focus";
  const shown = to ? trace?.model ?? null : base;
  // On a path, a box becomes the new start only when a path from it still reaches the next stop; otherwise a click just marks it.
  const stuck = useMemo(() => {
    const out = new Set<string>();
    if (!to || !tg || !shown) return out;
    const goal = tg.at.get(waypoints[0] ?? to);
    for (const n of shown.nodes) {
      const id = tg.at.get(n.key);
      if (id === undefined || goal === undefined || id === goal) { out.add(n.key); continue; }
      const ok = shortestPaths(tg, id, goal, 1).length > 0 || (!waypoints.length && !branches.length && shortestPaths(tg, goal, id, 1).length > 0);
      if (!ok) out.add(n.key);
    }
    return out;
  }, [to, tg, shown, waypoints, branches]);
  const byGen = !!shown?.note?.startsWith("Repositories are placed by generation");

  const [activity, setActivity] = useState<FileActivity | null>(null);
  const [authors, setAuthors] = useState<{ files: FileAuthors; display: Map<string, string> } | null>(null);
  useEffect(() => { if (colour === "churn" && !activity) loadFileActivity().then(setActivity).catch(() => undefined); }, [colour]);
  useEffect(() => {
    if (colour !== "owner" || authors) return;
    Promise.all([loadFileAuthors(), loadContributorAliases()]).then(([files, aliases]) => {
      const display = new Map<string, string>();
      for (const p of aliases.people) for (const n of [p.display, ...p.names]) display.set(n.toLowerCase(), p.display);
      setAuthors({ files, display });
    }).catch(() => undefined);
  }, [colour]);

  const paint = useMemo(() => {
    if (!shown) return null;
    const g = ix.g, nodes = shown.nodes;
    const fileRow = (f: number) => [g.repos[g.files[f][0]], g.files[f][1]] as const;
    if (colour === "folder") {
      let keys = nodes.map(n => folderOf(n.key));
      const order = [...new Set(keys)];
      const repoOf = (k: string) => (parseSel(k).level === "all" ? "" : (parseSel(k) as { repo: string }).repo);
      const manyRepos = new Set(nodes.map(n => repoOf(n.key))).size > 1;
      // Several repositories: one colour each, the same as on the Graph. Inside one repository: each folder takes the next palette colour, in order, so two never share one.
      const repoFill = (r: string) => tint(REPO_COLOR[r] ?? OTHER_REPO_COLOR, 0.3);
      const col = (k: string) => PALETTE[order.indexOf(k) % PALETTE.length];
      if (new Set(keys).size === 1) {                                         // all in one folder: members by kind, anything else each its own colour
        if (nodes.every(n => parseSel(n.key).level === "symbol")) {
          const kinds = [...new Set(nodes.map(n => n.sub))];
          return { fills: nodes.map(n => PALETTE[kinds.indexOf(n.sub) % PALETTE.length]), legend: kinds.map((k, i) => ({ swatch: PALETTE[i % PALETTE.length], text: k })), note: "All in one folder, so coloured by kind." };
        }
        return { fills: nodes.map(n => PALETTE[hash(n.key) % PALETTE.length]), legend: [], note: "All in one folder, so each box has its own colour." };
      }
      if (manyRepos) { const rs = [...new Set(nodes.map(n => repoOf(n.key)))].sort((a, b) => (GENERATION[a] ?? 2) - (GENERATION[b] ?? 2) || a.localeCompare(b)); return { fills: nodes.map(n => repoFill(repoOf(n.key))), legend: rs.map(r => ({ swatch: repoFill(r), text: r })), note: "Each repository has the colour it has on the Graph." }; }
      return { fills: keys.map(col), legend: order.slice(0, 10).map(k => ({ swatch: col(k), text: parseSel(k).level === "all" ? k : labelOf(k) })), note: order.length > 10 ? `and ${order.length - 10} more; colours repeat.` : "" };
    }
    if (colour === "churn" || colour === "blast") {
      if (colour === "churn" && !activity) return { fills: nodes.map(() => NONE), legend: [], note: "Loading the file history…" };
      const vals = colour === "churn" ? nodes.map(n => n.files.reduce((s, f) => { const [r, p] = fileRow(f); return s + (activity![r]?.[p]?.[2] ?? 0); }, 0)) : blastSizes(ix, nodes, evidence);
      const max = Math.max(1, ...vals), r = colour === "churn" ? CHURN : BLAST;
      const fills = vals.map(v => r(Math.log1p(v) / Math.log1p(max)));
      return { fills, legend: [{ swatch: r(0), text: "none" }, { swatch: r(0.5), text: "some" }, { swatch: r(1), text: `most (${max})` }],
        note: colour === "churn" ? "Commits that changed the files, on their current paths." : "Files that depend on it, directly or through others." };
    }
    if (colour === "layer") {
      const by = nodes.map(() => new Map<string, number>());
      for (const e of shown.edges) for (const v of [e.s, e.t]) for (const [t, c] of e.types) by[v].set(t, (by[v].get(t) ?? 0) + c);
      return { fills: by.map(m => (m.size ? PASTEL_LAYER[layerOf(dominant(m))] : NONE)), legend: LAYERS.map(l => ({ swatch: PASTEL_LAYER[l.id], text: l.label })), note: "Each box takes the layer most of its links here are in." };
    }
    if (!authors) return { fills: nodes.map(() => NONE), legend: [], note: "Loading who changed the files…" };
    const mine = new Set((scope?.names ?? []).map(n => n.toLowerCase()));
    const tops = nodes.map(n => {
      const sum = new Map<string, number>();
      let me = false;
      for (const f of n.files) { const [r, p] = fileRow(f); for (const [who, c] of authors.files[r]?.[p] ?? []) { if (isBot(who)) continue; if (mine.has(who.toLowerCase())) me = true; const name = authors.display.get(who.toLowerCase()) ?? who; sum.set(name, (sum.get(name) ?? 0) + c); } }
      return { top: [...sum].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "", me };
    });
    const count = new Map<string, number>();
    for (const t of tops) if (t.top) count.set(t.top, (count.get(t.top) ?? 0) + 1);
    const ranked = [...count].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, PALETTE.length);
    const col = (n: string) => (ranked.includes(n) ? PALETTE[ranked.indexOf(n)] : NONE);
    return { fills: tops.map(t => col(t.top)), rings: scope ? tops.map(t => t.me) : undefined,
      legend: ranked.map(n => ({ swatch: col(n), text: n })), note: `Each box takes the person with the most commits to its files.${scope ? ` A purple ring marks the boxes ${scope.display} changed.` : ""}` };
  }, [shown, colour, activity, authors, evidence, ix, scope]);

  const radios = <T extends string>(name: string, legend: string, opts: readonly (readonly [T, string])[], cur: T, set: (v: T) => void) => (
    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1"><legend className="sr-only">{legend}</legend><span className="text-slate-600">{legend}:</span>
      {opts.map(([id, label]) => <label key={id} className="inline-flex items-center gap-1"><input type="radio" name={name} checked={cur === id} onChange={() => set(id)} />{label}</label>)}</fieldset>
  );
  return (
    <section aria-label="Diagram" className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        {radios("cmode", "Mode", MODES, used, setMode)}
        {radios("ccolour", "Colour", COLOURS, colour, setColour)}
      </div>
      <div className="flex flex-wrap items-start gap-x-5 gap-y-2 text-sm">
        <div className="relative">
          <label className="inline-flex items-center gap-1"><span className="text-slate-600">Path to:</span>
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} disabled={sel.level === "all"} placeholder={sel.level === "all" ? "pick something first" : `another ${sel.level === "pkg" ? "package" : sel.level === "symbol" ? (isTypeSel ? "type" : "member") : sel.level === "repo" ? "repository" : sel.level}`}
              className="w-60 max-w-full rounded border border-slate-400 px-2 py-0.5" aria-describedby="cc-path-help" /></label>
          <span id="cc-path-help" className="sr-only">Type two or more letters, then pick a result to draw the shortest paths from the selection to it.</span>
          {matches.length > 0 && (
            <ul aria-label="Path targets" className="absolute z-10 mt-1 w-80 rounded border border-slate-400 bg-white shadow-lg text-sm">
              {matches.map(k => <li key={k}><button type="button" className="w-full text-left px-2 py-1 hover:bg-indigo-50" onClick={() => { setQuery(""); set({ to: k, via: "", alt: "", flow: "" }); }}>
                <span className="text-indigo-700 break-all">{labelOf(k)}</span> <span className="text-xs text-slate-500 break-all">{contextOf(k)}</span></button></li>)}
            </ul>
          )}
        </div>
        <FlowMenu current={theFlow} pick={f => set({ sel: f.from, to: f.to, via: (f.via ?? []).join("|"), alt: (f.alt ?? []).join("|"), flow: f.id, exp: "" })} />
      </div>
      {to && (
        <div className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-sm [overflow-wrap:anywhere]" role="status">
          <p>
            {!tg ? "Working out the paths…" : !trace?.model ? (trace?.failed || `No path from ${labelOf(selected)} to ${labelOf(to)} with these layers, either way.`)
              : waypoints.length || branches.length ? `From ${labelOf(selected)} to ${labelOf(to)}, through ${waypoints.map(labelOf).join(", ") || "no other stop"}${trace.count > 1 ? `, with ${trace.count - 1} ${trace.count === 2 ? "branch" : "branches"}` : ""}: ${trace.steps} ${trace.steps === 1 ? "step" : "steps"}.`
              : `${trace.reversed ? `Nothing leads from ${labelOf(selected)} to ${labelOf(to)}, but ${labelOf(to)} leads to ${labelOf(selected)}: ` : `From ${labelOf(selected)} to ${labelOf(to)}: `}${trace.count === 1 ? "the shortest path" : `the ${trace.count} shortest paths`}, ${trace.steps} ${trace.steps === 1 ? "step" : "steps"}.`}
            {" "}<button type="button" className="text-indigo-700 hover:underline" onClick={() => set({ to: "", via: "", alt: "", flow: "" })}>Clear the path</button>
          </p>
        </div>
      )}
      {!shown ? (to ? null : <p className="text-sm text-slate-600">{(sel.level === "symbol" || sel.level === "file") && !cg ? "Waiting for the code graph." : "Nothing to draw here."}</p>) : (<>
        <p className="text-xs text-slate-600">
          {to ? "Each column is one step along \"depends on\" links; a click on a box makes it the start." : used === "levels" ? `Inside the selection: a click opens a box, the breadcrumbs go back up. ${byGen ? "Dashed links point back and are part of a cycle." : "Links run left to right, from what uses to what is used; dashed links point back and are part of a cycle."}` : "The selection in the centre: what depends on it on the left, what it depends on on the right. A click moves the centre; the round button beside a box shows its own neighbours, a step further out."}
          {!to && want !== used && ` ${want === "levels" ? "Levels has nothing inside this selection, so Focus is shown." : "Focus has no links here, so Levels is shown."}`}
          {shown.note && ` ${shown.note}`}
        </p>
        <CodeCanvas touched={touched} model={shown} fills={paint?.fills ?? []} rings={paint && "rings" in paint ? paint.rings : undefined} selected={selected} pick={pick} stuck={to ? stuck : undefined} label={`${to ? "Path" : used === "levels" ? "Levels" : "Focus"} diagram for ${labelOf(selected)}`}
          expand={!to && used === "focus" ? { open: k => exp.has(k), toggle: k => { const n = new Set(exp); n.has(k) ? n.delete(k) : n.add(k); set({ exp: [...n].join("|") }); } } : undefined} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700" aria-label="Legend" role="group">
          {paint?.legend.map(l => <span key={l.text} className="inline-flex items-center gap-1"><span aria-hidden="true" className="inline-block h-3 w-4 rounded-sm border border-slate-500" style={{ background: l.swatch }} />{l.text}</span>)}
          {paint?.note && <span className="text-slate-600">{paint.note}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
          <span className="text-slate-600">Links:</span>
          {LAYERS.map(l => <span key={l.id} className="inline-flex items-center gap-1"><span aria-hidden="true" className="inline-block h-0.5 w-5" style={{ background: LAYER_COLOUR[l.id] }} />{l.label}</span>)}
          <span>Each layer has its own line between two boxes; thicker means more links. The arrow points at the box that is used. A dashed line points back, against the usual direction, and means the two are part of a cycle.</span>
          {!to && shown.hidden > 0 && <span>{shown.hidden} {used === "levels" ? "smaller items" : "more neighbours"} not drawn{used === "levels" && <> - <button type="button" className="text-indigo-600 hover:underline" onClick={() => setAll(true)}>draw all</button></>}; the lists below have them all.</span>}
          {all && used === "levels" && <button type="button" className="text-indigo-600 hover:underline" onClick={() => setAll(false)}>Draw only the busiest {CAP}</button>}
        </div>
      </>)}
      {to && (theFlow || sites.length > 0) && (
        <section aria-label="About this path" className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-sm space-y-1">
          {theFlow && <p><strong>{theFlow.title}.</strong> {theFlow.text}</p>}
          {sites.length > 0 && (
            <ol aria-label="Where each step happens" className="list-decimal pl-5 space-y-0.5 [overflow-wrap:anywhere]">
              {sites.map(x => (
                <li key={`${x.a}-${x.b}`}>
                  {labelOf(tg!.keys[x.a])} {x.verb} {labelOf(tg!.keys[x.b])}
                  {x.at && <>{" "}({x.callSite ? "call at " : "declared at "}{x.at.href ? <a className="text-indigo-700 hover:underline" href={x.at.href} target="_blank" rel="noreferrer">{x.at.text}</a> : x.at.text})</>}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </section>
  );
}

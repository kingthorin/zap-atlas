import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AuthorMonths, FileActivity, FileGraph, ModuleGraph, loadAuthorModules, loadFileActivity, loadFileGraph, loadModuleActivity, loadModuleGraph } from "../lib/data";
import { isBot } from "./sweep";
import { Loading, ErrorBox } from "./ui";
import { qv } from "../lib/routes";
import { degrees, fileCycles, isTestPath as isTestFile, nameOf } from "../lib/file-graph";

const isTestPath = (p: string) => /\/src\/(test|integrationTest)\//.test(p) || /\/test\//.test(p);
/** Files with symbols that no other file links to (resolved links only), outside test code, grouped by module and ranked by how many there are. */
function unreferenced(g: FileGraph) {
  const { inc } = degrees(g), by = new Map<number, number[]>(), total = new Map<number, number>();
  g.files.forEach(([, p, symbols, mod], i) => {
    if (mod < 0 || symbols === 0 || isTestPath(p) || !p.endsWith(".java")) return;
    total.set(mod, (total.get(mod) ?? 0) + 1);
    if (inc[i] === 0) by.set(mod, [...(by.get(mod) ?? []), i]);
  });
  return [...by.entries()].map(([mod, files]) => ({ mod: g.modules[mod], files, of: total.get(mod)! })).sort((a, b) => b.files.length - a.files.length || a.mod.localeCompare(b.mod));
}

const OWNER_YEARS = 3, OWNER_MIN = 10, OWNER_SHARE = 0.8, TOP = 10;
const name = (id: string) => (id.startsWith("module:zaproxy:") ? `${id.split(":").slice(2).join(":")} (core)` : id.split(":").slice(2).join(":").replace(/^addOns\//, ""));
const graphLink = (id: string) => `/graph?sel=${qv(id)}`;

/** Strongly connected groups of size 2 or more among the add-on dependency edges (Tarjan). */
function cycles(g: ModuleGraph): string[][] {
  const adj = new Map<number, number[]>();
  for (const [s, t, type] of g.edges) if (type === "DEPENDS_ON") adj.set(s, [...(adj.get(s) ?? []), t]);
  let counter = 0;
  const index = new Map<number, number>(), low = new Map<number, number>(), on = new Set<number>(), stack: number[] = [], out: string[][] = [];
  const visit = (v: number) => {
    index.set(v, counter); low.set(v, counter++); stack.push(v); on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const group: number[] = [];
      for (let w = -1; w !== v;) { w = stack.pop()!; on.delete(w); group.push(w); }
      if (group.length > 1) out.push(group.map(i => g.nodes[i]).sort());
    }
  };
  for (const v of adj.keys()) if (!index.has(v)) visit(v);
  return out;
}

const fileLink = (g: FileGraph, i: number) => `/files?repo=${qv(g.repos[g.files[i][0]])}&path=${qv(g.files[i][1])}`;
/** Hotspots (busy files many others depend on) and groups of files that depend on each other, both outside test code. */
function fileFindings(g: FileGraph, activity: FileActivity) {
  const { inc } = degrees(g);
  const hot = g.files.map(([r, p], i) => ({ i, commits: activity[g.repos[r]]?.[p]?.[2] ?? 0, dependents: inc[i] }))
    .filter(h => h.commits >= 5 && h.dependents >= 3 && !isTestFile(g.files[h.i][1]))
    .map(h => ({ ...h, score: h.commits * h.dependents })).sort((a, b) => b.score - a.score).slice(0, 15);
  const groups = fileCycles(g, i => !isTestFile(g.files[i][1])).map(files => ({ files, modules: new Set(files.map(i => g.files[i][3])).size }));
  return { hot, groups };
}

/**
 * Findings drawn from the data already in the dataset: dependency cycles between add-ons, the modules most others lean on, and modules
 * where one person made nearly all recent commits. Each finding opens the Graph on that module; these are things to look at, not verdicts.
 */
export default function Diagnosis() {
  const [data, setData] = useState<{ activity: FileActivity; files: FileGraph; graph: ModuleGraph; authors: AuthorMonths[]; years: number[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    (async () => {
      const [graph, act, files, activity] = await Promise.all([loadModuleGraph(), loadModuleActivity(), loadFileGraph(), loadFileActivity()]);
      const last = Math.max(...Object.values(act).map(a => +a.last.slice(0, 4)));
      const years = Array.from({ length: OWNER_YEARS }, (_, i) => last - i);
      setData({ activity, files, graph, authors: await Promise.all(years.map(loadAuthorModules)), years });
    })().catch(e => setError(e.message));
  }, []);
  const view = useMemo(() => {
    if (!data) return null;
    const { graph, authors } = data;
    const dependents = new Map<string, number>(), optionally = new Map<string, number>(), hardOut = new Set<string>(), optOut = new Map<string, number>(), linked = new Map<string, Set<string>>();
    for (const [s, t, type] of graph.edges) {
      if (type === "DEPENDS_ON") dependents.set(graph.nodes[t], (dependents.get(graph.nodes[t]) ?? 0) + 1);
      if (type === "DEPENDS_ON") hardOut.add(graph.nodes[s]);
      if (type === "OPTIONAL_DEPENDS_ON") { optionally.set(graph.nodes[t], (optionally.get(graph.nodes[t]) ?? 0) + 1); optOut.set(graph.nodes[s], (optOut.get(graph.nodes[s]) ?? 0) + 1); }
      if (type !== "DEPENDS_ON" && type !== "OPTIONAL_DEPENDS_ON" && s !== t) {
        (linked.get(graph.nodes[s]) ?? linked.set(graph.nodes[s], new Set()).get(graph.nodes[s])!).add(graph.nodes[t]);
        (linked.get(graph.nodes[t]) ?? linked.set(graph.nodes[t], new Set()).get(graph.nodes[t])!).add(graph.nodes[s]);
      }
    }
    const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP);
    const perModule = new Map<string, Map<string, number>>();
    for (const year of authors) for (const rows of Object.values(year)) for (const [who, mod, n] of rows) {
      if (isBot(who)) continue;
      const m = perModule.get(mod) ?? new Map<string, number>();
      m.set(who, (m.get(who) ?? 0) + n); perModule.set(mod, m);
    }
    const owners = [...perModule.entries()].map(([mod, m]) => {
      const total = [...m.values()].reduce((a, b) => a + b, 0), [who, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
      return { mod, who, n, total, share: n / total, people: m.size };
    }).filter(o => o.total >= OWNER_MIN && o.share >= OWNER_SHARE).sort((a, b) => b.total - a.total || a.mod.localeCompare(b.mod));
    const byCount = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const onlyOptionalIn = byCount(new Map([...optionally].filter(([id]) => !dependents.has(id)))), onlyOptionalOut = byCount(new Map([...optOut].filter(([id]) => !hardOut.has(id))));
    return { onlyOptionalIn, onlyOptionalOut, cycles: cycles(graph), leaned: top(dependents), optionally, connected: top(new Map([...linked].map(([k, v]) => [k, v.size]))), owners, loose: unreferenced(data.files), ...fileFindings(data.files, data.activity) };
  }, [data]);
  if (error) return <ErrorBox message={error} />;
  if (!view || !data) return <Loading />;
  const list = (rows: [string, number][], unit: string, extra?: Map<string, number>) => (
    <ol className="text-sm divide-y divide-slate-100">
      {rows.map(([id, n]) => <li key={id} className="py-0.5 flex justify-between gap-3"><Link className="text-indigo-600 hover:underline" to={graphLink(id)}>{name(id)}</Link><span className="tabular-nums text-slate-600">{n} {unit}{extra?.get(id) ? ` (+${extra.get(id)} optional)` : ""}</span></li>)}
    </ol>
  );
  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-600">
        Findings from the module graph and recent commits. Each opens the Graph on that module. They are places to look, not verdicts: a module many others lean on is
        meant to be central, and one person owning a small add-on is normal.
      </p>
      <section className="space-y-1">
        <h2 className="text-lg font-semibold">Dependency cycles between add-ons</h2>
        {view.cycles.length === 0 ? <p className="text-sm text-slate-600">None found: no add-on depends, directly or through others, on something that depends on it.</p> : (
          <ul className="text-sm list-disc pl-5">{view.cycles.map(c => <li key={c.join()}>{c.map((id, i) => <span key={id}>{i ? ", " : ""}<Link className="text-indigo-600 hover:underline" to={graphLink(id)}>{name(id)}</Link></span>)}</li>)}</ul>
        )}
      </section>
      <div className="grid gap-5 md:grid-cols-2">
        <section className="space-y-1">
          <h2 className="text-lg font-semibold">Most depended on</h2>
          <p className="text-xs text-slate-600">Modules the most add-ons declare a dependency on; add-ons that use it only through an extension are shown separately. A change here can reach all of them.</p>
          {list(view.leaned, "dependents", view.optionally)}
        </section>
        <section className="space-y-1">
          <h2 className="text-lg font-semibold">Most connected</h2>
          <p className="text-xs text-slate-600">Modules linked by code (calls, imports, inheritance) to the most other modules.</p>
          {list(view.connected, "modules")}
        </section>
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <section className="space-y-1">
          <h2 className="text-lg font-semibold">Only optionally depended on</h2>
          <p className="text-xs text-slate-600">Add-ons that others use only through an extension, so no add-on needs them to load.</p>
          {view.onlyOptionalIn.length === 0 ? <p className="text-sm text-slate-600">None.</p> : list(view.onlyOptionalIn, "optional dependents")}
        </section>
        <section className="space-y-1">
          <h2 className="text-lg font-semibold">Only optional dependencies</h2>
          <p className="text-xs text-slate-600">Add-ons whose own dependencies on other add-ons are all optional (they always need core).</p>
          {view.onlyOptionalOut.length === 0 ? <p className="text-sm text-slate-600">None.</p> : list(view.onlyOptionalOut, "optional dependencies")}
        </section>
      </div>
      <section className="space-y-1">
        <h2 className="text-lg font-semibold">Mostly one person</h2>
        <p className="text-xs text-slate-600">
          Modules where one person made at least {OWNER_SHARE * 100}% of the commits in {data.years[data.years.length - 1]} to {data.years[0]}, with at least {OWNER_MIN} commits (bots left out; names as in the commits, aliases not merged).
        </p>
        {view.owners.length === 0 ? <p className="text-sm text-slate-600">None.</p> : (
          <ol className="text-sm divide-y divide-slate-100">
            {view.owners.map(o => (
              <li key={o.mod} className="py-0.5 flex flex-wrap justify-between gap-x-3">
                <Link className="text-indigo-600 hover:underline" to={graphLink(o.mod)}>{name(o.mod)}</Link>
                <span className="text-slate-600">{o.who}: {o.n} of {o.total} commits ({Math.round(o.share * 100)}%)</span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section className="space-y-1">
        <h2 className="text-lg font-semibold">Hotspots</h2>
        <p className="text-xs text-slate-600">
          Files that change often and that many other files depend on, ranked by commits times dependent files (at least 5 commits and 3 dependents; test code left out). Commits are over the whole
          history, on the file's current path. Each opens the Files explorer, where its blast radius is shown.
        </p>
        <ol className="text-sm divide-y divide-slate-100">
          {view.hot.map(h => (
            <li key={h.i} className="py-0.5 flex flex-wrap justify-between gap-x-3">
              <Link className="text-indigo-600 hover:underline break-all" to={fileLink(data.files, h.i)}>{nameOf(data.files.files[h.i][1])} <span className="text-xs text-slate-500">({data.files.repos[data.files.files[h.i][0]]})</span></Link>
              <span className="text-slate-600 tabular-nums">{h.commits} commits, {h.dependents} dependents</span>
            </li>
          ))}
        </ol>
      </section>
      <section className="space-y-1">
        <h2 className="text-lg font-semibold">Files that depend on each other</h2>
        <p className="text-xs text-slate-600">
          Groups of files that reach each other through calls, imports, inheritance, or API use, outside test code, largest first. Two files in one package referring to each other is common;
          a large group is a tangle where a change can travel in a circle.
        </p>
        {view.groups.length === 0 ? <p className="text-sm text-slate-600">None.</p> : (
          <ol className="text-sm divide-y divide-slate-100">
            {view.groups.slice(0, TOP).map((c, n) => (
              <li key={n} className="py-0.5">
                <details>
                  <summary className="cursor-pointer flex justify-between gap-3"><span className="text-indigo-600">{c.files.length} files, {c.modules} {c.modules === 1 ? "module" : "modules"}</span><span className="text-slate-600 text-xs break-all">{nameOf(data.files.files[c.files[0]][1])}{c.files.length > 1 ? " and others" : ""}</span></summary>
                  <ul className="pl-4 py-1 font-mono text-xs space-y-0.5">
                    {c.files.slice(0, 100).map(i => <li key={i}><Link className="text-indigo-600 hover:underline break-all" to={fileLink(data.files, i)}>{data.files.files[i][1]}</Link></li>)}
                    {c.files.length > 100 && <li className="font-sans text-slate-500">and {c.files.length - 100} more</li>}
                  </ul>
                </details>
              </li>
            ))}
          </ol>
        )}
        {view.groups.length > TOP && <p className="text-xs text-slate-600">The {view.groups.length - TOP} smaller groups are left out.</p>}
      </section>
      <section className="space-y-1">
        <h2 className="text-lg font-semibold">Files nothing refers to</h2>
        <p className="text-xs text-slate-600">
          Java files outside test code that no other file calls, imports, extends, or implements, by module. These are candidates only: extensions, scripts, and anything loaded by name or
          through a manifest look unused to a static scan. Each file opens its page.
        </p>
        <ol className="text-sm divide-y divide-slate-100">
          {view.loose.slice(0, TOP).map(m => (
            <li key={m.mod} className="py-0.5">
              <details>
                <summary className="cursor-pointer flex justify-between gap-3"><span className="text-indigo-600">{name(m.mod)}</span><span className="tabular-nums text-slate-600">{m.files.length} of {m.of} files</span></summary>
                <ul className="pl-4 py-1 font-mono text-xs space-y-0.5">
                  {m.files.map(i => <li key={i}><Link className="text-indigo-600 hover:underline break-all" to={`/file?repo=${qv(data.files.repos[data.files.files[i][0]])}&path=${qv(data.files.files[i][1])}`}>{nameOf(data.files.files[i][1])}</Link></li>)}
                </ul>
              </details>
            </li>
          ))}
        </ol>
      </section>
      <p className="text-sm text-slate-600">Add-ons with code changes but no help changes are on the <Link className="text-indigo-600 hover:underline" to="/source?tab=drift">Code and docs</Link> tab.</p>
    </div>
  );
}

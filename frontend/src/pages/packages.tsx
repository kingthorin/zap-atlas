import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AuthorsBox from "../components/authors-box";
import ScopeNote from "../components/scope-note";
import { Loading, ErrorBox } from "../components/ui";
import { FileGraph, loadFileGraph } from "../lib/data";
import { PackageGraph, nameOf, packageGraph } from "../lib/file-graph";
import { qv } from "../lib/routes";
import { useScope } from "../lib/scope";

const MATRIX_MAX = 40;
const modName = (g: FileGraph, m: number) => (m < 0 ? "no module" : g.modules[m].split(":").slice(1).join(": "));

type Node = { kids: Map<string, Node>; pkgs: number[]; files: number };
const newNode = (): Node => ({ kids: new Map(), pkgs: [], files: 0 });

/** One dotted-name segment of the package tree; opened on demand. A segment that is itself a package can be picked. */
function Seg({ name, node, prefix, pick, selected, pk, open }: { name: string; node: Node; prefix: string; pick: (id: number) => void; selected: number; pk: PackageGraph; open: string }) {
  const [on, setOn] = useState(open === prefix || open.startsWith(`${prefix}.`));
  useEffect(() => { if (open === prefix || open.startsWith(`${prefix}.`)) setOn(true); }, [open, prefix]);
  return (
    <li>
      <span className="flex items-start gap-1 w-full">
        <button type="button" aria-expanded={on} aria-label={`${on ? "Collapse" : "Expand"} ${prefix}`} className="w-3 shrink-0 text-slate-400" onClick={() => setOn(o => !o)} disabled={node.kids.size === 0}>{node.kids.size ? (on ? "▾" : "▸") : ""}</button>
        <span className="min-w-0 break-all">
          {node.pkgs.length === 0 ? <button type="button" className="text-slate-700 hover:underline text-left" onClick={() => setOn(o => !o)}>{name}</button>
            : node.pkgs.map(id => <button key={id} type="button" className={`hover:underline text-left ${id === selected ? "font-bold text-indigo-700" : "text-indigo-600"}`} onClick={() => pick(id)}>{name}</button>)}
          <span className="text-xs text-slate-500"> {node.files}</span>
        </span>
      </span>
      {on && node.kids.size > 0 && (
        <ul className="ml-3 border-l border-slate-200 pl-2">
          {[...node.kids].sort((a, b) => a[0].localeCompare(b[0])).map(([n, k]) => <Seg key={n} name={n} node={k} prefix={`${prefix}.${n}`} pick={pick} selected={selected} pk={pk} open={open} />)}
        </ul>
      )}
    </li>
  );
}

/**
 * Java packages, read from the source paths: a tree to browse, one package's files and the packages it depends on and that depend on it, a package-to-package matrix inside one module,
 * and package names declared in more than one module. Built from `file_graph.json`; the same for everyone, so not split by person.
 */
export default function PackagesPage() {
  const [params, setParams] = useSearchParams();
  const scope = useScope();
  const [g, setG] = useState<FileGraph | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { loadFileGraph().then(setG).catch(e => setError(e.message)); }, []);
  const put = (next: Record<string, string>) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; });

  const pk = useMemo(() => (g ? packageGraph(g) : null), [g]);
  const moduleKey = params.get("module") ?? "";                       // "zap-extensions:addOns/commonlib"
  const modIdx = g ? g.modules.indexOf(`module:${moduleKey}`) : -1;
  const pkgName = params.get("pkg") ?? "";
  const selected = pk ? pk.pkgs.findIndex(p => p.name === pkgName && (modIdx < 0 || p.module === modIdx)) : -1;

  const modules = useMemo(() => (pk && g ? [...new Set(pk.pkgs.map(p => p.module))].filter(m => m >= 0).sort((a, b) => g.modules[a].localeCompare(g.modules[b])) : []), [pk, g]);
  const shown = useMemo(() => (pk ? pk.pkgs.filter(p => modIdx < 0 || p.module === modIdx) : []), [pk, modIdx]);
  const root = useMemo(() => {
    const r = newNode();
    for (const p of shown) {
      let n = r; r.files += p.files.length;
      for (const s of p.name.split(".")) { n = n.kids.get(s) ?? n.kids.set(s, newNode()).get(s)!; n.files += p.files.length; }
      n.pkgs.push(p.id);
    }
    return r;
  }, [shown]);
  const split = useMemo(() => {
    if (!pk) return [];
    const by = new Map<string, Set<number>>();
    for (const p of pk.pkgs) (by.get(p.name) ?? by.set(p.name, new Set()).get(p.name)!).add(p.module);
    return [...by].filter(([, m]) => m.size > 1).map(([name, m]) => ({ name, modules: [...m] })).sort((a, b) => b.modules.length - a.modules.length || a.name.localeCompare(b.name));
  }, [pk]);

  /** Packages of the chosen module, ordered so that the packages the others lean on come last: a link from an earlier to a later one is "downward", one the other way (orange) is against the layering. */
  const matrix = useMemo(() => {
    if (!pk || modIdx < 0) return null;
    const ps = shown.filter(p => p.files.length > 0), ids = new Set(ps.map(p => p.id));
    const out = (p: number) => [...(pk.links.get(p) ?? [])].filter(([q]) => ids.has(q) && q !== p);
    const inn = new Map<number, number>();
    for (const p of ps) for (const [q] of out(p.id)) inn.set(q, (inn.get(q) ?? 0) + 1);
    const score = (p: number) => (inn.get(p) ?? 0) - out(p).length;
    const order = ps.map(p => p.id).sort((a, b) => score(a) - score(b) || pk.pkgs[b].files.length - pk.pkgs[a].files.length).slice(0, MATRIX_MAX);
    const common = order.map(i => pk.pkgs[i].name.split(".")).reduce((a, b) => { let k = 0; while (k < a.length && k < b.length && a[k] === b[k]) k++; return a.slice(0, k); });
    const cut = common.length > 0 && order.length > 1 ? common.join(".").length + 1 : 0;
    let max = 1;
    for (const a of order) for (const [b, n] of pk.links.get(a) ?? []) if (ids.has(b)) max = Math.max(max, n);
    return { order, cut, max, cut_all: ps.length > MATRIX_MAX ? ps.length : 0 };
  }, [pk, shown, modIdx]);

  if (error) return <ErrorBox message={error} />;
  if (!g || !pk) return <Loading />;
  const sel = selected >= 0 ? pk.pkgs[selected] : null;
  const pick = (id: number) => { const p = pk.pkgs[id]; put({ pkg: p.name, module: p.module >= 0 ? g.modules[p.module].slice("module:".length) : moduleKey }); };
  const neighbours = (id: number, dir: "out" | "inc") => {
    const m = new Map<number, number>();
    if (dir === "out") for (const [q, n] of pk.links.get(id) ?? []) m.set(q, n);
    else for (const [a, row] of pk.links) { const n = row.get(id); if (n) m.set(a, n); }
    return [...m].sort((a, b) => b[1] - a[1] || pk.pkgs[a[0]].name.localeCompare(pk.pkgs[b[0]].name));
  };
  const pkgLabel = (id: number) => <>{pk.pkgs[id].name}{modIdx < 0 && <span className="text-xs text-slate-500"> ({modName(g, pk.pkgs[id].module).split("/").pop()})</span>}</>;
  const list = (title: string, dir: "out" | "inc") => {
    const rows = sel ? neighbours(sel.id, dir) : [];
    return (
      <section aria-label={title} className="space-y-1 min-w-0">
        <h3 className="font-semibold">{title} <span className="font-normal text-slate-500">({rows.length})</span></h3>
        {rows.length === 0 ? <p className="text-sm italic text-slate-500">No other package.</p> : (
          <ul className="text-sm font-mono break-all">
            {rows.slice(0, 40).map(([id, n]) => <li key={id} className="flex justify-between gap-2"><button type="button" className="text-indigo-600 hover:underline text-left" onClick={() => pick(id)}>{pkgLabel(id)}</button><span className="font-sans tabular-nums text-slate-600">{n}</span></li>)}
            {rows.length > 40 && <li className="font-sans text-slate-500">and {rows.length - 40} more</li>}
          </ul>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Packages</h1>
        <p className="text-sm text-slate-600">
          Java packages, read from the source folders (test code left out). Browse the tree, pick a package for its files and the packages it depends on and that depend on it (the number is how many
          files link), and choose a module to see its packages as a matrix. See also <Link className="text-indigo-600 hover:underline" to="/files">Files</Link>.
          {scope && <ScopeNote>Packages and their links are the same for everyone, so nothing here is split by person; the authors list shows everyone and marks this person.</ScopeNote>}
        </p>
      </div>
      <label className="text-sm">Module <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={moduleKey} onChange={e => put({ module: e.target.value, pkg: "" })}>
        <option value="">All modules ({modules.length})</option>
        {modules.map(m => <option key={m} value={g.modules[m].slice("module:".length)}>{modName(g, m)}</option>)}</select></label>
      <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)] items-start">
        <nav aria-label="Package tree" className="rounded-xl border border-slate-300 bg-white p-2 text-sm lg:max-h-[80vh] lg:overflow-y-auto">
          <ul>{[...root.kids].sort((a, b) => a[0].localeCompare(b[0])).map(([n, k]) => <Seg key={n} name={n} node={k} prefix={n} pick={pick} selected={selected} pk={pk} open={pkgName} />)}</ul>
        </nav>
        {!sel ? <p className="text-sm text-slate-600">Pick a package in the tree. The number after a name is the files in it and below it.</p> : (
          <section aria-label="Selected package" className="space-y-3 min-w-0">
            <div className="rounded-xl border-2 border-indigo-400 bg-white p-3 space-y-1">
              <h2 className="font-bold font-mono break-all">{sel.name}</h2>
              <p className="text-sm text-slate-600">{sel.files.length} files in <Link className="text-indigo-600 hover:underline" to={`/module/${g.modules[sel.module]?.split(":").slice(1).join("/") ?? ""}`}>{modName(g, sel.module)}</Link></p>
              <ul className="text-xs font-mono columns-1 md:columns-2">
                {sel.files.slice(0, 60).map(i => <li key={i}><Link className="text-indigo-600 hover:underline break-all" to={`/files?repo=${qv(g.repos[g.files[i][0]])}&path=${qv(g.files[i][1])}`}>{nameOf(g.files[i][1])}</Link></li>)}
              </ul>
              {sel.files.length > 60 && <p className="text-xs text-slate-500">and {sel.files.length - 60} more</p>}
            </div>
            <div className="grid gap-4 md:grid-cols-2">{list("Depends on", "out")}{list("Depended on by", "inc")}</div>
            <AuthorsBox repo={g.repos[g.files[sel.files[0]][0]]} paths={sel.files.map(i => g.files[i][1])} title="Who changed this package" />
          </section>
        )}
      </div>
      {matrix && modIdx >= 0 && (
        <section aria-label="Package matrix" className="space-y-1">
          <h2 className="text-lg font-semibold">Package matrix</h2>
          <p className="text-xs text-slate-600">
            A row depends on a column; the shade is the number of files that link. Packages are ordered so the ones others lean on come last, so links should fall to the right of the diagonal; orange cells run
            the other way and point at packages that reach back up.{matrix.cut_all > 0 && ` The ${MATRIX_MAX} of ${matrix.cut_all} packages that lean least on others are shown.`}
          </p>
          <div className="overflow-x-auto">
            <table className="text-xs border-collapse">
              <thead><tr><th />{matrix.order.map(c => <th key={c} className="font-normal font-mono align-bottom p-0.5" style={{ writingMode: "vertical-rl" }}>{pk.pkgs[c].name.slice(matrix.cut) || "(root)"}</th>)}</tr></thead>
              <tbody>
                {matrix.order.map((r, ri) => (
                  <tr key={r}>
                    <th className="text-right font-normal font-mono pr-2 whitespace-nowrap">{pk.pkgs[r].name.slice(matrix.cut) || "(root)"}</th>
                    {matrix.order.map((c, ci) => {
                      const n = pk.links.get(r)?.get(c) ?? 0;
                      const back = ci < ri;
                      return <td key={c} className="w-5 h-5 text-center border border-slate-200 tabular-nums" title={n ? `${pk.pkgs[r].name} depends on ${pk.pkgs[c].name}: ${n} files` : undefined}
                        style={n ? { backgroundColor: back ? `rgba(234,88,12,${0.25 + 0.7 * n / matrix.max})` : `rgba(79,70,229,${0.2 + 0.75 * n / matrix.max})`, color: n / matrix.max > 0.5 ? "#fff" : undefined } : ri === ci ? { backgroundColor: "rgba(148,163,184,0.3)" } : undefined}>{n || ""}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <section aria-label="Split packages" className="space-y-1">
        <h2 className="text-lg font-semibold">Split packages <span className="text-base font-normal text-slate-500">({split.length})</span></h2>
        <p className="text-xs text-slate-600">
          A package name declared in more than one module. Two Java modules cannot both own a package, and split packages make it unclear which add-on a class belongs to.
        </p>
        {split.length === 0 ? <p className="text-sm text-slate-600">None.</p> : (
          <ul className="text-sm">{split.map(s => <li key={s.name}><span className="font-mono break-all">{s.name}</span>: {s.modules.map((m, i) => <span key={m}>{i ? ", " : ""}<button type="button" className="text-indigo-600 hover:underline" onClick={() => put({ module: g.modules[m].slice("module:".length), pkg: s.name })}>{modName(g, m)}</button></span>)}</li>)}</ul>
        )}
      </section>
    </div>
  );
}

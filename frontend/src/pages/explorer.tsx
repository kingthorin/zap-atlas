import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import AuthorsBox from "../components/authors-box";
import Diagnosis from "../components/diagnosis";
import LineageLink from "../components/lineage-link";
import ScopeNote from "../components/scope-note";
import { CallTree, HierarchyTrees, Members } from "../components/type-views";
import { Loading, ErrorBox } from "../components/ui";
import { TitleRow, WidthContext } from "../components/width";
import {
  CodeGraph, FileGraph, Relationship, Symbol, loadCodeGraph, loadFileGraph, loadFileView, loadModuleRelationships, loadModuleSymbols, loadSymbolShard, filePathOf, saveData,
} from "../lib/data";
import {
  Child, DEFAULT_LAYERS, contextOf, Index, LAYERS, Link as NLink, Neighbours, Sel, buildIndex, childrenOf, filesIn, labelOf, neighboursAt, parseSel, selKey, symbolIndex, symbolNeighbours, typesOf,
} from "../lib/explorer";
import { dirOf, nameOf, packageGraph } from "../lib/file-graph";
import { idPath, qv } from "../lib/routes";
import { useScope } from "../lib/scope";
import CodeDocsTab from "./code-docs";
import ExplorerCanvas, { COLOURS, Colour, MODES, Mode } from "./explorer-canvas";
import ExtensionPoints from "./extension-points";
import HelpLinks from "./help-links";
import { DepsTab, RelationshipsTab, SymbolsTab } from "../components/code-tabs";
import { BlastBox } from "../components/blast-box";
import PrBox, { usePrOverlay } from "./graph/pr-box";
import { usePrMarks } from "../lib/pr-marks";
import { PrVirtual, usePrVirtual } from "../lib/pr-virtual";

const VIEWS = [["canvas", "Diagram"], ["table", "Table"], ["addons", "Add-ons"], ["findings", "Findings"], ["docs", "Code and docs"]] as const;
type View = (typeof VIEWS)[number][0];
const EVIDENCE = ["resolved", "inferred", "syntactic"];
const LAST = "atlas.code.last";
const SHOWN = 40;
const TYPE_KINDS = new Set(["class", "interface", "enum", "record", "annotation_type"]);
const isTest = (path: string) => /\/src\/(test|integrationTest)\//.test(path) || /\/test\//.test(path);

/** The ancestors of a selection, from All down to it, for the breadcrumbs. */
function trail(sel: Sel, symbolFile: string | null): { key: string; label: string }[] {
  const out = [{ key: "", label: "All repositories" }];
  if (sel.level === "all") return out;
  out.push({ key: selKey.repo(sel.repo), label: sel.repo });
  const mod = sel.level === "file" || sel.level === "symbol" ? null : sel.module;
  if (mod !== null && sel.level !== "repo") out.push({ key: selKey.module(sel.repo, mod), label: labelOf(selKey.module(sel.repo, mod)) });
  if (sel.level === "pkg") out.push({ key: selKey.pkg(sel.repo, sel.module, sel.pkg), label: sel.pkg });
  if (sel.level === "file") out.push({ key: selKey.file(sel.repo, sel.path), label: nameOf(sel.path) });
  if (sel.level === "symbol") {
    if (symbolFile) out.push({ key: selKey.file(sel.repo, symbolFile), label: nameOf(symbolFile) });
    out.push({ key: sel.symbol, label: labelOf(sel.symbol) });
  }
  return out;
}

const Touched = createContext<Set<string>>(new Set());
/** Beside anything a pull request in the address changes. */
function PrTag({ k }: { k: string }) {
  return useContext(Touched).has(k) ? <span className="pr-tag" title="The pull request changes or uses this">PR</span> : null;
}

/** The pull request's own repository, whose files have no symbols, pages, or history here. */
const Temporary = createContext<PrVirtual | null>(null);

/** One row of the tree; children are worked out when it opens (files open to their types and members from the shards). */
function TreeRow({ ix, node, depth, selected, pick, repos, open, toggle }: {
  ix: Index; node: { key: string; label: string; files?: number; kind?: string }; depth: number; selected: string; pick: (k: string) => void; repos: Set<string>; open: Set<string>; toggle: (k: string) => void;
}) {
  const sel = parseSel(node.key);
  const isOpen = open.has(node.key);
  const [symbols, setSymbols] = useState<Symbol[] | null>(null);
  const temporary = useContext(Temporary)?.repo === sel.repo;
  useEffect(() => { if (isOpen && sel.level === "file" && !symbols) loadFileView(sel.repo, sel.path).then(v => setSymbols(v?.symbols ?? [])).catch(() => setSymbols([])); }, [isOpen]);
  const kids: { key: string; label: string; files?: number; kind?: string }[] = !isOpen ? [] : sel.level === "file"
    ? (symbols ?? []).filter(s => TYPE_KINDS.has(s.kind)).map(s => ({ key: s.id, label: s.signature, kind: s.kind }))
    : sel.level === "symbol" ? [] : childrenOf(ix, sel, repos);
  const leaf = sel.level === "symbol" || (temporary && sel.level === "file");
  return (
    <li>
      <span className="flex items-start gap-1" style={{ paddingLeft: depth * 12 }}>
        <button type="button" aria-expanded={leaf ? undefined : isOpen} aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.label}`} disabled={leaf}
          className="w-3 shrink-0 text-slate-500 disabled:invisible" onClick={() => toggle(node.key)}>{isOpen ? "▾" : "▸"}</button>
        <button type="button" onClick={() => pick(node.key)} className={`min-w-0 text-left break-all hover:underline ${node.key === selected ? "font-bold text-indigo-700" : "text-slate-800"} ${sel.level === "symbol" || sel.level === "file" ? "font-mono text-xs" : ""}`}>
          {node.label}{node.kind && <span className="ml-1 font-sans text-[11px] text-slate-500">{node.kind}</span>}<PrTag k={node.key} />
        </button>
        {node.files !== undefined && <span className="shrink-0 text-[11px] text-slate-500">{node.files}</span>}
      </span>
      {isOpen && !leaf && sel.level === "file" && !symbols && <p className="text-xs text-slate-500" style={{ paddingLeft: depth * 12 + 16 }}>Loading…</p>}
      {kids.length > 0 && <ul>{kids.map(k => <TreeRow key={k.key} ix={ix} node={k} depth={depth + 1} selected={selected} pick={pick} repos={repos} open={open} toggle={toggle} />)}</ul>}
    </li>
  );
}

/** One side of the neighbours: links added up at the selection's level, busiest first; clicking one selects it. */
function Side({ title, rows, pick, note }: { title: string; rows: NLink[]; pick: (k: string) => void; note?: string }) {
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [rows]);
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <section aria-label={title} className="space-y-1 min-w-0">
      <h3 className="font-semibold">{title} <span className="font-normal text-slate-500">({rows.length})</span></h3>
      {note && <p className="text-xs text-slate-600">{note}</p>}
      {rows.length === 0 ? <p className="text-sm italic text-slate-500">None with these layers.</p> : (
        <ul className="text-sm space-y-1">
          {shown.map(l => (
            <li key={l.key}>
              <button type="button" onClick={() => pick(l.key)} className="file-card w-full text-left rounded border border-slate-300 bg-white hover:border-indigo-400 px-2 py-1">
                <span className="flex justify-between gap-2"><span className="break-all text-indigo-700">{labelOf(l.key)}<PrTag k={l.key} /></span><span className="tabular-nums text-slate-600">{l.n}</span></span>
                <span className="block text-xs text-slate-500 break-all">{contextOf(l.key)} · {[...l.types].sort((a, b) => b[1] - a[1]).map(([t, c]) => `${t.toLowerCase().replace(/_/g, " ")} ${c}`).join(", ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows.length > SHOWN && !all && <button type="button" className="text-sm text-indigo-600 hover:underline" onClick={() => setAll(true)}>Show all {rows.length}</button>}
    </section>
  );
}
export default function ExplorerPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const scope = useScope();
  const { wide } = useContext(WidthContext);
  const [base, setG] = useState<FileGraph | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [cg, setCg] = useState<CodeGraph | null>(null);
  const [cgState, setCgState] = useState<"idle" | "loading" | "error">("idle");
  useEffect(() => { loadFileGraph().then(setG).catch(e => setError(e.message)); }, []);

  // Reopen where the person was last time, when the address carries no state of its own.
  useEffect(() => {
    if ([...params.keys()].length) return;
    const last = localStorage.getItem(LAST);
    if (last) navigate({ search: last }, { replace: true });
  }, []);
  useEffect(() => { if ([...params.keys()].length) localStorage.setItem(LAST, `?${params.toString()}`); }, [params]);

  const put = (next: Record<string, string>, replace = false) => setParams(prev => { const q = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k); return q; }, { replace });
  const selected = params.get("sel") ?? "";
  const sel = useMemo(() => parseSel(selected), [selected]);
  const view = (VIEWS.find(v => v[0] === params.get("view"))?.[0] ?? "canvas") as View;
  const repoParam = params.get("repos");
  const layerParam = params.get("layers"), evParam = params.get("evidence");
  const layers = useMemo(() => new Set(layerParam === null ? DEFAULT_LAYERS : layerParam.split(",").filter(Boolean)), [layerParam]);
  const evidence = useMemo(() => new Set(evParam === null ? EVIDENCE : evParam.split(",").filter(Boolean)), [evParam]);
  const tests = params.get("tests") !== "0";
  const mode = (MODES.find(m => m[0] === params.get("mode"))?.[0] ?? null) as Mode | null;
  const colour = (COLOURS.find(c => c[0] === params.get("colour"))?.[0] ?? "folder") as Colour;

  const { pr, mapping } = usePrOverlay();
  const virtual = usePrVirtual(base, pr, mapping);
  const g = virtual?.g ?? base;

  const pk = useMemo(() => (g ? packageGraph(g) : null), [g]);
  const ix = useMemo(() => (g && pk ? buildIndex(g, pk) : null), [g, pk]);
  const repos = useMemo(() => new Set(repoParam ? [...repoParam.split(","), ...(virtual ? [virtual.repo] : [])] : g?.repos ?? []), [repoParam, g]);
  const pick = (picked: string) => {
    const key = virtual && picked === selKey.repo(virtual.repo) ? selKey.module(virtual.repo, virtual.repo) : picked;   // a temporary repository has just the one module
    put({ sel: key, exp: "" });
    const s = parseSel(key), add: string[] = [];             // open the tree down to the new selection
    if (s.repo) add.push(selKey.repo(s.repo));
    if (s.level === "pkg" || s.level === "module") add.push(selKey.module(s.repo, s.module));
    setOpen(o => new Set([...o, ...add]));
  };
  // Open the tree down to the selection, also when it comes from the address.
  useEffect(() => {
    if (!ix) return;
    const add: string[] = [];
    if (sel.repo) add.push(selKey.repo(sel.repo));
    if (sel.level === "pkg") add.push(selKey.module(sel.repo, sel.module));
    const path = sel.level === "file" ? sel.path : null;
    const f = path !== null ? ix.byKey.get(`${sel.repo}\u0000${path}`) : undefined;
    if (f !== undefined) { add.push(selKey.module(sel.repo, ix.modulePath[f])); add.push(selKey.pkg(sel.repo, ix.modulePath[f], ix.packageName[f] ?? "")); }
    if (add.length) setOpen(o => (add.every(k => o.has(k)) ? o : new Set([...o, ...add])));
  }, [selected, ix]);
  const toggle = (k: string) => setOpen(o => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; });

  // The symbol's own record and file (for the breadcrumbs and the detail panel).
  const [symData, setSymData] = useState<{ sym: Symbol | null; symbols: Symbol[]; rels: Relationship[] } | null>(null);
  useEffect(() => {
    setSymData(null);
    if (sel.level !== "symbol") return;
    loadSymbolShard(sel.repo, sel.symbol).then(sh => setSymData({ sym: sh?.symbols.find(s => s.id === sel.symbol) ?? null, symbols: sh?.symbols ?? [], rels: sh?.rels ?? [] })).catch(() => setSymData({ sym: null, symbols: [], rels: [] }));
  }, [sel.symbol]);
  const symFile = symData?.sym ? filePathOf(symData.sym.file) : null;
  useEffect(() => {
    if (!ix || !symFile) return;
    const f = ix.byKey.get(`${sel.repo}\u0000${symFile}`);
    if (f === undefined) return;
    const add = [selKey.repo(sel.repo), selKey.module(sel.repo, ix.modulePath[f]), selKey.pkg(sel.repo, ix.modulePath[f], ix.packageName[f] ?? ""), selKey.file(sel.repo, symFile)];
    setOpen(o => (add.every(k => o.has(k)) ? o : new Set([...o, ...add])));
  }, [symFile, ix]);

  // The code graph is only needed for symbol-level neighbours; it loads by itself unless the browser asks to save data.
  const loadCg = () => { if (cg || cgState === "loading") return; setCgState("loading"); loadCodeGraph().then(c => { setCg(c); setCgState("idle"); }).catch(() => setCgState("error")); };
  useEffect(() => { if ((sel.level === "symbol" || sel.level === "file") && view === "canvas" && !saveData()) loadCg(); }, [sel.level, view]);
  const cgIndex = useMemo(() => (cg ? symbolIndex(cg) : null), [cg]);

  const types = useMemo(() => typesOf(layers), [layers]);
  const neighbours: Neighbours | null = useMemo(() => {
    if (!ix) return null;
    if (sel.level === "symbol") { const at = cg && cgIndex?.get(sel.symbol); return cg && at !== undefined && at !== null ? symbolNeighbours(cg, at, types, evidence) : null; }
    const n = neighboursAt(ix, sel, types, evidence, repos);
    if (tests) return n;
    const keep = (l: NLink) => { const s = parseSel(l.key); return s.level !== "file" || !isTest(s.path); };
    return { out: n.out.filter(keep), inc: n.inc.filter(keep) };
  }, [ix, sel, types, evidence, repos, tests, cg, cgIndex]);
  const children: Child[] = useMemo(() => (ix ? childrenOf(ix, sel, repos) : []), [ix, sel, repos]);

  const marks = usePrMarks(ix, pr, mapping, virtual);

  // A pull request's own repository opens where its Java files can be seen together: their package when they share one, else the list
  // of packages, with every box drawn. An address that already names a selection keeps it; a pull request entered later moves there.
  const shownFor = useRef<PrVirtual | null>(null);
  const openedWith = useRef(params.get("pr"));
  useEffect(() => {
    if (!virtual || !ix || ix.g !== virtual.g || shownFor.current === virtual) return;
    shownFor.current = virtual;
    const entered = params.get("pr") !== openedWith.current;
    openedWith.current = null;
    if (selected && !entered) return;
    const java = filesIn(ix, parseSel(selKey.repo(virtual.repo)), new Set([virtual.repo])).filter(f => ix.g.files[f][1].endsWith(".java"));
    const packages = new Set(java.map(f => ix.packageName[f]));
    const [only] = packages;
    put({ sel: packages.size === 1 && only ? selKey.pkg(virtual.repo, virtual.repo, only) : selKey.module(virtual.repo, virtual.repo), exp: "", all: "1" }, true);
  }, [virtual, ix]);                                                               // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorBox message={error} />;
  if (!g || !ix || !pk) return <Loading />;
  const toggleIn = (key: "layers" | "evidence", all: string[], cur: Set<string>, id: string, dflt: string[]) => {
    const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id);
    const same = n.size === dflt.length && dflt.every(d => n.has(d));
    put({ [key]: same ? "" : all.filter(x => n.has(x)).join(",") || "-" });
  };
  const stored = base!.repos;
  const toggleRepo = (r: string) => { const n = new Set(repos); n.has(r) ? n.delete(r) : n.add(r); const kept = stored.filter(x => n.has(x)); put({ repos: kept.length === stored.length ? "" : kept.join(",") || "-" }); };
  const crumbs = trail(sel, symFile);
  const showTree = params.get("tree") !== "0", showDetails = params.get("details") !== "0";
  // The wide layout adds a right column for the details; either side column can be hidden to give the diagram the room.
  const cols = `${showTree ? "lg:grid-cols-[17rem_minmax(0,1fr)]" : "lg:grid-cols-[minmax(0,1fr)]"} ${wide && showDetails ? (showTree ? "min-[1352px]:grid-cols-[17rem_minmax(0,1fr)_18rem]" : "min-[1352px]:grid-cols-[minmax(0,1fr)_18rem]") : ""}`;
  const moduleId = sel.repo && (sel.level === "module" || sel.level === "pkg") ? `module:${sel.repo}:${sel.module}` : sel.level === "file" && ix.byKey.has(`${sel.repo}\u0000${sel.path}`) ? (() => { const m = g.files[ix.byKey.get(`${sel.repo}\u0000${sel.path}`)!][3]; return m >= 0 ? g.modules[m] : ""; })() : "";
  const fileIdx = sel.level === "file" ? ix.byKey.get(`${sel.repo}\u0000${sel.path}`) ?? -1 : -1;

  const prNote = virtual && pr ? (
    <div className="space-y-1">
      <p>{pr.owner}/{pr.repo} is not analysed by Atlas, so its changed files are shown as a temporary repository, <button type="button" className="text-indigo-600 hover:underline" onClick={() => pick(selKey.repo(virtual.repo))}>{virtual.repo}</button>, marked with <span className="pr-tag">PR</span>.
        {virtual.modules.length > 0 ? " Its changed lines use these ZAP modules:" : " Its changed lines name no ZAP types."}</p>
      {virtual.modules.length > 0 && <ul className="flex flex-wrap gap-x-3 gap-y-1" aria-label="ZAP modules used">{virtual.modules.map(k => <li key={k}><button type="button" className="text-indigo-600 hover:underline" onClick={() => pick(k)}>{labelOf(k)}</button></li>)}</ul>}
      {virtual.unread > 0 && <p>GitHub sent no diff for {virtual.unread} {virtual.unread === 1 ? "file" : "files"}, so nothing is linked from {virtual.unread === 1 ? "it" : "them"}.</p>}
    </div>
  ) : marks && mapping?.known ? (
    <p>{marks.busy ? "Matching changed lines…" : marks.files === 0 ? <>Nothing to mark: {pr!.files.some(f => /\.(java|kts?)$/.test(f.path)) ? "the changed code is not in the version Atlas analysed (new files, for example)" : "no changed file is Java or Kotlin code"}.</> : <>Marked with <span className="pr-tag">PR</span>: {marks.files} {marks.files === 1 ? "file" : "files"}, and {marks.symbols} types and members.
      {marks.fileOnly.length > 0 && <> {marks.fileOnly.length} of the files could not be matched by line, so only the file is marked.</>}
      {marks.absent > 0 && <> {marks.absent} other changed {marks.absent === 1 ? "file is" : "files are"} not in the explorer (new, or not code).</>}</>}</p>
  ) : null;

  return (
    <Temporary.Provider value={virtual ?? null}>
    <Touched.Provider value={marks?.keys ?? new Set()}>
    <div className="space-y-3">
      <div>
        <TitleRow><h1 className="text-2xl font-bold">Code explorer</h1></TitleRow>
        <p className="text-sm text-slate-600">
          Drill from repositories to modules, packages, files, types, and members. The diagram shows what the selection depends on and what depends on it, added up at its level; switch layers to change which links count.
          For how the code changed over time and who changed it, see the <Link className="text-indigo-600 hover:underline" to="/graph">Graph</Link>.
          {scope && <ScopeNote>Code structure is the same for everyone; only the pull request overlay is about this person.</ScopeNote>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1"><legend className="sr-only">Repositories</legend><span className="text-slate-600">Repositories:</span>
          {stored.filter(r => g.files.some(f => g.repos[f[0]] === r)).map(r => <label key={r} className="inline-flex items-center gap-1"><input type="checkbox" checked={repos.has(r)} onChange={() => toggleRepo(r)} />{r}</label>)}</fieldset>
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1"><legend className="sr-only">Layers</legend><span className="text-slate-600">Layers:</span>
          {LAYERS.map(l => <label key={l.id} className="inline-flex items-center gap-1"><input type="checkbox" checked={layers.has(l.id)} onChange={() => toggleIn("layers", LAYERS.map(x => x.id), layers, l.id, DEFAULT_LAYERS)} />{l.label}</label>)}</fieldset>
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1"><legend className="sr-only">Evidence level</legend><span className="text-slate-600">Evidence:</span>
          {EVIDENCE.map(e => <label key={e} className="inline-flex items-center gap-1"><input type="checkbox" checked={evidence.has(e)} onChange={() => toggleIn("evidence", EVIDENCE, evidence, e, EVIDENCE)} />{e}</label>)}</fieldset>
        <label className="inline-flex items-center gap-1"><input type="checkbox" checked={tests} onChange={e => put({ tests: e.target.checked ? "" : "0" })} />Test files</label>
      </div>
      <PrBox inline explorer={prNote} />
      <nav aria-label="Breadcrumbs" className="text-sm"><ol className="flex flex-wrap items-center gap-1">
        {crumbs.map((c, i) => <li key={c.key || "all"} className="flex items-center gap-1">{i > 0 && <span aria-hidden="true" className="text-slate-400">/</span>}
          {i === crumbs.length - 1 ? <span aria-current="page" className="font-semibold break-all">{c.label}</span> : <button type="button" className="text-indigo-600 hover:underline break-all" onClick={() => pick(c.key)}>{c.label}</button>}</li>)}
      </ol></nav>
      <div className={`grid gap-4 items-start ${cols}`}>
        {showTree && <nav aria-label="Code tree" className="rounded-xl border border-slate-300 bg-white p-2 text-sm lg:max-h-[80vh] lg:overflow-y-auto lg:sticky lg:top-20">
          <ul>{g.repos.filter(r => repos.has(r) && g.files.some(f => g.repos[f[0]] === r)).map(r => <TreeRow key={r} ix={ix} node={{ key: selKey.repo(r), label: r, files: filesIn(ix, parseSel(selKey.repo(r)), repos).length }} depth={0} selected={selected} pick={pick} repos={repos} open={open} toggle={toggle} />)}</ul>
        </nav>}
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-end gap-1 border-b border-slate-300">
          <div role="tablist" aria-label="Views" className="flex flex-wrap gap-1">
            {VIEWS.map(([id, label]) => <button key={id} role="tab" aria-selected={view === id} type="button" onClick={() => put({ view: id === "canvas" ? "" : id })}
              className={`px-2.5 py-1.5 text-sm rounded-t ${view === id ? "border border-b-0 border-slate-300 bg-white font-semibold" : "text-indigo-600 hover:underline"}`}>{label}</button>)}
          </div>
            <span role="group" aria-label="Columns" className="ml-auto flex items-center gap-1 pb-1">
              <PanelToggle side="left" on={showTree} label="code tree" toggle={() => put({ tree: showTree ? "0" : "" })} />
              <PanelToggle side="right" on={showDetails} label="details" toggle={() => put({ details: showDetails ? "0" : "" })} />
            </span>
          </div>
          {view === "canvas" && (
            <div className="space-y-4">
              {(sel.level === "symbol" || sel.level === "file") && !cg && (
                <p className="text-sm text-slate-600">{cgState === "loading" ? "Loading the code graph…" : cgState === "error" ? "The code graph could not be loaded." : (
                  <>Drawing symbols and their links needs the code graph (about 1.4 MB). <button type="button" className="text-indigo-600 hover:underline" onClick={loadCg}>Load the code graph</button></>)}</p>
              )}
              <ExplorerCanvas touched={marks?.keys} ix={ix} sel={sel} selected={selected} cg={cg} cgIndex={cgIndex} neighbours={neighbours} types={types} evidence={evidence} repos={repos} tests={tests} fileIdx={fileIdx} pick={pick}
                mode={mode} setMode={m => put({ mode: m, to: "", via: "", alt: "", flow: "" })} colour={colour} setColour={c => put({ colour: c === "folder" ? "" : c })} all={params.get("all") === "1"} setAll={b => put({ all: b ? "1" : "" })}
                to={params.get("to") ?? ""} via={params.get("via") ?? ""} alt={params.get("alt") ?? ""} exp={new Set((params.get("exp") ?? "").split("|").filter(Boolean))} flow={params.get("flow") ?? ""} set={put} />
              {neighbours && (
                <div className="grid gap-4 xl:grid-cols-2">
                  <Side title="Depends on" rows={neighbours.out} pick={pick} note={sel.level === "all" ? "Links from each repository to the others, added up." : undefined} />
                  <Side title="Depended on by" rows={neighbours.inc} pick={pick} />
                </div>
              )}
              {children.length > 0 && (
                <section aria-label="Contains" className="space-y-1">
                  <h3 className="font-semibold">Contains <span className="font-normal text-slate-500">({children.length})</span></h3>
                  <ul className="text-sm columns-1 md:columns-2 xl:columns-3">
                    {children.map(c => <li key={c.key} className="break-inside-avoid"><button type="button" className="text-indigo-600 hover:underline text-left break-all" onClick={() => pick(c.key)}>{c.label}</button><PrTag k={c.key} /> {parseSel(c.key).level !== "file" && <span className="text-xs text-slate-500">{c.files} {c.files === 1 ? "file" : "files"}</span>}</li>)}
                  </ul>
                </section>
              )}
            </div>
          )}
          {view === "table" && <TableView sel={sel} ix={ix} symbolFile={symFile} />}
          {view === "addons" && <AddonsView moduleId={moduleId} type={params.get("type") ?? ""} setType={id => put({ type: id })} sub={params.get("addons") ?? "deps"} setSub={s => put({ addons: s === "deps" ? "" : s })} />}
          {view === "findings" && <Diagnosis />}
          {view === "docs" && <CodeDocsTab selected={moduleId} />}
        </div>
        {showDetails && <aside aria-label="Details" className={`min-w-0 space-y-4 ${showTree ? "lg:col-start-2" : ""} ${wide ? "min-[1352px]:col-start-auto" : ""}`}>
          <Details sel={sel} ix={ix} fileIdx={fileIdx} symData={symData} evidence={evidence} tests={tests} pick={pick} />
        </aside>}
      </div>
    </div>
    </Touched.Provider>
    </Temporary.Provider>
  );
}

/** An icon toggle for a side column: a window outline with that side filled while the column is shown. */
function PanelToggle({ side, on, label, toggle }: { side: "left" | "right"; on: boolean; label: string; toggle: () => void }) {
  const text = `${on ? "Hide" : "Show"} ${label}`;
  return (
    <button type="button" aria-pressed={on} aria-label={text} title={text} onClick={toggle}
      className={`rounded border p-1 ${on ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-slate-400 bg-white text-slate-600"} hover:border-indigo-600`}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1.75" y="2.75" width="14.5" height="12.5" rx="2" />
        <path d={side === "left" ? "M7 2.75 V15.25" : "M11 2.75 V15.25"} />
        {on && <rect x={side === "left" ? 2.5 : 11.75} y="3.5" width="3.75" height="11" fill="currentColor" stroke="none" opacity="0.35" />}
      </svg>
    </button>
  );
}

/** The selection's facts and the deeper views that suit its level. */
function Details({ sel, ix, fileIdx, symData, evidence, tests, pick }: {
  sel: Sel; ix: Index; fileIdx: number; symData: { sym: Symbol | null; symbols: Symbol[]; rels: Relationship[] } | null; evidence: Set<string>; tests: boolean; pick: (k: string) => void;
}) {
  const g = ix.g;
  const virtual = useContext(Temporary);
  const card = (title: string, body: React.ReactNode) => <section aria-label="Selection" className="rounded-xl border-2 border-indigo-400 bg-white p-3 space-y-1 text-sm"><h2 className="font-bold break-all">{title}</h2>{body}</section>;
  if (sel.level === "all") return card("All repositories", <p className="text-slate-600">{g.files.length} files with code in {g.repos.length} repositories. Pick one in the tree.</p>);
  if (virtual && sel.repo === virtual.repo && sel.level === "file" && fileIdx >= 0) {
    const used = virtual.uses.get(sel.path) ?? [];
    return card(nameOf(sel.path), <>
      <p className="font-mono text-xs text-slate-600 break-all">{sel.repo}: {sel.path}</p>
      <p className="text-slate-600">{used.length ? "ZAP types named on its changed lines:" : "No ZAP types named on its changed lines."}</p>
      {used.length > 0 && <ul className="font-mono text-xs" aria-label="ZAP types used">{used.map(u => <li key={u.key}><button type="button" className="text-indigo-600 hover:underline text-left break-all" title={u.name} onClick={() => pick(u.key)}>{u.name.slice(u.name.lastIndexOf(".") + 1)}</button></li>)}</ul>}
    </>);
  }
  if (sel.level === "repo") return card(sel.repo, <p className="text-slate-600">{filesIn(ix, sel, new Set(g.repos)).length} files. <Link className="text-indigo-600 hover:underline" to="/repositories">Repositories</Link></p>);
  if (sel.level === "module") {
    const files = filesIn(ix, sel, new Set(g.repos));
    return card(labelOf(selKey.module(sel.repo, sel.module)), <>
      <p className="text-slate-600">{files.length} files in {sel.repo}.</p>
      {sel.module && <p className="flex flex-wrap gap-3"><Link className="text-indigo-600 hover:underline" to={`/module/${sel.repo}/${sel.module}`}>Module page</Link><Link className="text-indigo-600 hover:underline" to={`/graph?sel=${qv(`module:${sel.repo}:${sel.module}`)}`}>On the Graph</Link></p>}
    </>);
  }
  if (sel.level === "pkg") {
    const files = filesIn(ix, sel, new Set(g.repos));
    return <>
      {card(sel.pkg, <>
        <p className="text-slate-600">{files.length} files in {labelOf(selKey.module(sel.repo, sel.module))}.</p>
        <ul className="font-mono text-xs">{files.slice(0, 60).map(i => <li key={i}><button type="button" className="text-indigo-600 hover:underline text-left break-all" onClick={() => pick(selKey.file(sel.repo, g.files[i][1]))}>{nameOf(g.files[i][1])}</button></li>)}</ul>
      </>)}
      {virtual?.repo !== sel.repo && <AuthorsBox repo={sel.repo} paths={files.map(i => g.files[i][1])} title="Who changed this package" />}
    </>;
  }
  if (sel.level === "file") {
    if (fileIdx < 0) return card(nameOf(sel.path), <p className="text-slate-600">No file with code at {sel.path} in {sel.repo}.</p>);
    return <>
      {card(nameOf(sel.path), <>
        <p className="font-mono text-xs text-slate-600 break-all">{sel.repo}: {sel.path}</p>
        <p className="text-slate-600">{g.files[fileIdx][2]} symbols.</p>
        <p className="flex flex-wrap items-center gap-2"><Link className="text-indigo-600 hover:underline" to={`/file?repo=${qv(sel.repo)}&path=${qv(sel.path)}`}>File page</Link><LineageLink repo={sel.repo} path={sel.path} /></p>
      </>)}
      <BlastBox g={g} file={fileIdx} evidence={evidence} tests={tests} pick={i => pick(selKey.file(g.repos[g.files[i][0]], g.files[i][1]))} />
      <AuthorsBox repo={sel.repo} paths={[sel.path]} />
    </>;
  }
  if (!symData) return <Loading />;
  const sym = symData.sym;
  if (!sym) return card(labelOf(sel.symbol), <p className="text-slate-600">This symbol is not in the dataset.</p>);
  const isType = TYPE_KINDS.has(sym.kind);
  return <>
    {card(sym.signature, <>
      <p className="text-slate-600">{sym.kind} in <button type="button" className="text-indigo-600 hover:underline font-mono text-xs break-all" onClick={() => pick(selKey.file(sel.repo, filePathOf(sym.file)))}>{nameOf(filePathOf(sym.file))}</button>, line {sym.start_line}</p>
      <p><Link className="text-indigo-600 hover:underline" to={`/symbol/${idPath(sym.id)}`}>Symbol page</Link></p>
    </>)}
    {isType && <Members id={sym.id} symbols={symData.symbols} />}
    {isType && <HierarchyTrees id={sym.id} />}
    {(sym.kind === "method" || sym.kind === "constructor") && <CallTree id={sym.id} />}
  </>;
}

/** The sortable Symbols and Relationships tables for the module the selection is in, narrowed to the package, file, or symbol's file. */
function TableView({ sel, ix, symbolFile }: { sel: Sel; ix: Index; symbolFile: string | null }) {
  const [which, setWhich] = useState<"symbols" | "rels">("symbols");
  const [data, setData] = useState<{ symbols: Symbol[]; rels: Relationship[] } | null>(null);
  const filePath = sel.level === "file" ? sel.path : sel.level === "symbol" ? symbolFile : null;
  const fileModule = filePath !== null && filePath !== undefined ? ix.modulePath[ix.byKey.get(`${sel.repo}\u0000${filePath}`) ?? -1] ?? "" : null;
  const module = sel.level === "module" || sel.level === "pkg" ? sel.module : fileModule;
  useEffect(() => {
    setData(null);
    if (!sel.repo || module === null || module === undefined || module === "") return;
    Promise.all([loadModuleSymbols(sel.repo, module), loadModuleRelationships(sel.repo, module)]).then(([symbols, rels]) => setData({ symbols, rels }));
  }, [sel.repo, module]);
  if (!sel.repo || module === null || module === undefined) return <p className="text-sm text-slate-600">Pick a module, package, file, or symbol to see its tables.</p>;
  if (module === "") return <p className="text-sm text-slate-600">Files outside a module have no tables here.</p>;
  if (!data) return <Loading />;
  const pkgFiles = sel.level === "pkg" ? filesIn(ix, sel, new Set(ix.g.repos)) : [];
  const dir = filePath ?? (sel.level === "pkg" && pkgFiles.length ? dirOf(ix.g.files[pkgFiles[0]][1]) + "/" : module);
  return (
    <div className="space-y-2">
      <fieldset className="flex gap-4 text-sm"><legend className="sr-only">Table</legend>
        <label className="inline-flex items-center gap-1"><input type="radio" name="table" checked={which === "symbols"} onChange={() => setWhich("symbols")} />Symbols</label>
        <label className="inline-flex items-center gap-1"><input type="radio" name="table" checked={which === "rels"} onChange={() => setWhich("rels")} />Relationships</label></fieldset>
      {which === "symbols" ? <SymbolsTab symbols={data.symbols} dir={dir} base={module} /> : <RelationshipsTab rels={data.rels} dir={dir} />}
    </div>
  );
}

function AddonsView({ moduleId, type, setType, sub, setSub }: { moduleId: string; type: string; setType: (id: string) => void; sub: string; setSub: (s: string) => void }) {
  const SUBS = [["deps", "Add-on dependencies"], ["points", "Extension points"], ["help", "Help links"]] as const;
  return (
    <div className="space-y-3">
      <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="sr-only">Add-on view</legend>
        {SUBS.map(([id, label]) => <label key={id} className="inline-flex items-center gap-1"><input type="radio" name="addons" checked={sub === id} onChange={() => setSub(id)} />{label}</label>)}</fieldset>
      {sub === "deps" && <DepsTab />}
      {sub === "points" && <ExtensionPoints selected={moduleId} type={type} setType={setType} />}
      {sub === "help" && <HelpLinks selected={moduleId} />}
    </div>
  );
}

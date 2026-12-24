import ScopeNote from "../../components/scope-note";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import Sigma from "sigma";
import { EdgeArrowProgram } from "sigma/rendering";
import {
  FileActivity, LanguageRow, ModuleActivity, ModuleGraph, Relationship, ShardIndex, loadFileActivity, loadLanguages, loadModuleActivity, loadModuleGraph, loadModuleIncoming, loadModuleRelationships, loadModuleSymbols, loadModuleTimeline, loadShardIndex,
} from "../../lib/data";
import { Loading, ErrorBox } from "../../components/ui";
import { filePathOf, loadAuthorModules } from "../../lib/data";
import NodeDrawer from "./node-drawer";
import Sweep, { isBot } from "../../components/sweep";
import { idPath, qv } from "../../lib/routes";
import { useScope } from "../../lib/scope";
import PrBox, { usePrOverlay } from "./pr-box";

const REPO_COLOR: Record<string, string> = { zaproxy: "#4389ff", "zap-extensions": "#e08e00", "zap-core-help": "#2f9e6f", "zap-hud": "#8e5bd0", zest: "#d94f70", "browser-extension": "#14a3b8" };
const EVIDENCE = ["resolved", "documented", "inferred", "syntactic"];
const TYPES = ["CALLS", "IMPORTS", "EXTENDS", "IMPLEMENTS", "USES_API", "DEPENDS_ON", "OPTIONAL_DEPENDS_ON", "REFERENCES", "BUNDLES"];
const DEFAULT_TYPES = TYPES.filter(t => t !== "OPTIONAL_DEPENDS_ON");     // optional dependencies are off in All links, on in Add-on dependencies
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const isDark = () => document.documentElement.classList.contains("dark");

/** Sigma's own hover box is always white, which hides a light label in the dark theme, so draw one that follows the theme. */
function drawHover(ctx: CanvasRenderingContext2D, data: any, settings: any) {
  const dark = isDark(), size = settings.labelSize;
  ctx.font = `${settings.labelWeight} ${size}px ${settings.labelFont}`;
  ctx.save();
  ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; ctx.shadowBlur = 8; ctx.shadowColor = dark ? "#000" : "#00000066";
  ctx.fillStyle = dark ? "#1e293b" : "#fff";
  const note = typeof data.note === "string" && data.note ? data.note : "", small = Math.max(9, size - 2);
  if (typeof data.label === "string") {
    let w = ctx.measureText(data.label).width + 8;
    const h = size + 8 + (note ? small + 3 : 0), x = data.x + data.size + 3;
    if (note) { ctx.font = `${settings.labelWeight} ${small}px ${settings.labelFont}`; w = Math.max(w, ctx.measureText(note).width + 8); ctx.font = `${settings.labelWeight} ${size}px ${settings.labelFont}`; }
    ctx.fillRect(x, data.y - (size + 8) / 2, w, h);
  }
  ctx.beginPath(); ctx.arc(data.x, data.y, data.size + 3, 0, Math.PI * 2); ctx.closePath(); ctx.fill();
  ctx.restore();
  if (typeof data.label === "string") {
    ctx.fillStyle = dark ? "#e2e8f0" : "#334155";
    ctx.fillText(data.label, data.x + data.size + 7, data.y + size / 3);
    if (note) {
      ctx.font = `${settings.labelWeight} ${small}px ${settings.labelFont}`;
      ctx.fillStyle = dark ? "#94a3b8" : "#64748b";
      ctx.fillText(note, data.x + data.size + 7, data.y + size / 3 + small + 3);
    }
  }
}

/** Node labels with an outline in the page colour, so light text stays readable where it crosses the light grey edges. */
function drawLabel(ctx: CanvasRenderingContext2D, data: any, settings: any) {
  if (!data.label) return;
  const size = settings.labelSize, x = data.x + data.size + 3, y = data.y + size / 3;
  ctx.font = `${settings.labelWeight} ${size}px ${settings.labelFont}`;
  ctx.lineJoin = "round"; ctx.lineWidth = 4;
  ctx.strokeStyle = isDark() ? "rgba(15,23,42,0.92)" : "rgba(255,255,255,0.85)";
  ctx.strokeText(data.label, x, y);
  ctx.fillStyle = isDark() ? "#e2e8f0" : "#334155";
  ctx.fillText(data.label, x, y);
}

type SizeBy = "edges" | "commits" | "lines" | "dependents";
type View = "all" | "deps";
type Reach = "near" | "dependents" | "dependencies";
type ColourBy = "repo" | "recency" | "language" | "churn" | "layer" | "needs" | "needed" | "kind" | "folder";
const LANG_COLOR: Record<string, string> = {
  Java: "#4a7fb5", JavaScript: "#c9a400", HTML: "#e0603a", XML: "#8b5cf6", Properties: "#7e92a4", Markdown: "#475569",
  Gradle: "#2f9e6f", YAML: "#d9468f", JSON: "#0ea5a5", CSS: "#a855f7", Text: "#94a3b8",
};
const LANG_OTHER = "#b6c2cf";
const LANG_SHARE = 0.2;      // the language filter keeps modules where the language is at least this share of their lines
const yearOf = (day: string) => +day.slice(0, 4);
const monthIdx = (m: string) => +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1;
const monthName = (i: number) => `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}`;
/** Old to new: slate to ZAP orange, both readable on the light and dark canvases. */
function ramp(t: number): string {
  const a = [0x6b, 0x7f, 0x94], b = [0xff, 0xa4, 0x00];
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t))).toString(16).padStart(2, "0")).join("");
}

/** Dependency depth, "folder" hues and the churn window for the extra colour modes. */
/** How an add-on is depended on: by hard dependencies only, by both kinds, only optionally, or not at all. */
const KIND_LABEL = { hard: "depended on (hard only)", both: "hard and optional", optional: "only optionally depended on", none: "not depended on" } as const;
const KIND_COLOR: Record<keyof typeof KIND_LABEL, string> = { hard: "#2b6cb0", both: "#8e5bd0", optional: "#e8590c", none: "#b6c2cf" };
const LAYER_COLOR = ["#4389ff", "#14a3b8", "#2f9e6f", "#e08e00", "#d94f70", "#8e5bd0"];
const FOLDER_COLOR = ["#4389ff", "#e08e00", "#2f9e6f", "#8e5bd0", "#d94f70", "#14a3b8", "#a3a82f", "#c46bb0"];
const RECENT_DAYS = 180;      // last activity colours by days since the last commit, up to this many
const daysSince = (newest: string, day: string) => Math.max(0, Math.round((Date.parse(newest) - Date.parse(day)) / 864e5));
const CHURN_MONTHS = 12;      // churn colours by commits in this many months up to the latest one in the data
const folderKey = (module: string, path: string) => {
  const rel = path.startsWith(pathOf(module) + "/") ? path.slice(pathOf(module).length + 1) : path;
  return rel.replace(/^src\/(main|test)\/(java|kotlin|resources|javahelp)\//, "").split("/").slice(0, 4).join("/");
};
const hashOf = (k: string) => [...k].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Every add-on needs ZAP core, though no build file says so, so counts and depth treat core as a dependency of each add-on module. */
const CORE_MODULE = "module:zaproxy:zap";
const EXT = (id: string) => `module:zap-extensions:addOns/${id}`;
/** Guided tours: each step sets the Graph's view through the address (the keys below are cleared first), with a sentence on what to look at. */
const TOUR_KEYS = ["view", "edges", "size", "colour", "sel", "focus", "reach", "hops", "exp", "find", "lang", "asof", "hide", "from", "to", "who", "whomode", "pr", "prfade"];
const TOURS: { id: string; title: string; steps: Step[] }[] = [
  { id: "deps", title: "How add-ons depend on each other", steps: [
    { note: "Each arrow runs from an add-on to an add-on it depends on, and bigger nodes are depended on by more add-ons. Modules with no dependency links are left out.", set: { view: "deps" } },
    { note: "Select a module to see its links. commonlib is the shared base: the table lists what it depends on (Out) and what depends on it (In).", set: { view: "deps", sel: EXT("commonlib") } },
    { note: "Locked on commonlib with Dependents (all levels): everything that would be affected by a change to it, through every level, and the rest faded.", set: { view: "deps", focus: EXT("commonlib"), reach: "dependents" } },
    { note: "Colour by longest dependency chain: the colour is how many add-ons are stacked below each one, so the deepest ones are the most exposed to change underneath them.", set: { view: "deps", colour: "layer" } },
  ] },
  { id: "optional", title: "Optional dependencies", steps: [
    { note: "Colour by how it is depended on: blue add-ons are needed by hard dependencies, purple by both kinds, orange only optionally, and grey by nothing.", set: { view: "deps", colour: "kind" } },
    { note: "ascanrules needs commonlib, network and oast, but uses custompayloads only through one extension, so that link is dashed (optional).", set: { view: "deps", colour: "kind", sel: EXT("ascanrules") } },
    { note: "spider is only ever depended on optionally: none of the add-ons that use it need it to load.", set: { view: "deps", colour: "kind", sel: EXT("spider") } },
  ] },
  { id: "recent", title: "Where the work is happening", steps: [
    { note: "Colour by recent commits: the darker the colour, the more commits in the last 12 months.", set: { colour: "churn", size: "commits" } },
    { note: "Colour by last activity: how many days before the newest commit each module was last changed (0 to 180).", set: { colour: "recency" } },
    { note: "Colour by main language shows what each module is mostly made of.", set: { colour: "language" } },
  ] },
  { id: "pr", title: "A pull request on the graph", steps: [
    { note: "A real pull request (kingthorin/neonmarker #74) asked of GitHub from your browser. The ZAP modules its code uses are named and enlarged, and the repository itself is the indigo node linked to them.", set: { pr: "kingthorin/neonmarker/74" } },
    { note: "Fade the other modules to see only what the pull request touches. Paste any GitHub pull request or repository in the box under the module list to try your own.", set: { pr: "kingthorin/neonmarker/74", prfade: "1" } },
  ] },
];
const TOUR_BTN = "flex items-center gap-1.5 px-3 py-1 rounded-md bg-indigo-600 text-white text-sm font-semibold border border-indigo-700 hover:bg-indigo-700 disabled:opacity-40 disabled:hover:bg-indigo-600";
const TRAIL_MAX = 10, NOTE_MAX = 300;
/** One step of a tour or a trail: the view to show (address parameters from TOUR_KEYS) and a note on what to look at. */
type Step = { note: string; set: Record<string, string> };
const esc = (t: string) => t.replace(/[%|;&=]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
/** A trail is in the address as `trail=<key>=<value>&<key>=<value>;<note>|...`, with only `% | ; & =` escaped inside values, so a link stays readable and carries the whole trail. */
const trailParam = (steps: Step[]) => steps.map(x => Object.entries(x.set).map(([k, v]) => `${k}=${esc(v)}`).join("&") + (x.note ? ";" + esc(x.note) : "")).join("|");
const decode = (t: string) => { try { return decodeURIComponent(t); } catch { return ""; } };   // a damaged piece is dropped
const parseTrail = (raw: string): Step[] => raw.split("|").filter(Boolean).slice(0, TRAIL_MAX).map(part => {
  const i = part.indexOf(";"), set: Record<string, string> = {};
  for (const kv of (i < 0 ? part : part.slice(0, i)).split("&")) { const j = kv.indexOf("="), k = kv.slice(0, j); if (j > 0 && TOUR_KEYS.includes(k)) set[k] = decode(kv.slice(j + 1)); }
  return { note: i < 0 ? "" : decode(part.slice(i + 1)).slice(0, NOTE_MAX), set };
});
/** A short description of a step's view, for a step with no note and for the trail editor. */
function describeStep(set: Record<string, string>): string {
  const parts = [set.pr ? `pull request ${set.pr.replace(/\/(\d+)$/, " #$1")}` : "", set.sel ? labelOf(set.sel) : "", set.focus ? `focus on ${labelOf(set.focus)}` : "", set.view === "deps" ? "add-on dependencies" : "", set.colour ? `colour: ${set.colour}` : "",
    set.lang ? `language ${set.lang}` : "", set.from && set.to ? `${set.from} to ${set.to}` : "", set.asof ? `as of ${set.asof}` : "", set.exp ? "expanded" : "", set.who ? `${set.whomode === "only" ? "only" : "including"} ${set.who}` : "", set.find ? `find "${set.find}"` : ""];
  return parts.filter(Boolean).join(", ") || "whole graph";
}
const TOUR_CLEAR = Object.fromEntries(TOUR_KEYS.map(k => [k, ""]));
const isAddOnModule = (id: string) => id.startsWith("module:zap-extensions:addOns/") || id === "module:zap-hud:src";

const repoOf = (id: string) => id.split(":")[1];
const pathOf = (id: string) => id.split(":").slice(2).join(":");
/** The single-project repositories, named in full wherever they are shown (their one module is src). */
const SINGLE_PROJECT = new Map([["zap-hud", "HUD add-on"], ["zest", "Zest"], ["browser-extension", "Browser extension"]]);
/** A repo with one module, named after the repo: its path is src (Gradle) or source (the browser extension). */
const isSingleProject = (id: string) => SINGLE_PROJECT.has(repoOf(id)) && (pathOf(id) === "src" || pathOf(id) === "source");
const short = (id: string) => (repoOf(id) === "zaproxy" ? `${pathOf(id)} (core)` : isSingleProject(id) ? SINGLE_PROJECT.get(repoOf(id))! : pathOf(id).replace(/^addOns\//, "")); // zap-hud's one module is its src directory

const TYPE_KINDS = new Set(["class", "interface", "enum", "record", "annotation_type"]);
const CODE_EDGES = new Set(["CALLS", "IMPORTS", "EXTENDS", "IMPLEMENTS"]); // edges that expanding a module replaces with type-level ones
const DOC_PREFIX = /^doc:[^:]+:/;   // doc:<repo>:<path>; help pages link to each other with REFERENCES edges
const TOP_TYPES = 40; // most connected types shown per expanded module

type Mode = "types" | "files";
const TOP_FILES = 40, TOP_DOCS = 20; // most connected source files and help pages shown per module expanded into files
interface Detail { types: string[]; rels: Relationship[]; total: number; files: string[]; totalFiles: number; fileOf: Map<string, string> }
const ownerType = (id: string) => id.split("#")[0];
const fnode = (m: string, path: string) => `fnode:${repoOf(m)}:${path}`;
const dnode = (m: string, path: string) => `dnode:${repoOf(m)}:${path}`;
const isFileNode = (id: string) => id.startsWith("fnode:");
const isDirNode = (id: string) => id.startsWith("dnode:");
const EXTERNAL = "#6366f1";   // a repository outside Atlas (from a pull request address): its node and links
const labelOf = (id: string) =>
  id.startsWith("module:") ? short(id)
  : id.startsWith("external:") ? pathOf(id)
  : isFileNode(id) ? pathOf(id).split("/").pop()!
  : isDirNode(id) ? pathOf(id).split("/").slice(-2).join("/")
  : ownerType(id).split(":").slice(2).join(":").split(".").pop()!;
interface DirTrie { path: string; dirs: Map<string, DirTrie>; files: string[] }

/** Structural edges for a module expanded into files: module -> directories -> files, single-child directory chains squashed. */
function fileTree(module: string, files: string[]): [string, string][] {
  const root: DirTrie = { path: pathOf(module), dirs: new Map(), files: [] };
  for (const f of files) {
    let node = root;
    for (const seg of f.slice(root.path.length + 1).split("/").slice(0, -1)) {
      const path = `${node.path}/${seg}`;
      node = node.dirs.get(seg) ?? node.dirs.set(seg, { path, dirs: new Map(), files: [] }).get(seg)!;
    }
    node.files.push(f);
  }
  const edges: [string, string][] = [];
  const emit = (node: DirTrie, parent: string) => {
    for (let child of node.dirs.values()) {
      while (child.dirs.size === 1 && child.files.length === 0) child = [...child.dirs.values()][0];
      edges.push([parent, dnode(module, child.path)]);
      emit(child, dnode(module, child.path));
    }
    for (const f of node.files) edges.push([parent, fnode(module, f)]);
  };
  emit(root, module);
  return edges;
}

interface Pair { a: string; b: string; weight: number; types: Record<string, number>; ab: number; ba: number }

type Kind = "type" | "file" | "dir";

/**
 * Pairs for the graph with some modules expanded, into their most connected types or files: their module-level
 * code edges are replaced by edges between those and the types, files or modules on the other side. A type or
 * file outside the shown set stands for its whole module.
 */
function expandedPairs(g: ModuleGraph, types: Set<string>, evidence: Set<string>, expanded: string[], modes: Record<string, Mode>,
                       detail: Map<string, Detail>, indexes: Record<string, ShardIndex>): { pairs: Pair[]; childParent: Map<string, string>; kinds: Map<string, Kind> } {
  const open = new Set(expanded.filter(m => detail.has(m)));
  const childParent = new Map<string, string>(), kinds = new Map<string, Kind>(), shownFiles = new Set<string>();
  const structure: [string, string][] = [];
  for (const m of open) {
    const d = detail.get(m)!;
    if (modes[m] === "files") {
      for (const f of d.files) { childParent.set(fnode(m, f), m); kinds.set(fnode(m, f), "file"); shownFiles.add(fnode(m, f)); }
      for (const [from, to] of fileTree(m, d.files)) {
        structure.push([from, to]);
        if (isDirNode(to)) { childParent.set(to, m); kinds.set(to, "dir"); }
      }
    } else {
      for (const t of d.types) { childParent.set(t, m); kinds.set(t, "type"); structure.push([m, t]); }
    }
  }
  const modulesOf = new Map<string, string[]>();
  for (const n of g.nodes) (modulesOf.get(repoOf(n)) ?? modulesOf.set(repoOf(n), []).get(repoOf(n))!).push(pathOf(n));
  const moduleOf = (symbol: string): string | null => {
    const [, repo, ...rest] = ownerType(symbol).split(":"), ix = indexes[repo];
    const at = ix?.s[rest.join(":")];
    if (at === undefined) return null;
    const key = ix.keys[at];
    const best = (modulesOf.get(repo) ?? []).filter(p => key === p || key.startsWith(p + "/")).sort((a, b) => b.length - a.length)[0];
    return best ? `module:${repo}:${best}` : null;
  };
  const nodeFor = (symbol: string): string | null => {
    const t = ownerType(symbol);
    if (DOC_PREFIX.test(t)) {                    // a help page: its file node if shown, else the module that holds it
      const repo = t.split(":")[1], p = t.replace(DOC_PREFIX, "");
      const mod = (modulesOf.get(repo) ?? []).filter(m => p.startsWith(m + "/")).sort((a, b) => b.length - a.length)[0];
      const id = mod ? `module:${repo}:${mod}` : null;
      return id && open.has(id) && modes[id] === "files" && shownFiles.has(fnode(id, p)) ? fnode(id, p) : id;
    }
    if (childParent.has(t)) return t;
    const m = moduleOf(symbol);
    if (m && open.has(m) && modes[m] === "files") {
      const path = detail.get(m)!.fileOf.get(t);
      if (path && shownFiles.has(fnode(m, path))) return fnode(m, path);
    }
    return m;
  };

  const by = new Map<string, Pair>();
  const add = (x: string, y: string, type: string, n: number) => {
    if (x === y) return;
    const flip = x > y, key = flip ? `${y}|${x}` : `${x}|${y}`;
    const p = by.get(key) ?? by.set(key, { a: flip ? y : x, b: flip ? x : y, weight: 0, types: {}, ab: 0, ba: 0 }).get(key)!;
    p.weight += n; p.types[type] = (p.types[type] ?? 0) + n;
    flip ? (p.ba += n) : (p.ab += n);
  };
  for (const [s, t, type, n, ev] of g.edges) {
    if (!types.has(type) || !evidence.has(ev)) continue;
    const a = g.nodes[s], b = g.nodes[t];
    if (CODE_EDGES.has(type) && (open.has(a) || open.has(b))) continue;
    add(a, b, type, n);
  }
  for (const [from, to] of structure) add(from, to, "CONTAINS", 1);
  const seen = new Set<string>();
  for (const m of open) {
    for (const r of detail.get(m)!.rels) {
      if (!(CODE_EDGES.has(r.type) || r.type === "REFERENCES") || !types.has(r.type) || !evidence.has(r.evidence_type)) continue;
      const key = `${r.source}|${r.target}|${r.type}|${r.source_line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = nodeFor(r.source), b = nodeFor(r.target);
      if (a && b && (r.type !== "REFERENCES" || isFileNode(a) || isFileNode(b))) add(a, b, r.type, 1);   // page links show only between shown pages
    }
  }
  return { pairs: [...by.values()], childParent, kinds };
}

/** Lighten a hex colour by mixing it toward white. Used for file and type child nodes. */
/** Mix a hex colour toward a target colour by `t` (0 = original, 1 = target). */
function mixColor(hex: string, target: [number, number, number], t: number): string {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const mix = (a: number, b2: number) => Math.round(a + (b2 - a) * t).toString(16).padStart(2, "0");
  return "#" + mix(r, target[0]) + mix(g, target[1]) + mix(b, target[2]);
}
// Expanded nodes differ from the module they branch from in lightness, which holds for every repo colour (a hue shift did not:
// the HUD's purple and the teal and purple targets sat too close to some repo colours). Types are a pale tint, files a darker shade.
const typeColor = (base: string) => mixColor(base, [255, 255, 255], 0.55);
const fileColor = (base: string) => mixColor(base, [0, 0, 0], 0.35);
// Directory nodes: neutral slate
const DIR_COLOR = "#94a3b8";

function buildGraph(nodes: string[], pairs: Pair[], typeParent: Map<string, string>, kinds: Map<string, Kind>, pos: Map<string, { x: number; y: number }>, first: boolean, hideIsolated = false): Graph {
  const g = new Graph({ type: "undirected" });
  const total = new Map<string, number>();
  for (const p of pairs) { total.set(p.a, (total.get(p.a) ?? 0) + p.weight); total.set(p.b, (total.get(p.b) ?? 0) + p.weight); }
  const place = (id: string, i: number) => {
    const known = pos.get(id);
    if (known) return known;
    const parent = pos.get(typeParent.get(id) ?? "");
    if (parent) { const ang = i * 2.399963; return { x: parent.x + 2 * Math.cos(ang), y: parent.y + 2 * Math.sin(ang) }; }
    const r = 10 + Math.sqrt(i) * 3, ang = i * 2.399963; // spiral start, so layouts are reproducible
    return { x: r * Math.cos(ang), y: r * Math.sin(ang) };
  };
  [...nodes, ...typeParent.keys()].filter(id => !hideIsolated || total.has(id)).forEach((id, i) => {
    const isChild = typeParent.has(id), base = REPO_COLOR[repoOf(isChild ? typeParent.get(id)! : id)] ?? "#7e92a4";
    const kind = kinds.get(id);
    const isDir = kind === "dir";
    const color = isDir ? DIR_COLOR : !isChild ? base : kind === "file" ? fileColor(base) : typeColor(base);
    if (id.startsWith("external:")) { g.addNode(id, { ...place(id, i), size: 14, label: labelOf(id), color: EXTERNAL, forceLabel: true, zIndex: 2 }); return; }
    const size = isDir ? 3.5 : isChild ? Math.min(9, 2.5 + Math.sqrt(total.get(id) ?? 0) * 0.35) : Math.min(22, 4 + Math.sqrt(total.get(id) ?? 0) * 0.5);
    g.addNode(id, { ...place(id, i), size: isSingleProject(id) ? Math.max(size, 10) : size,   // a one-module repo stays visible among the add-ons
      label: labelOf(id), color, ...(isSingleProject(id) ? { forceLabel: true, zIndex: 1 } : {}) });
  });
  for (const p of pairs) {
    if (!g.hasNode(p.a) || !g.hasNode(p.b)) continue;
    // A pair joined only by add-on dependencies in one direction is drawn as an arrow from the dependent to its dependency.
    const oneWayDeps = Object.keys(p.types).every(k => k === "DEPENDS_ON" || k === "OPTIONAL_DEPENDS_ON") && (p.types.DEPENDS_ON || p.types.OPTIONAL_DEPENDS_ON) && (p.ab === 0) !== (p.ba === 0);
    const [from, to] = oneWayDeps && p.ba > 0 ? [p.b, p.a] : [p.a, p.b];
    g.addEdge(from, to, { size: Math.min(6, (p.a.startsWith("external:") ? 1.8 : 0.6) + Math.log10(1 + p.weight)), w: 1 + Math.log10(1 + p.weight), color: p.a.startsWith("external:") ? EXTERNAL : p.types.CONTAINS ? "#d5dde6" : "#9fb3c8",
      ...(oneWayDeps ? { type: "arrow" } : {}), ...(p.types.OPTIONAL_DEPENDS_ON && !p.types.DEPENDS_ON ? { optional: true } : {}) });
  }
  forceAtlas2.assign(g, { iterations: first ? 1500 : 300, settings: { ...forceAtlas2.inferSettings(g), linLogMode: true, gravity: 0.6, scalingRatio: 8, edgeWeightInfluence: 1 }, getEdgeWeight: "w" });
  g.forEachNode((id, a) => pos.set(id, { x: a.x, y: a.y }));
  return g;
}

const chip = (on: boolean) =>
  `px-2 py-0.5 rounded text-xs border ${on ? "bg-zap-orange-deep text-white border-zap-orange-deep" : "bg-white text-slate-700 border-slate-300"}`;

interface TreeProps {
  modules: string[]; expanded: string[]; modes: Record<string, Mode>; detail: Map<string, Detail>;
  sel: string; faded: (id: string) => boolean; onSelect: (id: string) => void; onToggle: (id: string) => void; loading: string;
}

/** The modules, and the files, directories or types of expanded ones, as a nested list that mirrors the graph and works by keyboard. */
function TreePanel({ modules, expanded, modes, detail, sel, faded, onSelect, onToggle, loading }: TreeProps) {
  const [filter, setFilter] = useState("");
  const term = filter.trim().toLowerCase();
  const byRepo = new Map<string, string[]>();
  for (const m of modules) if (!term || short(m).toLowerCase().includes(term) || m === sel || expanded.includes(m)) (byRepo.get(repoOf(m)) ?? byRepo.set(repoOf(m), []).get(repoOf(m))!).push(m);
  const row = (id: string, depth: number, extra?: React.ReactNode) => (
    <li key={id}>
      <div className="flex items-center gap-1" style={{ paddingLeft: depth * 12 }}>
        {extra}
        <button className={`truncate text-left py-0.5 ${id === sel ? "font-semibold text-indigo-700" : faded(id) ? "text-slate-400" : "text-slate-700 hover:underline"}`}
          title={id.startsWith("module:") ? short(id) : pathOf(id)} aria-current={id === sel ? "true" : undefined} onClick={() => onSelect(id)}>{labelOf(id)}</button>
      </div>
    </li>
  );
  const children = (m: string): React.ReactNode => {
    const d = detail.get(m);
    if (!d || !expanded.includes(m)) return null;
    if (modes[m] !== "files") return <ul>{d.types.map(t => row(t, 2))}</ul>;
    const kids = new Map<string, string[]>();
    for (const [from, to] of fileTree(m, d.files)) (kids.get(from) ?? kids.set(from, []).get(from)!).push(to);
    const walk = (parent: string, depth: number): React.ReactNode[] => (kids.get(parent) ?? []).flatMap(c => [row(c, depth), ...walk(c, depth + 1)]);
    return <ul>{walk(m, 2)}</ul>;
  };
  return (
    <nav aria-label="Modules, files, and types" className="rounded-xl border border-slate-200 bg-white p-2 text-sm max-h-48 xl:max-h-[calc(60vh+2.5rem)] overflow-y-auto">
      <input type="search" placeholder="Filter modules…" aria-label="Filter the tree" value={filter} onChange={e => setFilter(e.target.value)}
        className="w-full mb-2 rounded border border-slate-200 bg-white px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-indigo-500" />
      {[...byRepo.entries()].map(([repo, mods]) => (
        <details key={repo} open={!!term || mods.some(m => expanded.includes(m) || m === sel) || mods.length <= 5}>
          <summary className="cursor-pointer font-semibold py-0.5">{repo} <span className="font-normal text-slate-400">({mods.length})</span></summary>
          <ul className="ml-1">
            {mods.map(m => (
              <li key={m}>
                <div className="flex items-center gap-1">
                  <button className="w-4 text-slate-500" aria-label={`${expanded.includes(m) ? "Collapse" : "Expand into files:"} ${short(m)}`} aria-expanded={expanded.includes(m)}
                    disabled={!!loading} onClick={() => onToggle(m)}>{loading === m ? "…" : expanded.includes(m) ? "▾" : "▸"}</button>
                  <button className={`truncate text-left py-0.5 ${m === sel ? "font-semibold text-indigo-700" : faded(m) ? "text-slate-400" : "text-slate-700 hover:underline"}`}
                    title={short(m)} aria-current={m === sel ? "true" : undefined} onClick={() => onSelect(m)}>{short(m)}</button>
                </div>
                {children(m)}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </nav>
  );
}

export default function CodeGraphView() {
  const [data, setData] = useState<ModuleGraph | null>(null);
  const [error, setError] = useState("");
  const [params, setParams] = useSearchParams();
  // The selected node, the pinned focus node and the expanded modules are in the URL (?sel=, ?focus=, ?exp=), so Back and Forward step through them
  // and a link restores the view. A new choice is a history entry; clearing a node that no longer exists replaces the entry.
  const update = (next: Record<string, string>, replace = false) => setParams(prev => {
    const q = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k);
    return q;
  }, { replace });
  const sel = params.get("sel") ?? "";
  const setSel = (v: string, replace = false) => update({ sel: v }, replace);
  const trailRaw = params.get("trail") ?? "";
  const trail = useMemo(() => parseTrail(trailRaw), [trailRaw]);
  const setTrail = (steps: Step[]) => put({ trail: trailParam(steps) });
  const captureView = (): Record<string, string> => Object.fromEntries(TOUR_KEYS.map(k => [k, params.get(k) ?? ""]).filter(([, v]) => v));
  const canCapture = TOUR_KEYS.some(k => params.get(k));      // on the plain default view there is nothing to capture
  const addStep = () => { if (trail.length < TRAIL_MAX) setTrail([...trail, { note: "", set: captureView() }]); };
  const tours = useMemo(() => [...TOURS, ...(trail.length ? [{ id: "trail", title: "Your trail", steps: trail }] : [])], [trail]);
  const [copied, setCopied] = useState(false);
  const copyTrail = () => {
    const u = new URL(window.location.href); u.search = new URLSearchParams({ trail: trailParam(trail) }).toString();
    navigator.clipboard?.writeText(u.toString()).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }, () => {});
  };
  const tour = tours.find(t => t.id === params.get("tour")), tourStep = tour ? Math.min(Math.max(0, +(params.get("step") ?? 0) || 0), tour.steps.length - 1) : 0;
  // Ending a tour puts the address back as it was when the tour began (kept for the tab, so a reload mid-tour still restores it).
  const startTour = (id: string) => {
    const q = new URLSearchParams(params); q.delete("tour"); q.delete("step");
    try { sessionStorage.setItem("atlas.tourOrigin", q.toString()); } catch { /* storage unavailable: the tour just ends in place */ }
    goTour(id, 0);
  };
  const leaveTour = (extra: Record<string, string> = {}) => {      // back to the address from before the tour (or, with no record of it, this one without the tour), plus `extra`
    let saved: string | null = null;
    try { saved = sessionStorage.getItem("atlas.tourOrigin"); sessionStorage.removeItem("atlas.tourOrigin"); } catch { /* ignore */ }
    const q = new URLSearchParams(saved ?? params); if (saved === null) { q.delete("tour"); q.delete("step"); }
    for (const [k, v] of Object.entries(extra)) v ? q.set(k, v) : q.delete(k);
    setParams(q, { replace: true });
  };
  const endTour = () => leaveTour();
  const endTourRef = useRef(endTour);        // the Esc handler is set up once per tour; it must end the tour with the current address, not the one when the tour began
  endTourRef.current = endTour;
  const goTour = (id: string, step: number) => {
    const t = tours.find(x => x.id === id);
    if (t) update({ ...TOUR_CLEAR, ...t.steps[step].set, tour: id, step: step ? String(step) : "" });
  };
  useEffect(() => {      // Esc ends the tour, unless it is meant for a field or a list that is open
    if (!tour) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key === "Escape" && !e.defaultPrevented && !(el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) && !document.querySelector('[role="dialog"]')) endTourRef.current();   // the search pop-up closes first
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour?.id]);
  const setSelRef = useRef(setSel);          // the canvas handlers are set up once; they must see the current address, not the one at set-up
  setSelRef.current = setSel;
  const [expanded, setExpanded] = useState<string[]>([]);
  const [modes, setModes] = useState<Record<string, Mode>>({});
  const [langRows, setLangRows] = useState<LanguageRow[]>([]);
  const [fileActivity, setFileActivity] = useState<FileActivity>({});
  const [detail, setDetail] = useState<Map<string, Detail>>(new Map());
  const [indexes, setIndexes] = useState<Record<string, ShardIndex>>({});
  const [loading, setLoading] = useState("");
  // The filters, size, colour, year and find box are in the URL too, so a link restores them. Defaults are left out of the address, and a change
  // replaces the entry (Back steps through selections, not through every chip). The view sets the defaults for edge types and size.
  const put = (next: Record<string, string>) => update(next, true);
  const view: View = params.get("view") === "deps" ? "deps" : "all";
  const listOf = (k: string, dflt: string[]) => { const raw = params.get(k); return raw == null ? dflt : raw === "none" ? [] : raw.split(",").filter(Boolean); };
  const encode = (v: Set<string>, dflt: string[], order: string[]) => (order.length === dflt.length && order.every(x => v.has(x) === dflt.includes(x)) ? "" : v.size ? order.filter(x => v.has(x)).join(",") : "none");
  const typesRaw = params.get("edges"), evidenceRaw = params.get("evidence"), hideRaw = params.get("hide");
  const typesDefault = view === "deps" ? ["DEPENDS_ON", "OPTIONAL_DEPENDS_ON"] : DEFAULT_TYPES;
  const types = useMemo(() => new Set(listOf("edges", typesDefault)), [typesRaw, view]);                 // eslint-disable-line react-hooks/exhaustive-deps
  const evidence = useMemo(() => new Set(listOf("evidence", EVIDENCE)), [evidenceRaw]);                  // eslint-disable-line react-hooks/exhaustive-deps
  const hiddenRepos = useMemo(() => new Set(listOf("hide", [])), [hideRaw]);                             // eslint-disable-line react-hooks/exhaustive-deps
  const setTypes = (v: Set<string>) => put({ edges: encode(v, typesDefault, TYPES) });
  const setEvidence = (v: Set<string>) => put({ evidence: encode(v, EVIDENCE, EVIDENCE) });
  const setHiddenRepos = (v: Set<string>) => put({ hide: [...v].join(",") });
  const chooseView = (v: View) => put({ view: v === "deps" ? "deps" : "", edges: "", size: "" });
  const oneOf = <T extends string>(k: string, ok: readonly T[], dflt: T): T => { const v = params.get(k) as T | null; return v && ok.includes(v) ? v : dflt; };
  const sizeBy = oneOf<SizeBy>("size", ["edges", "commits", "lines", "dependents"], view === "deps" ? "dependents" : "edges");
  const setSizeBy = (v: SizeBy) => put({ size: v === (view === "deps" ? "dependents" : "edges") ? "" : v });
  const colourBy = oneOf<ColourBy>("colour", ["repo", "recency", "language", "churn", "layer", "needs", "needed", "kind", "folder"], "repo");
  const setColourBy = (v: ColourBy) => put({ colour: v === "repo" ? "" : v });
  const lang = params.get("lang") ?? "";                       // "": any language
  const setLang = (v: string) => put({ lang: v });
  const find = params.get("find") ?? "";
  const setFind = (v: string) => put({ find: v });
  // Time has two parts. The period (?from=&to=, months) is the stretch being looked at: modules with no commits in it are faded. The cursor (?asof=,
  // a month inside the period; empty is its end) is the moment shown: modules whose first commit is later are faded. The sweep below the graph moves the cursor.
  const asof = /^\d{4}-\d{2}$/.test(params.get("asof") ?? "") ? params.get("asof")! : "";
  const setAsof = useCallback((v: string) => setParams(prev => { const q = new URLSearchParams(prev); v ? q.set("asof", v) : q.delete("asof"); return q.toString() === prev.toString() ? prev : q; }, { replace: true }), [setParams]);
  const monthParam = (k: string) => (/^\d{4}-\d{2}$/.test(params.get(k) ?? "") ? params.get(k)! : "");
  const fromParam = monthParam("from"), toParam = monthParam("to");
  const win = useMemo(() => (fromParam && toParam ? { from: fromParam, to: toParam } : null), [fromParam, toParam]);   // the URL is the state, so Back restores a cleared period
  const winBots = params.get("bots") === "1";
  const scope = useScope();                                    // contributor mode: only modules this person changed stay lit, whatever the period
  const setWinBots = (v: boolean) => put({ bots: v ? "1" : "" });
  const { pr: prData, mapping: prMap } = usePrOverlay();                   // a pull request in the address: only the modules it touches stay lit
  const prMods = prMap && prMap.modules.size > 0 ? prMap.modules : null;
  const prFade = params.get("prfade") === "1";                                    // fade the modules the pull request does not touch (otherwise it is shown among the rest)
  const [winCommits, setWinCommits] = useState<Map<string, number> | null>(null);   // module -> commits in the window; null: no window or not loaded
  const [activity, setActivity] = useState<Record<string, ModuleActivity>>({});
  const focusNode = params.get("focus") ?? "";                 // pinned centre node for focus mode
  const setFocusNode = (v: string | ((f: string) => string), replace = false) => update({ focus: typeof v === "function" ? v(focusNode) : v }, replace);
  const focusHops: 1 | 2 = params.get("hops") === "2" ? 2 : 1;
  const setFocusHops = (v: 1 | 2) => put({ hops: v === 2 ? "2" : "" });
  const focusHideUtilities = params.get("hubs") !== "0";
  const setFocusHideUtilities = (f: (h: boolean) => boolean) => put({ hubs: f(focusHideUtilities) ? "" : "0" });
  const reach = oneOf<Reach>("reach", ["near", "dependents", "dependencies"], "near");   // "near": hops; otherwise follow DEPENDS_ON through every level (blast radius)
  const setReach = (f: (r: Reach) => Reach) => put({ reach: f(reach) === "near" ? "" : f(reach) });
  const box = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);   // wraps the canvas; the sweep overlay is drawn in it
  const [side, setSide] = useState<HTMLDivElement | null>(null);   // beside it: the sweep's contributor names go here when there is room
  // A copy of Sigma's layers for the sweep's WebM recording. WebGL canvases are cleared once drawn to the screen, so the
  // copy is made straight after each render, and only while a recording is running.
  const snap = useRef<HTMLCanvasElement | null>(null);
  const underRef = useRef<HTMLCanvasElement | null>(null);
  const copyLayers = (s: Sigma) => {
    const layers = s.getCanvases();
    const base = layers.nodes;
    if (!base) return;
    const c = snap.current ?? (snap.current = document.createElement("canvas"));
    if (c.width !== base.width || c.height !== base.height) { c.width = base.width; c.height = base.height; }
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    if (underRef.current) ctx.drawImage(underRef.current, 0, 0, c.width, c.height);
    for (const k of ["edges", "nodes", "labels", "hovers"]) if (layers[k]) ctx.drawImage(layers[k], 0, 0, c.width, c.height);
  };
  const sweepSnapshot = useCallback(() => new Promise<HTMLCanvasElement | null>(resolve => {
    const s = sigma.current;
    if (!s) return resolve(null);
    const once = () => { s.off("afterRender", once); resolve(snap.current); };
    s.on("afterRender", once);                                  // runs after the handler that copies the layers
    s.refresh();
  }), []);
  const [sigmaKey, setSigmaKey] = useState(0);                 // bumped when a new Sigma is made, so listeners on its camera are set again
  const onView = useCallback((cb: () => void) => {
    const cam = sigma.current?.getCamera();
    cam?.on("updated", cb);
    return () => { cam?.off("updated", cb); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sigmaKey]);
  const sigma = useRef<Sigma | null>(null);
  const camera = useRef<any>(null);
  const positions = useRef(new Map<string, { x: number; y: number }>());
  const selRef = useRef("");
  selRef.current = sel;
  const months = useMemo(() => {
    const all = Object.values(activity).map(a => a.first.slice(0, 7)).sort();
    return all.length ? { min: all[0], max: Object.values(activity).map(a => a.last.slice(0, 7)).sort().pop()! } : null;
  }, [activity]);
  const newest = useMemo(() => Object.values(activity).map(a => a.last).sort().pop() ?? "", [activity]);
  const years = useMemo(() => {
    const all = Object.values(activity).flatMap(a => [yearOf(a.first), yearOf(a.last)]);
    return all.length ? { min: Math.min(...all), max: Math.max(...all) } : null;
  }, [activity]);
  const [timeline, setTimeline] = useState<Record<string, Record<string, number[]>> | null>(null);
  useEffect(() => { if (colourBy === "churn" && !timeline) loadModuleTimeline().then(setTimeline).catch(() => {}); }, [colourBy, timeline]);
  /** module id -> commits in the last CHURN_MONTHS months of the data, and the largest of them. */
  const churn = useMemo(() => {
    const by = new Map<string, number>();
    if (!timeline) return { by, max: 1 };
    const latest = Object.values(timeline).flatMap(m => Object.keys(m)).sort().pop() ?? "";
    const from = latest ? monthName(monthIdx(latest) - (CHURN_MONTHS - 1)) : "";
    for (const [id, months] of Object.entries(timeline)) by.set(id, Object.entries(months).reduce((n, [mo, v]) => (mo >= from ? n + v[0] : n), 0));
    return { by, max: Math.max(1, ...by.values()) };
  }, [timeline]);
  /** The optional-dependency chip decides whether counts and chains include dependencies only an extension needs. */
  const optionalOn = types.has("OPTIONAL_DEPENDS_ON");
  /** module id -> dependency depth: core is 0, an add-on with no add-on dependencies is 1, and so on (cycles stop the climb). Core counts as a dependency of every add-on. */
  const layers = useMemo(() => {
    const deps = new Map<string, string[]>();
    for (const [s, t, type] of data?.edges ?? []) if (type === "DEPENDS_ON" || (type === "OPTIONAL_DEPENDS_ON" && optionalOn)) deps.set(data!.nodes[s], [...(deps.get(data!.nodes[s]) ?? []), data!.nodes[t]]);
    for (const n of data?.nodes ?? []) if (isAddOnModule(n) && !deps.get(n)?.includes(CORE_MODULE)) deps.set(n, [...(deps.get(n) ?? []), CORE_MODULE]);
    const depth = new Map<string, number>(), busy = new Set<string>();
    const walk = (n: string): number => {
      if (depth.has(n)) return depth.get(n)!;
      if (busy.has(n)) return 0;
      busy.add(n);
      const d = Math.max(-1, ...(deps.get(n) ?? []).map(walk)) + 1;
      busy.delete(n); depth.set(n, d);
      return d;
    };
    (data?.nodes ?? []).forEach(walk);
    const optional = new Map<string, number>();
    for (const [s, , type] of data?.edges ?? []) if (type === "OPTIONAL_DEPENDS_ON") optional.set(data!.nodes[s], (optional.get(data!.nodes[s]) ?? 0) + 1);
    return { depth, optional, direct: new Map([...deps].map(([k, v]) => [k, new Set(v).size])), maxDirect: Math.max(1, ...[...deps.values()].map(v => new Set(v).size)), max: Math.max(0, ...depth.values()) };
  }, [data, optionalOn]);
  /** module id -> how many modules declare a dependency on it (add-on dependencies, from the module graph). */
  const dependents = useMemo(() => {
    const by = new Map<string, number>();
    const optional = new Map<string, number>();
    const hard = new Map<string, number>();
    for (const [, t, type] of data?.edges ?? []) {
      if (type === "DEPENDS_ON") hard.set(data!.nodes[t], (hard.get(data!.nodes[t]) ?? 0) + 1);
      if (type === "DEPENDS_ON" || (type === "OPTIONAL_DEPENDS_ON" && optionalOn)) by.set(data!.nodes[t], (by.get(data!.nodes[t]) ?? 0) + 1);
      if (type === "OPTIONAL_DEPENDS_ON") optional.set(data!.nodes[t], (optional.get(data!.nodes[t]) ?? 0) + 1);
    }
    const declared = new Set((data?.edges ?? []).filter(e => e[2] === "DEPENDS_ON" && data!.nodes[e[1]] === CORE_MODULE).map(e => data!.nodes[e[0]]));
    by.set(CORE_MODULE, (by.get(CORE_MODULE) ?? 0) + (data?.nodes ?? []).filter(n => isAddOnModule(n) && !declared.has(n)).length);
    hard.set(CORE_MODULE, Math.max(1, hard.get(CORE_MODULE) ?? 0));   // core is a hard dependency of every add-on
    return { by, optional, hard, max: Math.max(1, ...by.values()) };
  }, [data, optionalOn]);
  const maxOf = useMemo(() => ({
    commits: Math.max(1, ...Object.values(activity).map(a => a.commits)), lines: Math.max(1, ...Object.values(activity).map(a => a.lines)),
  }), [activity]);

  const maxFile = useMemo(() => {
    const all = Object.values(fileActivity).flatMap(r => Object.values(r));
    return { commits: Math.max(1, ...all.map(a => a[2])), lines: Math.max(1, ...all.map(a => a[3])) };
  }, [fileActivity]);

  /** module id -> language -> share of the module's lines; the dominant language of each module. */
  const langs = useMemo(() => {
    const lines = new Map<string, Map<string, number>>();
    for (const r of langRows) if (r.module) {
      const id = `module:${r.repository}:${r.module}`, m = lines.get(id) ?? lines.set(id, new Map()).get(id)!;
      m.set(r.language, (m.get(r.language) ?? 0) + r.lines);
    }
    const share = new Map<string, Map<string, number>>(), dominant = new Map<string, string>(), all = new Map<string, number>();
    for (const [id, m] of lines) {
      const total = [...m.values()].reduce((a, b) => a + b, 0) || 1;
      share.set(id, new Map([...m].map(([l, n]) => [l, n / total] as const)));
      dominant.set(id, [...m].sort((a, b) => b[1] - a[1])[0][0]);
      for (const [l, n] of m) all.set(l, (all.get(l) ?? 0) + n);
    }
    return { share, dominant, options: [...all].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([l]) => l) };
  }, [langRows]);

  useEffect(() => {
    if (!win && !scope) { setWinCommits(null); return; }
    let live = true;
    const range = win ?? { from: "2010-01", to: `${new Date().getFullYear()}-12` };
    const mine = scope ? new Set(scope.names.map(n => n.toLowerCase())) : null;
    const y0 = +range.from.slice(0, 4), y1 = +range.to.slice(0, 4);
    Promise.all(Array.from({ length: Math.max(0, y1 - y0 + 1) }, (_, i) => loadAuthorModules(y0 + i))).then(parts => {
      if (!live) return;
      const by = new Map<string, number>();
      for (const part of parts) for (const [m, rows] of Object.entries(part)) {
        if (m < range.from || m > range.to) continue;
        for (const [who, mod, n] of rows) if (mine ? mine.has(who.toLowerCase()) : (winBots || !isBot(who))) by.set(mod, (by.get(mod) ?? 0) + n);
      }
      setWinCommits(by);
    });
    return () => { live = false; };
  }, [win, winBots, scope]);

  useEffect(() => {
    loadModuleGraph().then(setData).catch(e => setError(e.message));
    loadModuleActivity().then(setActivity).catch(() => {});
    loadLanguages().then(setLangRows).catch(() => {});
  }, []);

  const effectiveEvidence = useMemo(
    () => (focusNode && focusHideUtilities ? new Set([...evidence].filter(e => e !== "syntactic")) : evidence),
    [evidence, focusNode, focusHideUtilities]);
  const { pairs, childParent: typeParent, kinds } = useMemo(
    () => (data ? expandedPairs(data, types, effectiveEvidence, expanded, modes, detail, indexes)
      : { pairs: [] as Pair[], childParent: new Map<string, string>(), kinds: new Map<string, Kind>() }),
    [data, types, effectiveEvidence, expanded, modes, detail, indexes]);
  const styleRef = useRef<any>({});
  styleRef.current = { prMods, prFade, optionalOn, newest, churn, layers, dependents, sizeBy, colourBy, asof, winCommits, activity, years, maxOf, typeParent, kinds, fileActivity, maxFile, lang, langs, hiddenRepos };
  // A repository Atlas does not hold becomes a node of its own, joined to the ZAP modules its Java code imports from.
  const external = useMemo(() => {
    if (!prData || !prMap || prMap.known || prMap.uses.size === 0) return null;
    const id = `external:${prData.repo}:${prData.repo}${prData.number ? ` (PR ${prData.number})` : ""}`;
    return { id, pairs: [...prMap.uses].map(([m, u]) => ({ a: id, b: m, weight: u.types.reduce((n, [, c]) => n + c, 0), types: { IMPORTS: u.types.length }, ab: u.types.length, ba: 0 }) as Pair) };
  }, [prData, prMap]);
  const graph = useMemo(
    () => (data ? buildGraph(external ? [...data.nodes, external.id] : data.nodes, external ? [...pairs, ...external.pairs] : pairs, typeParent, kinds, positions.current, positions.current.size === 0, view === "deps") : null),
    [data, pairs, typeParent, kinds, view, external]);

  /** Activity of a node: a file's own, or that of the module a type or directory belongs to. */
  const actOf = (n: string): ModuleActivity | null => {
    const st = styleRef.current;
    if (st.kinds.get(n) === "file") {
      const a = st.fileActivity[repoOf(n)]?.[pathOf(n)];
      if (a) return { first: a[0], last: a[1], commits: a[2], lines: a[3] };
    }
    return st.activity[st.typeParent.get(n) ?? n] ?? null;
  };
  /** Is a node filtered out: its repository hidden, its module short of the chosen language, or outside the chosen year? */
  const isFaded = (n: string): boolean => {
    const st = styleRef.current, owner = st.typeParent.get(n) ?? n;
    if (st.hiddenRepos.has(repoOf(owner))) return true;
    if (st.lang && owner.startsWith("module:") && (st.langs.share.get(owner)?.get(st.lang) ?? 0) < LANG_SHARE) return true;
    if (st.winCommits && owner.startsWith("module:") && !st.winCommits.has(owner)) return true;
    if (st.prMods && st.prFade && owner.startsWith("module:") && !st.prMods.has(owner)) return true;
    const act = actOf(n);
    return !!st.asof && !!act && act.first.slice(0, 7) > st.asof;
  };
  const sweepColor = useCallback((id: string) => REPO_COLOR[repoOf(id)] ?? "#7e92a4", []);
  /** Size by activity, colour by recency, and fade by year, applied on top of the graph's own attributes. */
  /** The value behind a node's colour, shown under its name on hover. */
  const noteOf = (n: string): string => {
    const st = styleRef.current, kind = st.kinds.get(n), owner = st.typeParent.get(n) ?? n;
    switch (st.colourBy) {
      case "language": return (st.langs.dominant.get(owner) ?? "no code") + (kind ? "" : " (main language)");
      case "churn": return kind ? "" : `${st.churn.by.get(n) ?? 0} commits in the last ${CHURN_MONTHS} months`;
      case "layer": {
        const d = st.layers.depth.get(owner);
        if (kind || d == null) return "";
        return d === 0 ? "the core every add-on needs" : d === 1 ? "no add-on dependencies, only core" : `longest add-on dependency chain: ${d - 1} ${d === 2 ? "add-on" : "add-ons"} below it`;
      }
      case "needs": {
        const k = st.layers.direct.get(owner) ?? 0, o = st.layers.optional.get(owner) ?? 0;
        return kind ? "" : isAddOnModule(owner) ? `depends on core and ${k - 1} ${k === 2 ? "add-on" : "add-ons"}${o ? ` (${o} optional${st.optionalOn ? "" : ", not counted"})` : ""}` : "depends on nothing";
      }
      case "kind": return kind ? "" : KIND_LABEL[kindOf(owner)] + ((st.dependents.optional.get(owner) ?? 0) ? ` (${st.dependents.hard.get(owner) ?? 0} hard, ${st.dependents.optional.get(owner)} optional)` : "");
      case "needed": {
        const k = st.dependents.by.get(owner) ?? 0, o = st.dependents.optional.get(owner) ?? 0;
        return kind ? "" : `${k} add-ons depend on it${o ? ` (${o} optionally${st.optionalOn ? ", counted" : ", not counted"})` : ""}`;
      }
      case "recency": { const a = actOf(n); return a ? `last commit ${a.last}, ${daysSince(st.newest, a.last)} days before the newest` : ""; }
      case "folder": return kind === "file" || kind === "dir" ? folderKey(owner, kind === "dir" ? pathOf(n) : pathOf(n).split("/").slice(0, -1).join("/")) : repoOf(owner);
      default: return repoOf(owner);
    }
  };
  const kindOf = (n: string): keyof typeof KIND_LABEL => {
    const h = styleRef.current.dependents.hard.get(n) ?? 0, o = styleRef.current.dependents.optional.get(n) ?? 0;
    return h && o ? "both" : h ? "hard" : o ? "optional" : "none";
  };
  const styleNode = (n: string, d: any) => { const out = styleCore(n, d); return out.label === "" && out.zIndex === -1 ? out : { ...out, note: noteOf(n) }; };
  const styleCore = (n: string, d: any) => {
    const st = styleRef.current, kind = st.kinds.get(n), act = actOf(n);
    let out = d;
    if (st.sizeBy === "dependents" && !kind) out = { ...out, size: 3 + 19 * Math.sqrt((st.dependents.by.get(n) ?? 0) / st.dependents.max) };
    if (!act) return isFaded(n) ? { ...out, color: isDark() ? "#2a3548" : "#e6ecf2", label: "", zIndex: -1 } : out;
    const by = st.sizeBy as "commits" | "lines";
    const byActivity = st.sizeBy === "commits" || st.sizeBy === "lines";
    if (byActivity && !kind) out = { ...out, size: 3 + 19 * Math.sqrt(act[by] / st.maxOf[by]) };
    if (byActivity && kind === "file") out = { ...out, size: 2.5 + 7 * Math.sqrt(act[by] / st.maxFile[by]) };
    if (st.colourBy === "language" && (!kind || kind === "file")) {
      const dom = st.langs.dominant.get(st.typeParent.get(n) ?? n);
      const c = dom && LANG_COLOR[dom] || LANG_OTHER;
      out = { ...out, color: kind ? fileColor(c) : c };
    }
    if (st.colourBy === "churn" && !kind) out = { ...out, color: ramp(Math.sqrt((st.churn.by.get(n) ?? 0) / st.churn.max)) };
    if (st.colourBy === "needs" && !kind) out = { ...out, color: ramp(Math.sqrt((st.layers.direct.get(n) ?? 0) / st.layers.maxDirect)) };
    if (st.colourBy === "needed" && !kind) out = { ...out, color: ramp(Math.sqrt((st.dependents.by.get(n) ?? 0) / st.dependents.max)) };
    if (st.colourBy === "kind" && !kind) out = { ...out, color: KIND_COLOR[kindOf(n)] };
    if (st.colourBy === "layer" && !kind) out = { ...out, color: LAYER_COLOR[Math.min(st.layers.depth.get(n) ?? 0, LAYER_COLOR.length - 1)] };
    if (st.colourBy === "folder" && (kind === "file" || kind === "dir")) {
      const c = FOLDER_COLOR[hashOf(folderKey(st.typeParent.get(n)!, kind === "dir" ? pathOf(n) : pathOf(n).split("/").slice(0, -1).join("/"))) % FOLDER_COLOR.length];
      out = { ...out, color: kind === "file" ? fileColor(c) : c };
    }
    if (st.colourBy === "recency" && st.years && (!kind || kind === "file"))
      out = { ...out, color: (c => kind ? fileColor(c) : c)(ramp(1 - Math.min(RECENT_DAYS, daysSince(st.newest, act.last)) / RECENT_DAYS)) };
    if (isFaded(n)) out = { ...out, color: isDark() ? "#2a3548" : "#e6ecf2", label: "", zIndex: -1 };
    else if (st.prMods?.has(st.typeParent.get(n) ?? n)) out = { ...out, forceLabel: true, zIndex: 1, ...(st.prFade ? {} : { size: out.size * 1.3 }) };   // a module the pull request touches is always named
    return out;
  };

  const focusSet = useMemo(() => {
    if (!graph || !focusNode || !graph.hasNode(focusNode)) return null;
    const isHub = (n: string) => graph.degree(n) >= (typeParent.has(n) ? 25 : 35);
    const dist = new Map<string, number>([[focusNode, 0]]);
    const queue = [focusNode];
    if (reach !== "near" && data && focusNode.startsWith("module:")) {
      // Blast radius: DEPENDS_ON edges run from the dependent to its dependency; follow them one way through all levels.
      const next = new Map<string, string[]>();
      for (const [s, t, type] of data.edges) {
        if (type !== "DEPENDS_ON" && !(type === "OPTIONAL_DEPENDS_ON" && types.has(type))) continue;
        const [from, to] = reach === "dependents" ? [data.nodes[t], data.nodes[s]] : [data.nodes[s], data.nodes[t]];
        (next.get(from) ?? next.set(from, []).get(from)!).push(to);
      }
      for (let i = 0; i < queue.length; i++) {
        const u = queue[i];
        for (const v of next.get(u) ?? []) {
          if (dist.has(v) || !graph.hasNode(v) || isFaded(v)) continue;
          dist.set(v, dist.get(u)! + 1);
          queue.push(v);
        }
      }
      return dist;
    }
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i], d = dist.get(u)!;
      if (d >= focusHops) continue;
      graph.forEachNeighbor(u, v => {
        if (dist.has(v) || isFaded(v)) return;
        if (focusHideUtilities && v !== focusNode && isHub(v)) return;
        dist.set(v, d + 1);
        queue.push(v);
      });
    }
    return dist;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, data, reach, focusNode, focusHops, focusHideUtilities, hiddenRepos, lang, asof, winCommits, prMods, prFade, activity, fileActivity, langs, typeParent, kinds]);
  const focusRef = useRef<{ node: string; set: Map<string, number> | null }>({ node: "", set: null });
  focusRef.current = { node: focusNode, set: focusSet };
  const focusModules = useMemo(() => {
    if (!focusSet) return null;
    const mods = new Set<string>();
    for (const id of focusSet.keys()) if (id.startsWith("module:")) mods.add(id);
    return mods;
  }, [focusSet]);
  /** Extent of the drawn nodes in viewport pixels: centre and half-width, half-height. */
  const nodeBounds = useCallback(() => {
    const s = sigma.current, g = s?.getGraph();
    if (!s || !g || !g.order) return null;
    const foc = focusRef.current.set;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    g.forEachNode((n, a) => {
      if ((foc && !foc.has(n)) || isFaded(n)) return;
      const p = s.graphToViewport({ x: a.x, y: a.y });
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    });
    if (!Number.isFinite(x0)) return null;
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: Math.max(20, (x1 - x0) / 2), ry: Math.max(20, (y1 - y0) / 2) };
  // eslint-disable-next-line react-hooks/exhaustive-deps
    // asof is left out of the dependencies: the sweep moves it every month, and a new function each time would restart the sweep's animation
  }, [focusSet, hiddenRepos, lang, winCommits, prMods, prFade]);
  /** Resize to the container, then zoom out just enough to leave a margin round the nodes for the sweep's contributors. */
  const fitSweep = useCallback(() => {
    const s = sigma.current;
    if (!s) return;
    s.resize();
    const b = nodeBounds(), { width, height } = s.getDimensions();
    const k = b ? Math.min((width / 2 - 80) / b.rx, (height / 2 - 50) / b.ry, 1) : 1;
    if (k < 1) s.getCamera().animate({ ratio: s.getCamera().ratio / k }, { duration: reduceMotion() ? 0 : 300 }); else s.refresh();
  }, [nodeBounds]);
  // For the sweep overlay: where a module is drawn now (null if it is not shown), kept stable so the animation is not restarted by renders.
  const sweepPosition = useCallback((id: string) => {
    const s = sigma.current, g = s?.getGraph();
    if (!s || !g || !g.hasNode(id) || !id.startsWith("module:") || isFaded(id)) return null;
    const foc = focusRef.current.set;
    if (foc && !foc.has(id)) return null;
    const cur = selRef.current;   // a selection mutes everything but its neighbours (core selected: nothing is muted)
    if (!foc && cur && cur !== CORE_MODULE && g.hasNode(cur) && id !== cur && !g.hasEdge(cur, id)) return null;
    const a = g.getNodeAttributes(id);
    return s.graphToViewport({ x: a.x, y: a.y });
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusSet, hiddenRepos, lang, winCommits, prMods, prFade, sel]);

  useEffect(() => {
    if (!graph || !box.current) return;
    const s = new Sigma(graph, box.current, {
      zIndex: true, labelRenderedSizeThreshold: 7, defaultDrawNodeHover: drawHover, defaultDrawNodeLabel: drawLabel, labelColor: { color: isDark() ? "#e2e8f0" : "#334155" }, renderEdgeLabels: false, edgeProgramClasses: { arrow: EdgeArrowProgram },
      nodeReducer: (n, raw) => {
        const cur = selRef.current, foc = focusRef.current;
        let d = styleNode(n, raw);
        // Faded nodes (period, sweep, contributor, pull request) go on the layer under the links too, so links run over them.
        if (d.zIndex === -1 && d.label === "") d = { ...d, mutedColor: d.color, color: "rgba(0,0,0,0)", muted: true };
        if (foc.set) {
          const hop = foc.set.get(n);
          if (hop === undefined) return { ...d, hidden: true };
          if (n === foc.node) return { ...d, highlighted: true, zIndex: 3 };
          if (n === cur) return { ...d, highlighted: true, zIndex: 2 };
          return { ...d, zIndex: hop === 1 ? 1 : 0 };
        }
        if (!cur) return d;
        if (n === cur) return { ...d, highlighted: true, zIndex: 2 };
        // Selecting a module (other than core, which links to everything): its neighbours get labels, and the rest are painted
        // on a layer under the links (see `under`), so the links are not hidden by them. A transparent node still takes clicks.
        if (graph.hasNode(cur) && graph.hasEdge(cur, n)) return { ...d, zIndex: 1, ...(cur === CORE_MODULE ? {} : { forceLabel: true }) };
        const dim = isDark() ? "#334155" : "#c3cdd9";
        return cur === CORE_MODULE ? { ...d, color: dim, label: "", zIndex: 0 } : { ...d, color: "rgba(0,0,0,0)", label: "", zIndex: 0, muted: true, mutedColor: dim };
      },
      edgeReducer: (e, d) => { const r = edgeStyle(e, d); return d.optional ? { ...r, hidden: true } : r; },   // optional links are drawn dashed on `under`
    });
    function edgeStyle(e: string, d: any): any {
        if (!graph) return d;
        const cur = selRef.current, foc = focusRef.current;
        if (graph.extremities(e).some(n => isFaded(n))) return { ...d, hidden: true };
        if (foc.set) {
          if (graph.extremities(e).some(n => !foc.set!.has(n))) return { ...d, hidden: true };
          const active = cur && graph.hasExtremity(e, cur) ? cur : foc.node;
          return graph.hasExtremity(e, active) ? { ...d, color: "#00549e", size: d.size + 1 } : d;
        }
        return !cur ? d : graph.hasExtremity(e, cur) ? { ...d, color: "#00549e", size: d.size + 1 } : { ...d, hidden: true };
    }
    // A canvas under Sigma's links: the muted nodes of a selection, then the dashed optional-dependency links.
    const under = document.createElement("canvas");
    under.style.cssText = "position:absolute;inset:0;pointer-events:none";
    const edgesLayer = s.getCanvases().edges;
    edgesLayer.parentElement!.insertBefore(under, edgesLayer);
    underRef.current = under;
    const paintUnder = () => {
      const { width, height } = s.getDimensions(), r = edgesLayer.width / width || 1, ctx = under.getContext("2d")!;
      if (under.width !== edgesLayer.width || under.height !== edgesLayer.height) { under.width = edgesLayer.width; under.height = edgesLayer.height; }
      under.style.width = `${width}px`; under.style.height = `${height}px`;
      ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, width, height);
      graph.forEachNode(n => {
        const d: any = s.getNodeDisplayData(n);
        if (!d || d.hidden || !d.muted) return;
        const p = s.framedGraphToViewport(d);
        ctx.fillStyle = d.mutedColor; ctx.beginPath(); ctx.arc(p.x, p.y, s.scaleSize(d.size), 0, 2 * Math.PI); ctx.fill();
      });
      graph.forEachEdge((e, a, src, tgt) => {
        if (!a.optional) return;
        const d = edgeStyle(e, a);
        const from: any = s.getNodeDisplayData(src), to: any = s.getNodeDisplayData(tgt);
        if (d.hidden || !from || !to || from.hidden || to.hidden) return;
        const p = s.framedGraphToViewport(from), q = s.framedGraphToViewport(to);
        const len = Math.hypot(q.x - p.x, q.y - p.y) || 1, ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
        const tip = s.scaleSize(to.size) + 1, head = a.type === "arrow" ? 6 + d.size : 0, lw = Math.max(1.2, d.size);
        ctx.strokeStyle = ctx.fillStyle = d.color; ctx.lineWidth = lw; ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x - ux * (tip + head), q.y - uy * (tip + head)); ctx.stroke();
        if (head) {
          ctx.setLineDash([]); ctx.beginPath();
          const bx = q.x - ux * (tip + head), by = q.y - uy * (tip + head);
          ctx.moveTo(q.x - ux * tip, q.y - uy * tip); ctx.lineTo(bx - uy * head * 0.45, by + ux * head * 0.45); ctx.lineTo(bx + uy * head * 0.45, by - ux * head * 0.45); ctx.fill();
        }
      });
      ctx.setLineDash([]);
    };
    s.on("afterRender", paintUnder);
    if (camera.current) s.getCamera().setState(camera.current); // keep the view when the graph changes
    s.on("clickNode", ({ node }) => setSelRef.current(node === selRef.current ? "" : node));
    s.on("clickStage", () => setSelRef.current(""));
    s.on("enterNode", () => { if (box.current) box.current.style.cursor = "pointer"; });
    s.on("leaveNode", () => { if (box.current) box.current.style.cursor = ""; });
    const theme = new MutationObserver(() => { s.setSetting("labelColor", { color: isDark() ? "#e2e8f0" : "#334155" }); });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    s.on("afterRender", () => { if (document.documentElement.dataset.recording) copyLayers(s); });
    sigma.current = s; setSigmaKey(k => k + 1);
    // Sigma only notices a window resize. The container also changes size with the full-width toggle and the names column,
    // so watch it and let Sigma fit itself to the new size (the graph stays centred).
    const watch = new ResizeObserver(() => { s.resize(); s.refresh(); });
    watch.observe(box.current);
    return () => { camera.current = s.getCamera().getState(); watch.disconnect(); theme.disconnect(); s.kill(); under.remove(); underRef.current = null; sigma.current = null; };
  }, [graph]);

  useEffect(() => { sigma.current?.refresh(); }, [sel, focusSet, sizeBy, colourBy, churn, layers, dependents, optionalOn, asof, winCommits, prMods, prFade, activity, fileActivity, lang, hiddenRepos, langs]);
  // Expanded modules: "id" for types, "id~files" for files, separated by "|". The URL is the state; this brings the view in line with it.
  const expParam = params.get("exp") ?? "";
  const wanted = useMemo(() => expParam ? expParam.split("|").map(e => { const [id, m] = e.split("~"); return [id, (m === "files" ? "files" : "types") as Mode] as const; }) : [], [expParam]);
  const pending = !!data && wanted.some(([id, m]) => data.nodes.includes(id) && (!expanded.includes(id) || modes[id] !== m)) || loading !== "";
  const setExp = (list: readonly (readonly [string, Mode])[]) => update({ exp: list.map(([id, m]) => (m === "files" ? `${id}~files` : id)).join("|") });
  // Stale ids are dropped only once nothing is still being restored, and replace the entry instead of adding one.
  useEffect(() => { if (!pending && sel && graph && !graph.hasNode(sel)) setSel("", true); }, [graph, sel, pending]);
  useEffect(() => { if (!pending && focusNode && graph && !graph.hasNode(focusNode)) setFocusNode("", true); }, [graph, focusNode, pending]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "f") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (focusNode) { e.preventDefault(); setFocusNode(""); }
      else if (sel) { e.preventDefault(); setFocusNode(sel); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusNode, sel]);

  const expand = async (id: string, mode: Mode = "types") => {
    const done = () => { setModes(m => ({ ...m, [id]: mode })); setExpanded(e => (e.includes(id) ? e : [...e, id])); };
    if (mode === "files" && !Object.keys(fileActivity).length) loadFileActivity().then(setFileActivity).catch(() => {});
    if (detail.has(id)) { done(); return; }
    setLoading(id);
    try {
      const repo = repoOf(id), path = pathOf(id);
      const [symbols, out, inc, ...ix] = await Promise.all([
        loadModuleSymbols(repo, path), loadModuleRelationships(repo, path), loadModuleIncoming(repo, path),
        ...[...new Set(data!.nodes.map(repoOf))].map(r => loadShardIndex(r).then(i => [r, i] as const)),
      ]);
      setIndexes(Object.fromEntries(ix));
      const rels = [...out, ...inc];
      const typeIds = new Set(symbols.filter(s => TYPE_KINDS.has(s.kind)).map(s => s.id));
      const fileOf = new Map<string, string>(symbols.map(s => [s.id, filePathOf(s.file)] as const));
      const degree = new Map<string, number>(), fileDegree = new Map<string, number>();
      for (const r of rels) if (CODE_EDGES.has(r.type)) for (const e of [r.source, r.target]) {
        const t = ownerType(e), f = fileOf.get(t);
        if (typeIds.has(t)) degree.set(t, (degree.get(t) ?? 0) + 1);
        if (f) fileDegree.set(f, (fileDegree.get(f) ?? 0) + 1);
      }
      const inModule = (p: string) => p === path || p.startsWith(path + "/");
      const docDegree = new Map<string, number>();
      for (const r of rels) if (r.type === "REFERENCES") for (const e of [r.source, r.target]) {
        const p = DOC_PREFIX.test(e) ? e.replace(DOC_PREFIX, "") : "";
        if (p && inModule(p)) docDegree.set(p, (docDegree.get(p) ?? 0) + 1);
      }
      const docs = [...docDegree.keys()].sort((a, b) => docDegree.get(b)! - docDegree.get(a)!).slice(0, TOP_DOCS);
      const top = [...typeIds].filter(t => degree.has(t)).sort((a, b) => degree.get(b)! - degree.get(a)!).slice(0, TOP_TYPES);
      const files = [...[...fileDegree.keys()].sort((a, b) => fileDegree.get(b)! - fileDegree.get(a)!).slice(0, TOP_FILES), ...docs];
      setDetail(d => new Map(d).set(id, { types: top, rels, total: typeIds.size, files, totalFiles: new Set(fileOf.values()).size + docDegree.size, fileOf }));
      done();
    } catch (e: any) { setError(e.message); } finally { setLoading(""); }
  };
  const collapse = (id: string) => setExp(wanted.filter(([w]) => w !== id));
  const goExpand = (id: string, mode: Mode) => setExp([...wanted.filter(([w]) => w !== id), [id, mode]]);
  useEffect(() => {                                              // bring the view in line with ?exp= (a link, Back or Forward)
    if (!data || loading) return;
    setExpanded(e => (e.every(id => wanted.some(([w]) => w === id)) ? e : e.filter(id => wanted.some(([w]) => w === id))));
    const next = wanted.find(([id, m]) => data.nodes.includes(id) && (!expanded.includes(id) || modes[id] !== m));
    if (next) expand(next[0], next[1]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, wanted, loading, expanded, modes]);

  const zoom = (f: number) => {
    const cam = sigma.current?.getCamera();
    if (cam) cam.animate({ ratio: cam.ratio / f }, { duration: reduceMotion() ? 0 : 200 });
  };
  const resetView = () => sigma.current?.getCamera().animate({ x: 0.5, y: 0.5, ratio: 1 }, { duration: reduceMotion() ? 0 : 200 });
  /** Back to the whole graph: every filter, colour, selection, period, tour and overlay is cleared (the tab and your trail stay). */
  const KEEP = ["tab", "trail"];
  const changed = [...params.keys()].some(k => !KEEP.includes(k));
  const resetAll = () => { setParams(prev => new URLSearchParams([...prev].filter(([k]) => KEEP.includes(k))), { replace: true }); resetView(); };

  const neighbours = useMemo(() => {
    if (!sel) return [];
    return pairs.filter(p => p.a === sel || p.b === sel).map(p => {
      const other = p.a === sel ? p.b : p.a;
      return { other, out: p.a === sel ? p.ab : p.ba, inc: p.a === sel ? p.ba : p.ab, types: p.types, weight: p.weight };
    }).sort((x, y) => y.weight - x.weight);
  }, [pairs, sel]);

  if (error) return <ErrorBox message={error} />;
  if (!data || !graph) return <Loading />;
  const toggle = (t: string) => { const n = new Set(types); n.has(t) ? n.delete(t) : n.add(t); setTypes(n); };
  const isChild = typeParent.has(sel), kind = kinds.get(sel) ?? "";
  const kindLabel = kind === "file" ? "file" : kind === "dir" ? "directory" : "type";
  const counts = [["types", "type"], ["files", "file"], ["directories", "dir"]]
    .map(([label, k]) => [label, [...kinds.values()].filter(v => v === k).length] as const).filter(([, n]) => n > 0);
  const childOf = (n: string) => typeParent.get(n) ?? "";
  const sourceLink = (m: string, dir: string) => `/source?repo=${repoOf(m)}&mod=${qv(pathOf(m))}${dir ? `&dir=${qv(dir)}` : ""}&tab=symbols`;
  const modules = [...data.nodes].sort((a, b) => short(a).localeCompare(short(b)));
  const repoNames = [...new Set(data.nodes.map(repoOf))];
  const findMap = new Map<string, string>();
  graph.forEachNode(id => findMap.set(typeParent.has(id) ? `${labelOf(id)} (${short(typeParent.get(id)!)})` : labelOf(id), id));

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-2xl font-bold">Module graph</h1>
        <p className="text-sm text-slate-600">
          Modules as nodes, sized by how many edges they have and placed by a force layout, so tightly coupled modules sit together.
          Lines join modules with calls, imports, inheritance, API use, or add-on dependencies between them. "Add-on dependencies" keeps only those edges, as arrows from an add-on to what it depends on, and drops modules with none. Click a module to see its neighbours, and expand it to see its types.
          {scope && <ScopeNote>Only the modules {scope.display} changed are lit; the rest are faded.</ScopeNote>}
        </p>
      </div>
      {(!scope || tour) && (
      <div className="text-sm space-y-1" role="region" aria-label="Guided tours">
        {!tour ? (
          <details className="group">
            <summary className="cursor-pointer"><h2 className="inline text-base font-semibold">Guided tours</h2></summary>
            <div className="flex flex-wrap items-center gap-2 mt-1">
            {TOURS.map(t => <button key={t.id} className={chip(false)} onClick={() => startTour(t.id)}>{t.title}</button>)}
            {canCapture && <button className={chip(false)} disabled={trail.length >= TRAIL_MAX} title="Add what is on screen now (selection, colours, date, expanded modules) as a step in your own trail" onClick={addStep}>Add this view to my trail</button>}
            </div>
          </details>
        ) : (
          <div className="rounded border border-slate-300 bg-white px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold">{tour.title} · step {tourStep + 1} of {tour.steps.length}</span>
            <span className="text-slate-700 flex-1 min-w-[16rem]">{tour.steps[tourStep].note || describeStep(tour.steps[tourStep].set)}</span>
            <span className="flex gap-2">
              <button className={TOUR_BTN} disabled={tourStep === 0} onClick={() => goTour(tour.id, tourStep - 1)}>
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 010 11H11" /></svg>Back
              </button>
              <button className={TOUR_BTN} disabled={tourStep === tour.steps.length - 1} onClick={() => goTour(tour.id, tourStep + 1)}>
                Next<svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 000 11H13" /></svg>
              </button>
              {tour.id !== "trail" && <button className={chip(false)} title="Copy this tour into your trail, to change it" onClick={() => { if (!trail.length || window.confirm("Replace your trail with a copy of this tour?")) leaveTour({ trail: trailParam(tour.steps) }); }}>Edit a copy</button>}
              <button className={TOUR_BTN} title="End the tour (Esc)" onClick={endTour}>
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>End tour
              </button>
            </span>
          </div>
        )}
      </div>
      )}
      {!tour && trail.length > 0 && (
        <div className="rounded border border-slate-300 bg-white px-3 py-2 text-sm space-y-1" role="region" aria-label="Your trail">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Your trail ({trail.length} of {TRAIL_MAX} steps)</span>
            <button className={TOUR_BTN} onClick={() => startTour("trail")}>Walk through</button>
            <button className={chip(false)} onClick={copyTrail}>{copied ? "Link copied" : "Copy link"}</button>
            <button className={chip(false)} onClick={() => setTrail([])}>Clear trail</button>
          </div>
          <ol className="space-y-1">
            {trail.map((x, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums text-slate-500 w-4 text-right">{i + 1}</span>
                <button className="text-indigo-600 hover:underline text-left" title="Show this step" onClick={() => update({ ...TOUR_CLEAR, ...x.set }, true)}>{describeStep(x.set)}</button>
                <input className="flex-1 min-w-[12rem] border border-slate-300 rounded px-2 py-0.5 bg-white" aria-label={`Note for step ${i + 1}`} placeholder="Note (what to look at here)" maxLength={NOTE_MAX}
                  value={x.note} onChange={e => setTrail(trail.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />
                <button className={chip(false)} disabled={!canCapture} title="Replace this step's view with what is on screen now" onClick={() => setTrail(trail.map((y, j) => (j === i ? { ...y, set: captureView() } : y)))}>Use current view</button>
                <button className={chip(false)} disabled={i === 0} aria-label={`Move step ${i + 1} up`} onClick={() => setTrail(trail.map((_, j, a) => (j === i - 1 ? a[i] : j === i ? a[i - 1] : a[j])))}>↑</button>
                <button className={chip(false)} disabled={i === trail.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => setTrail(trail.map((_, j, a) => (j === i + 1 ? a[i] : j === i ? a[i + 1] : a[j])))}>↓</button>
                <button className={chip(false)} aria-label={`Remove step ${i + 1}`} onClick={() => setTrail(trail.filter((_, j) => j !== i))}>✕</button>
              </li>
            ))}
          </ol>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">View</legend>
          {([["all", "All links"], ["deps", "Add-on dependencies"]] as const).map(([v, label]) => (
            <label key={v} className="inline-flex items-center gap-1 text-slate-700">
              <input type="radio" name="graph-view" checked={view === v} onChange={() => chooseView(v)} />{label}
            </label>
          ))}
        </fieldset>
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Edge types</legend>
          <span className="text-slate-600">Links:</span>
          {TYPES.map(t => (
            <label key={t} className="inline-flex items-center gap-1 text-slate-700">
              <input type="checkbox" checked={types.has(t)} onChange={() => toggle(t)} />{t}
            </label>
          ))}
        </fieldset>
        <div className="basis-full h-0" aria-hidden="true" />
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Evidence level</legend>
          <span className="text-slate-600">Evidence:</span>
          {EVIDENCE.map(e => (
            <label key={e} className="inline-flex items-center gap-1 text-slate-700">
              <input type="checkbox" checked={evidence.has(e)} onChange={() => { const n = new Set(evidence); n.has(e) ? n.delete(e) : n.add(e); setEvidence(n); }} />{e}
            </label>
          ))}
        </fieldset>
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Repositories</legend>
          <span className="text-slate-600">Repositories:</span>
          {repoNames.map(r => (
            <label key={r} className="inline-flex items-center gap-1 text-slate-700">
              <input type="checkbox" checked={!hiddenRepos.has(r)} onChange={() => { const n = new Set(hiddenRepos); n.has(r) ? n.delete(r) : n.add(r); setHiddenRepos(n); }} />
              <span className="inline-block w-2 h-2 rounded-full" style={{ background: REPO_COLOR[r] ?? "#7e92a4" }} aria-hidden="true" />{r}
            </label>
          ))}
        </fieldset>
        <div className="basis-full h-0" aria-hidden="true" />
        {(sel || focusNode) && (
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Focus mode">
            <button aria-pressed={!!focusNode && focusNode === sel} className={chip(!!focusNode)}
              title="Lock focus on the selected node (shortcut: F)"
              onClick={() => setFocusNode(f => (f && (!sel || f === sel) ? "" : sel))}>
              {focusNode ? (sel && sel !== focusNode ? `Focus: ${labelOf(sel)}` : `Focused: ${labelOf(focusNode)}`) : "Lock focus"}
            </button>
            {focusNode && (<>
              {focusNode.startsWith("module:") && (<>
                <label className="inline-flex items-center gap-1 text-slate-700" title="Everything that depends on this module, through all levels">
                  <input type="checkbox" checked={reach === "dependents"} onChange={() => setReach(r => (r === "dependents" ? "near" : "dependents"))} />Dependents (all levels)</label>
                <label className="inline-flex items-center gap-1 text-slate-700" title="Everything this module depends on, through all levels">
                  <input type="checkbox" checked={reach === "dependencies"} onChange={() => setReach(r => (r === "dependencies" ? "near" : "dependencies"))} />Dependencies (all levels)</label>
              </>)}
              {(reach === "near" || !focusNode.startsWith("module:")) && (<>
              <label className="inline-flex items-center gap-1 text-slate-700"><input type="radio" name="focus-hops" checked={focusHops === 1} onChange={() => setFocusHops(1)} />1 hop</label>
              <label className="inline-flex items-center gap-1 text-slate-700"><input type="radio" name="focus-hops" checked={focusHops === 2} onChange={() => setFocusHops(2)} />2 hops</label>
              <label className="inline-flex items-center gap-1 text-slate-700" title="Hide high-degree hub nodes and syntactic-only edges">
                <input type="checkbox" checked={focusHideUtilities} onChange={() => setFocusHideUtilities(h => !h)} />Hide hubs &amp; syntactic</label>
              </>)}
              <button className={chip(false)} onClick={() => setFocusNode("")}>Unlock</button>
              {focusSet && <span className="text-xs text-slate-500">{focusSet.size} in view</span>}
            </>)}
          </div>
        )}
        {(sel || focusNode) && (
          <div className="flex flex-wrap items-center gap-x-3 text-xs text-slate-600" role="group" aria-label="Line colours">
            <span className="flex items-center gap-1"><span className="inline-block w-5 h-0.5" style={{ background: "#00549e" }} aria-hidden="true" />Links of the {focusNode && (!sel || sel === focusNode) ? "focused" : "selected"} node</span>
            {focusNode && <span className="flex items-center gap-1"><span className="inline-block w-5 h-0.5" style={{ background: "#9fb3c8" }} aria-hidden="true" />{reach === "near" ? "Links between its neighbours" : "Indirect links (further levels)"}</span>}
            {view === "deps" && <span>Arrows point from an add-on to what it depends on; dashed lines are optional dependencies</span>}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="text-slate-600">Display:</span>
        <label>Size by{" "}
          <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={sizeBy} onChange={e => setSizeBy(e.target.value as SizeBy)}>
            <option value="edges">links to other modules</option><option value="dependents">add-ons that depend on it</option><option value="commits">commits</option><option value="lines">lines changed</option>
          </select>
        </label>
        <label>Colour by{" "}
          <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={colourBy} onChange={e => setColourBy(e.target.value as ColourBy)}>
            <option value="repo">repository</option><option value="recency">last activity</option><option value="language">main language</option><option value="churn">recent commits</option><option value="layer">longest dependency chain</option><option value="needs">add-ons it depends on</option><option value="needed">add-ons depending on it</option><option value="kind">how it is depended on</option><option value="folder">folder (expanded files)</option>
          </select>
        </label>
        {langs.options.length > 0 && (
          <label title={`Keeps modules where the language is at least ${LANG_SHARE * 100}% of their lines`}>Language{" "}
            <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={lang} onChange={e => setLang(e.target.value)}>
              <option value="">any</option>{langs.options.map(l => <option key={l}>{l}</option>)}
            </select>
          </label>
        )}
        <label>Find{" "}
          <input list="graph-find" value={find} placeholder="module, type, or file" onChange={e => { setFind(e.target.value); const id = findMap.get(e.target.value); if (id) setSel(id); }}
            className="border border-slate-300 rounded px-2 py-1 bg-white w-44" />
          <datalist id="graph-find">{[...findMap.keys()].map(k => <option key={k} value={k} />)}</datalist>
        </label>
        <label>Module{" "}
          <select className="border border-slate-300 rounded px-2 py-1 bg-white max-w-[14rem]" value={sel} onChange={e => setSel(e.target.value)} aria-label="Select a module">
            <option value="">none</option>
            {modules.map(m => <option key={m} value={m}>{short(m)}</option>)}
          </select>
        </label>
        <button className={chip(false)} onClick={() => zoom(1.5)} aria-label="Zoom in">+</button>
        <button className={chip(false)} onClick={() => zoom(1 / 1.5)} aria-label="Zoom out">−</button>
        <button className={chip(false)} onClick={resetView}>Reset view</button>
        {changed && <button className={chip(false)} title="Clear every filter, colour, selection, period and overlay and show the whole graph again" onClick={resetAll}>Reset all</button>}
        {expanded.length > 0 && <button className={chip(false)} onClick={() => setExp([])}>Collapse all</button>}
        {years && months && (() => {
          const full = win && win.from.endsWith("-01") && win.to === `${win.from.slice(0, 4)}-12` ? win.from.slice(0, 4) : "";
          const period = !win ? "any" : full || "custom";
          const choose = (v: string) => {
            if (v === "any") put({ from: "", to: "", asof: "", bots: "" });
            else if (v === "custom") put(full ? { to: `${full}-06`, asof: "" } : { from: win?.from ?? monthName(monthIdx(months.max) - 5), to: win?.to ?? months.max, asof: "" });   // a whole year is the year choice, so a custom range from it starts as its first half
            else put({ from: `${v}-01`, to: `${v}-12`, asof: "" });
          };
          const setEnd = (k: "from" | "to", v: string) => {
            if (!/^\d{4}-\d{2}$/.test(v) || !win) return;
            put(k === "from" ? { from: v, to: v > win.to ? v : win.to, asof: "" } : { to: v, from: v < win.from ? v : win.from, asof: "" });
          };
          return (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Time">
              <label className="flex items-center gap-2">Period
                <select className="border border-slate-300 rounded px-2 py-1 bg-white" value={period} onChange={e => choose(e.target.value)}>
                  <option value="any">any time</option>
                  {Array.from({ length: years.max - years.min + 1 }, (_, k) => years.min + k).map(y => <option key={y} value={y}>{y}</option>)}
                  <option value="custom">custom range</option>
                </select>
              </label>
              {win && period === "custom" && (<>
                <label className="flex items-center gap-1 text-xs">from <input type="month" className="border border-slate-300 rounded px-1 py-0.5 bg-white" value={win.from} min={months.min} max={months.max} onChange={e => setEnd("from", e.target.value)} /></label>
                <label className="flex items-center gap-1 text-xs">to <input type="month" className="border border-slate-300 rounded px-1 py-0.5 bg-white" value={win.to} min={months.min} max={months.max} onChange={e => setEnd("to", e.target.value)} /></label>
              </>)}
              {(win || scope) && <span className="text-xs text-slate-600">{winCommits ? `${winCommits.size} modules with commits${scope ? ` by ${scope.display}` : ""}; the rest are faded` : "Loading…"}</span>}
              {win && <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={winBots} onChange={e => setWinBots(e.target.checked)} />Include bots</label>}
              <span className="text-xs text-slate-500">The slider under the graph picks the month shown within it.</span>
            </div>
          );
        })()}
        {colourBy === "language" && (
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600" aria-label="Language colours">
            {[...new Set(data.nodes.map(n => langs.dominant.get(n)).filter(Boolean) as string[])].map(l => (
              <span key={l}><span className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: LANG_COLOR[l] ?? LANG_OTHER }} aria-hidden="true" />{l}</span>))}
          </span>
        )}
        {colourBy === "churn" && (
          <span className="flex items-center gap-1 text-xs text-slate-600">commits in the last {CHURN_MONTHS} months: 0
            <span className="inline-block w-24 h-2 rounded" style={{ background: `linear-gradient(to right, ${ramp(0)}, ${ramp(1)})` }} aria-hidden="true" />{churn.max}</span>
        )}
        {colourBy === "layer" && (
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600" aria-label="Dependency chain colours">
            {Array.from({ length: Math.min(layers.max, LAYER_COLOR.length - 1) + 1 }, (_, d) => (
              <span key={d}><span className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: LAYER_COLOR[d] }} aria-hidden="true" />{d === 0 ? "core" : d === 1 ? "no add-on dependencies" : `chain of ${d - 1}${d === LAYER_COLOR.length - 1 && layers.max > d ? " or more" : ""}`}</span>))}
          </span>
        )}
        {colourBy === "kind" && (
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600" aria-label="Dependency kind colours">
            {(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map(k => (
              <span key={k}><span className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: KIND_COLOR[k] }} aria-hidden="true" />{KIND_LABEL[k]}</span>))}
          </span>
        )}
        {(colourBy === "needs" || colourBy === "needed") && (
          <span className="flex items-center gap-1 text-xs text-slate-600">{colourBy === "needs" ? "things it depends on (core counts as one)" : "add-ons that depend on it"}: 0
            <span className="inline-block w-24 h-2 rounded" style={{ background: `linear-gradient(to right, ${ramp(0)}, ${ramp(1)})` }} aria-hidden="true" />{colourBy === "needs" ? layers.maxDirect : dependents.max}</span>
        )}
        {colourBy === "folder" && <span className="text-xs text-slate-600">Colours files and directories by their folder once a module is expanded into files; modules keep their repository colour.</span>}
        {colourBy === "recency" && years && (
          <span className="flex items-center gap-1 text-xs text-slate-600">days since the last commit: {RECENT_DAYS}+
            <span className="inline-block w-24 h-2 rounded" style={{ background: `linear-gradient(to right, ${ramp(0)}, ${ramp(1)})` }} aria-hidden="true" />0</span>
        )}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_22rem] xl:grid-cols-[15rem_minmax(0,1fr)_21rem] gap-3 items-start">
        <div className="lg:col-span-2 xl:col-span-1">
          <TreePanel modules={modules} expanded={expanded} modes={modes} detail={detail} sel={sel} loading={loading}
            faded={id => styleRef.current.hiddenRepos.has(repoOf(id)) || (!!lang && id.startsWith("module:") && (langs.share.get(id)?.get(lang) ?? 0) < LANG_SHARE) || (!!focusSet && !focusSet.has(id))}
            onSelect={setSel} onToggle={id => (expanded.includes(id) ? collapse(id) : goExpand(id, "files"))} />
          <PrBox compact />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex">
            <div ref={setHost} className="relative flex-1 min-w-0">
              <div ref={box} className="h-[60vh] min-h-[360px] w-full" role="img"
                aria-label={`Graph of ${graph.order} nodes and ${graph.size} linked pairs. The table beside it lists a selected node's neighbours.`} />
            </div>
            <div ref={setSide} className="empty:hidden" />
          </div>
          <div className="flex flex-wrap gap-3 px-3 py-1.5 text-xs text-slate-600 border-t border-slate-100">
            {Object.entries(REPO_COLOR).filter(([r]) => data.nodes.some(n => repoOf(n) === r)).map(([r, c]) =>
              <span key={r}><span className="inline-block w-2.5 h-2.5 rounded-full mr-1 align-middle" style={{ background: c }} />{r}</span>)}
            <span>{graph.order - typeParent.size} modules{counts.length > 0 && <> + {counts.map(([l, n]) => `${n} ${l}`).join(", ")}</>} · {graph.size} linked pairs</span>
          </div>
          {years && <Sweep host={host} side={side} fit={fitSweep} onView={onView} snapshot={sweepSnapshot} bounds={nodeBounds} minYear={years.min} maxYear={years.max} label={short} nodePosition={sweepPosition} colorOf={sweepColor} focusModules={focusModules} window={win} cursor={asof} onCursor={setAsof} />}
        </div>
        <aside aria-live="polite" className="rounded-xl border border-slate-200 bg-white p-3 text-sm lg:max-h-[calc(60vh+2.5rem)] overflow-y-auto">
          {!sel ? <p className="text-slate-500 italic">Select a module in the graph or the list to see what it is linked to. Expand a module to see its most connected types, or its files and directories.</p> : (<>
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-semibold break-all">{labelOf(sel)}</h2>
              <span className="flex flex-wrap justify-end gap-1">
              <button aria-pressed={focusNode === sel} className={chip(focusNode === sel)}
                onClick={() => setFocusNode(f => (f === sel ? "" : sel))}>
                {focusNode === sel ? "Unlock" : "Focus"}
              </button>
              <button className={chip(false)} disabled={trail.length >= TRAIL_MAX}
                title={trail.length >= TRAIL_MAX ? `A trail holds up to ${TRAIL_MAX} steps` : "Add the current view, with this selection, as a step in your trail"} onClick={addStep}>Add to trail</button>
              </span>
            </div>
            {isChild ? (
              <div className="text-xs text-slate-500 mb-2 space-y-1">
                <div>{kindLabel} in <button className="text-indigo-600 hover:underline" onClick={() => setSel(childOf(sel))}>{short(childOf(sel))}</button> ·{" "}
                  {kind === "type"
                    ? <Link className="text-indigo-600 hover:underline" to={`/symbol/${idPath(sel)}`}>open symbol</Link>
                    : <Link className="text-indigo-600 hover:underline" to={sourceLink(childOf(sel), pathOf(sel))}>open in Source</Link>}</div>
                {kind !== "dir" && (() => { const a = actOf(sel); return a ? <div>{a.commits.toLocaleString()} commits · {a.lines.toLocaleString()} lines changed · first {a.first}, last {a.last}</div> : null; })()}
                {kind !== "type" && <div className="break-all font-mono">{pathOf(sel)}</div>}
              </div>
            ) : (
              <div className="text-xs text-slate-500 mb-2 space-y-1">
                <div>{repoOf(sel)} · {neighbours.length} linked ·{" "}
                  <Link className="text-indigo-600 hover:underline" to={sourceLink(sel, "")}>open in Source</Link></div>
                {activity[sel] && <div>{activity[sel].commits.toLocaleString()} commits · {activity[sel].lines.toLocaleString()} lines changed · first {activity[sel].first}, last {activity[sel].last}</div>}
                {expanded.includes(sel) && (
                  <div>showing {modes[sel] === "files" ? `${detail.get(sel)!.files.length} of ${detail.get(sel)!.totalFiles} files` : `${detail.get(sel)!.types.length} of ${detail.get(sel)!.total} types`} (the most connected)</div>)}
                <div className="flex flex-wrap gap-1">
                  {(["types", "files"] as const).map(m => {
                    const on = expanded.includes(sel) && (modes[sel] === "files") === (m === "files");   // the mode the module is expanded into
                    return <button key={m} className={chip(on)} aria-pressed={on} disabled={!!loading} onClick={() => on ? collapse(sel) : goExpand(sel, m)}>{loading === sel && !on ? "Loading…" : `Expand into ${m}`}</button>;
                  })}
                </div>
              </div>
            )}
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="pb-1">Linked to</th><th className="pb-1 text-right">Out</th><th className="pb-1 text-right pl-2">In</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {neighbours.map(n => (
                  <tr key={n.other} title={Object.entries(n.types).map(([t, c]) => `${t} ${c}`).join(", ")}>
                    <td className="py-0.5 break-all"><button className="text-indigo-600 hover:underline text-left" onClick={() => setSel(n.other)}>{labelOf(n.other)}</button>
                      {n.types.OPTIONAL_DEPENDS_ON && !n.types.DEPENDS_ON && <span className="text-slate-500 italic" title="Only an optional dependency: one of its extensions needs it"> · optional</span>}
                      {typeParent.has(n.other) && <span className="text-slate-400"> · {short(childOf(n.other))}</span>}</td>
                    <td className="py-0.5 text-right tabular-nums">{n.out.toLocaleString()}</td>
                    <td className="py-0.5 text-right tabular-nums pl-2">{n.inc.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!isChild && <NodeDrawer moduleId={sel} repo={repoOf(sel)} path={pathOf(sel)} />}
          </>)}
        </aside>
      </div>
      <p className="text-xs text-slate-400">Edge counts are resolved, inferred, and syntactic edges together. Hover a row for its edge types. Expanded modules show their {TOP_TYPES} most connected types; the rest stay inside the module node. Period fades modules with no commits in it, and the time slider under the graph fades modules whose first commit is later than its month. Activity counts file changes under the module\'s current path only, so history from before a module moved there (most zap-extensions add-ons were reorganised in 2019) is not included, and a module with no commits in between still counts as active.</p>
    </div>
  );
}

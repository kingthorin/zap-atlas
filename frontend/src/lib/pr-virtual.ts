import { useEffect, useState } from "react";
import { FileGraph, Module, loadModules } from "./data";
import { selKey } from "./explorer";
import { PrData, PrMapping } from "./pr";
import { resolveImports } from "./pr-imports";

export interface TypeUse { key: string; name: string }
/** A pull request on a repository Atlas does not hold, added to the file graph as a temporary repository. */
export interface PrVirtual {
  g: FileGraph; repo: string;
  uses: Map<string, TypeUse[]>;          // changed file's path to the ZAP types its changed lines name
  modules: string[];                     // explorer keys of the ZAP modules those types are in
  unread: number;                        // files GitHub sent no diff for
}

const IMPORT = /^\s*import\s+(static\s+)?([\w.]+?)(\.\*)?\s*;/;
const simple = (name: string) => name.slice(name.lastIndexOf(".") + 1);
const count = (text: string, word: string) => text.match(new RegExp(`(?<![\\w$])${word.replace(/\$/g, "\\$")}(?![\\w$])`, "g"))?.length ?? 0;

/**
 * The changed files become files of a new repository. A ZAP type is used when an added or removed line names it (or is its import);
 * the import is looked up in the whole file and in the diff. Changed files are linked to each other when one names the other anywhere
 * in it (outside comments), changed line or not: that is how the code is put together.
 */
export async function buildVirtual(g: FileGraph, pr: PrData, modules: Module[]): Promise<PrVirtual> {
  const repo = pr.repo, r = g.repos.length, uses = new Map<string, TypeUse[]>(), found = new Set<string>();
  const out: FileGraph = { ...g, repos: [...g.repos, repo], modules: [...g.modules, `module:${repo}:${repo}`], files: [...g.files], edges: [...g.edges] };   // one module, named after the repository
  const byFqn = new Map<string, number>();
  g.files.forEach(([ri, path], i) => { const m = path.match(/\/java\/(.+)\.java$/); if (m) byFqn.set(`${g.repos[ri]}\u0000${m[1].replace(/\//g, ".")}`, i); });
  const fileOfType = (at: string, fqn: string) => {                                  // a nested type sits in its outer type's file
    for (let n = fqn; n.includes("."); n = n.slice(0, n.lastIndexOf("."))) { const i = byFqn.get(`${at}\u0000${n}`); if (i !== undefined) return i; }
    return undefined;
  };
  const first = out.files.length;
  for (const f of pr.files) out.files.push([r, f.path, 0, g.modules.length]);
  let unread = 0;
  const body = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "").split("\n").filter(l => !IMPORT.test(l)).join("\n");
  pr.files.forEach((f, k) => {                                                      // a file whose text was not read is judged by its diff
    if (!f.path.endsWith(".java")) return;
    const text = body(pr.sources?.[f.path] ?? (f.patch ?? "").split("\n").filter(l => l[0] !== "@").map(l => l.slice(1)).join("\n"));
    pr.files.forEach((other, j) => {
      const name = other.path.match(/([\w$]+)\.java$/)?.[1];
      const n = j !== k && name ? count(text, name) : 0;
      if (n) out.edges.push([first + k, first + j, "USES_API", n, "syntactic"]);
    });
  });
  for (let k = 0; k < pr.files.length; k++) {
    const f = pr.files[k];
    if (!f.patch) { unread++; continue; }
    if (!f.path.endsWith(".java")) continue;
    const changed = f.patch.split("\n").filter(l => l[0] === "+" || l[0] === "-").map(l => l.slice(1));
    const code = changed.filter(l => !IMPORT.test(l)).join("\n");
    const candidates = new Set<string>();
    for (const line of [...(pr.sources?.[f.path]?.split("\n") ?? []), ...f.patch.split("\n").map(l => l.slice(1))]) {
      const m = line.match(IMPORT);
      if (m && (m[3] || changed.includes(line) || count(code, simple(m[2])))) candidates.add(line.trim());
    }
    if (!candidates.size) continue;
    const { uses: mods } = await resolveImports({ [f.path]: [...candidates].join("\n") }, modules);
    const mine: TypeUse[] = [], imported = changed.join("\n");
    for (const [moduleId, u] of mods) {
      const at = moduleId.split(":")[1];
      for (const [type] of u.types) {
        const name = simple(type);
        const n = count(code, name);
        if (!n && !count(imported, name) && ![...candidates].some(c => c.includes("static") && changed.some(l => l.trim() === c))) continue;
        mine.push({ key: `symbol:${at}:${type}`, name: type });
        found.add(moduleId);
        const target = fileOfType(at, type);
        if (target !== undefined) out.edges.push([first + k, target, "USES_API", Math.max(1, n), "syntactic"]);
      }
    }
    if (mine.length) uses.set(f.path, mine.sort((a, b) => simple(a.name).localeCompare(simple(b.name))));
  }
  const keys = [...found].map(id => { const [, at, ...path] = id.split(":"); return selKey.module(at, path.join(":")); });
  return { g: out, repo, uses, modules: keys, unread };
}

/** `undefined` while it is being built, null when the pull request needs no temporary repository. */
export function usePrVirtual(g: FileGraph | null, pr: PrData | null, mapping: PrMapping | null): PrVirtual | null | undefined {
  const wanted = !!(g && pr && mapping && !mapping.known && pr.number);
  const [state, setState] = useState<{ pr: PrData; v: PrVirtual } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    (loadModules() as Promise<Module[]>).then(mods => buildVirtual(g!, pr!, mods)).then(v => { if (live) setState({ pr: pr!, v }); }).catch(() => undefined);
    return () => { live = false; };
  }, [g, pr, mapping]);                                                             // eslint-disable-line react-hooks/exhaustive-deps
  return !wanted ? null : state?.pr === pr ? state.v : undefined;
}

import { useEffect, useState } from "react";
import { filePathOf, loadFileView, loadRepos } from "./data";
import { Index, groupOf } from "./explorer";
import { PrData, PrMapping } from "./pr";
import { PrVirtual } from "./pr-virtual";
import { changedLines } from "./pr-lines";

const MAX_FILES = 60;
export interface PrMarks { keys: Set<string>; files: number; symbols: number; fileOnly: string[]; absent: number; busy: boolean }

/** The explorer keys a pull request changes: repositories, modules, packages, and files by path, then types and members by line. */
export function usePrMarks(ix: Index | null, pr: PrData | null, mapping: PrMapping | null, virtual?: PrVirtual | null): PrMarks | null {
  const [marks, setMarks] = useState<PrMarks | null>(null);
  useEffect(() => {
    setMarks(null);
    if (!ix || !pr || !mapping) return;
    if (virtual) {                                                     // its own files, and the ZAP modules its changed lines use
      const keys = new Set(virtual.modules);
      ix.g.files.forEach(([r], i) => { if (ix.g.repos[r] === virtual.repo) for (const level of ["repo", "module", "pkg", "file"] as const) keys.add(groupOf(ix, i, level)); });
      setMarks({ keys, files: pr.files.length, symbols: 0, fileOnly: [], absent: 0, busy: false });
      return;
    }
    if (virtual === undefined) return;
    if (!mapping.known) { setMarks({ keys: new Set(mapping.modules.keys()), files: 0, symbols: 0, fileOnly: [], absent: 0, busy: false }); return; }
    let live = true;
    const keys = new Set<string>(), hits: { file: number; patch?: string }[] = [];
    let absent = 0;
    for (const f of pr.files) {
      const file = ix.byKey.get(`${mapping.repository}\u0000${f.path}`) ?? ix.byKey.get(`${mapping.repository}\u0000${f.previous}`);
      if (file === undefined) { absent++; continue; }
      hits.push({ file, patch: f.patch });
      for (const level of ["repo", "module", "pkg", "file"] as const) keys.add(groupOf(ix, file, level));
    }
    const base = { files: hits.length, absent };
    setMarks({ ...base, keys, symbols: 0, fileOnly: [], busy: true });
    (async () => {
      const repo = (await loadRepos()).find(r => r.name === mapping.repository)!;
      const raw = `${repo.url.replace(/\.git$/, "").replace("github.com", "raw.githubusercontent.com")}/${repo.sha}`;
      const all = new Set(keys), fileOnly: string[] = [], symbols = new Set<string>();
      let next = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (next < hits.length) {
          const i = next++, { file, patch } = hits[i], path = ix.g.files[file][1];
          let lines: number[] | null = null;
          try {
            if (patch && i < MAX_FILES) {
              const res = await fetch(`${raw}/${path.split("/").map(encodeURIComponent).join("/")}`);
              if (res.ok) lines = changedLines(patch, await res.text());
            }
            if (lines) for (const s of (await loadFileView(repo.name, path))?.symbols ?? [])
              if (filePathOf(s.file) === path && lines.some(n => n >= s.start_line && n <= s.end_line)) symbols.add(s.id);
          } catch { lines = null; }
          if (!lines) fileOnly.push(path);
        }
      }));
      for (const s of symbols) all.add(s);
      if (live) setMarks({ ...base, keys: all, symbols: symbols.size, fileOnly, busy: false });
    })().catch(() => { if (live) setMarks({ ...base, keys, symbols: 0, fileOnly: hits.map(h => ix.g.files[h.file][1]), busy: false }); });
    return () => { live = false; };
  }, [ix, pr, mapping, virtual]);
  return marks;
}

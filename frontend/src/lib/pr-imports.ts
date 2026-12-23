import { Module, loadSearchGroup, loadShardIndex } from "./data";

export interface ImportUse { files: string[]; types: [string, number][] }

const IMPORT = /^\s*import\s+(static\s+)?([\w.]+?)(\.\*)?\s*;/gm;

/** Which ZAP modules a body of Java code uses: each `import` is matched to a type Atlas knows (by its full name), and the type to the module that holds its file. */
export async function resolveImports(sources: Record<string, string>, modules: Module[]): Promise<{ uses: Map<string, ImportUse>; zap: number; other: number; types: Set<string> }> {
  const types = await loadSearchGroup("symbols");
  const repoOfType = new Map<string, string>();
  for (const t of types) { const [, repo, ...rest] = t.i.split(":"); const fqn = rest.join(":"); if (!repoOfType.has(fqn)) repoOfType.set(fqn, repo); }
  const names = [...repoOfType.keys()];
  const byRepo = new Map<string, Module[]>();
  for (const m of modules) byRepo.set(m.repository, [...(byRepo.get(m.repository) ?? []), m]);
  for (const list of byRepo.values()) list.sort((a, b) => b.path.length - a.path.length);
  const moduleOf = async (fqn: string): Promise<string | null> => {
    const repo = repoOfType.get(fqn); if (!repo) return null;
    const ix = await loadShardIndex(repo), at = ix.s[fqn];
    if (at === undefined) return null;
    const key = ix.keys[at];
    return byRepo.get(repo)?.find(m => key === m.path || key.startsWith(`${m.path}/`))?.id ?? null;
  };
  const uses = new Map<string, { files: Set<string>; types: Map<string, number> }>(), memo = new Map<string, string[]>();
  let zap = 0, other = 0;
  const seen = new Set<string>();
  const resolve = async (name: string, wild: boolean, statik: boolean): Promise<[string, string][]> => {   // [type, module] pairs
    const key = `${name}|${wild}|${statik}`;
    if (!memo.has(key)) {
      let found: [string, string][] = [];
      if (wild) {                                                           // import a.b.*: the types directly in the package (or the members of a type, when static)
        for (const n of names) if (n.startsWith(`${name}.`) && (statik || !n.slice(name.length + 1).includes("."))) { const m = await moduleOf(n); if (m) found.push([n, m]); if (found.length >= 40) break; }
        if (!found.length && statik) { const m = await moduleOf(name); if (m) found = [[name, m]]; }
      } else {
        for (let cut = 0, n = name; cut < 3 && n.includes("."); cut++, n = n.slice(0, n.lastIndexOf("."))) {   // a static import names a member of the type; try the name, then shorter ones
          if (repoOfType.has(n)) { const m = await moduleOf(n); if (m) found = [[n, m]]; break; }
          if (!statik) break;
        }
      }
      memo.set(key, found.map(([t, m]) => `${t}\t${m}`));
    }
    return memo.get(key)!.map(x => x.split("\t") as [string, string]);
  };
  for (const [path, text] of Object.entries(sources)) {
    for (const m of text.matchAll(IMPORT)) {
      const hits = await resolve(m[2], !!m[3], !!m[1]);
      if (!hits.length) { other++; continue; }
      zap++;
      for (const [type, mod] of hits) {
        const u = uses.get(mod) ?? { files: new Set<string>(), types: new Map<string, number>() };
        seen.add(type); u.files.add(path); u.types.set(type, (u.types.get(type) ?? 0) + 1); uses.set(mod, u);
      }
    }
  }
  return { uses: new Map([...uses].map(([k, v]) => [k, { files: [...v.files], types: [...v.types].sort((a, b) => b[1] - a[1]) }])), zap, other, types: seen };
}

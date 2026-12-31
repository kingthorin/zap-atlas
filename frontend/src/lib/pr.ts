import { DbSchema, Module } from "./data";

/** A pull request as fetched from GitHub: its details and every changed file (a renamed file also has its previous path). */
export interface PrData {
  owner: string; repo: string; number: number;          // number 0: the whole repository (its default branch), not a pull request
  title: string; state: string; author: string; head: string; url: string;
  files: { path: string; previous?: string; status: string; size: number; patch?: string }[]; fetchedAt: number;
  patches?: boolean;                                    // fetched with each file's diff (an older cached copy has none)
  sources?: Record<string, string>;                     // Java files read for a repository Atlas does not hold (at most MAX_SOURCES)
  sourceInfo?: { read: number; java: number };
  sql?: Record<string, string>;                         // Flyway migrations (and JDO metadata) of such a repository, read from its tree at the head
}
export interface PrRef { owner: string; repo: string; number: number }

/** A pull request (`https://github.com/owner/repo/pull/12`, `owner/repo/12`, `owner/repo#12`) or a whole repository (`https://github.com/owner/repo`, `owner/repo`). */
export function parsePr(text: string): PrRef | null {
  const t = text.trim(), pr = t.match(/^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+)(?:\/pull\/|\/|#)(\d+)(?:[/?#].*)?$/);
  if (pr) return { owner: pr[1], repo: pr[2], number: +pr[3] };
  const repo = t.match(/^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:[?#].*)?$/);
  return repo ? { owner: repo[1], repo: repo[2], number: 0 } : null;
}
export const prKey = (r: PrRef) => (r.number ? `${r.owner}/${r.repo}/${r.number}` : `${r.owner}/${r.repo}`);
const MAX_SOURCES = 60;

const TOKEN = "atlas.ghToken", FRESH = 60 * 60 * 1000;
export const getToken = () => { try { return localStorage.getItem(TOKEN) ?? ""; } catch { return ""; } };
export const setToken = (v: string) => { try { v ? localStorage.setItem(TOKEN, v) : localStorage.removeItem(TOKEN); } catch { /* storage unavailable */ } };

const db = (): Promise<IDBDatabase> => new Promise((ok, no) => {
  const r = indexedDB.open("atlas-pr", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("pr");
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const cached = async (key: string): Promise<PrData | null> => {
  try { const d = await db(); return await new Promise(ok => { const q = d.transaction("pr").objectStore("pr").get(key); q.onsuccess = () => ok((q.result as PrData) ?? null); q.onerror = () => ok(null); }); } catch { return null; }
};
const store = async (key: string, v: PrData) => { try { const d = await db(); d.transaction("pr", "readwrite").objectStore("pr").put(v, key); } catch { /* a private window has no storage; the result is simply not kept */ } };

async function gh<T>(path: string): Promise<T> {
  const token = getToken();
  const res = await fetch(`https://api.github.com${path}`, { headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (res.status === 404) throw new Error("GitHub does not know this pull request (or it is in a private repository: add a token).");
  if (res.status === 401) throw new Error("GitHub rejected the token.");
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub's rate limit is reached (${token ? "this token's hourly allowance" : "60 requests an hour without a token"}). Try later${token ? "" : " or add a token"}.`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  return res.json() as Promise<T>;
}

/** Read the largest Java files from raw.githubusercontent.com (no API quota), a few at a time; a file that cannot be read is skipped. */
async function readSources(pr: PrData): Promise<void> {
  const java = pr.files.filter(f => f.path.endsWith(".java") && f.status !== "removed").sort((a, b) => b.size - a.size);
  const pick = java.slice(0, MAX_SOURCES), sources: Record<string, string> = {};
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < pick.length) {
      const f = pick[next++];
      try { const r = await fetch(`https://raw.githubusercontent.com/${pr.owner}/${pr.repo}/${pr.head}/${f.path.split("/").map(encodeURIComponent).join("/")}`); if (r.ok) sources[f.path] = await r.text(); } catch { /* skipped */ }
    }
  }));
  pr.sources = sources; pr.sourceInfo = { read: Object.keys(sources).length, java: java.length };
  // Flyway migrations: a pull request lists only its changed files, so the repository's tree at the head is asked for the SQL files (one request).
  let tree = pr.number ? [] as { path: string; size: number }[] : pr.files.map(f => ({ path: f.path, size: f.size }));
  if (pr.number) { try { tree = (await gh<{ tree: { path: string; type: string; size?: number }[] }>(`/repos/${pr.owner}/${pr.repo}/git/trees/${pr.head}?recursive=1`)).tree.filter(t => t.type === "blob").map(t => ({ path: t.path, size: t.size ?? 0 })); } catch { tree = pr.files; } }
  const sql = tree.filter(f => /\.sql$/i.test(f.path) && /(migration|flyway)/i.test(f.path) && !/\/(?:build|bin|target|out)\//.test(`/${f.path}`) && f.size < 200_000).slice(0, 40);
  const out: Record<string, string> = {};
  await Promise.all(sql.map(async f => {
    try { const r = await fetch(`https://raw.githubusercontent.com/${pr.owner}/${pr.repo}/${pr.head}/${f.path.split("/").map(encodeURIComponent).join("/")}`); if (r.ok) out[f.path] = await r.text(); } catch { /* skipped */ }
  }));
  pr.sql = out;
}

/** The pull request's (or repository's) details and files: from the browser's cache when less than an hour old (unless `refresh`), otherwise from GitHub. With `sources`, also the Java text (for a repository Atlas does not hold). Nothing goes to any server but GitHub's. */
const inflight = new Map<string, Promise<PrData>>();                         // the box, the graph and the database view all ask: one request serves them
export function loadPr(ref: PrRef, refresh = false, sources = false): Promise<PrData> {
  const k = `${prKey(ref)}|${refresh}|${sources}`;
  if (!inflight.has(k)) inflight.set(k, fetchPr(ref, refresh, sources).finally(() => setTimeout(() => inflight.delete(k), 2000)));
  return inflight.get(k)!;
}
async function fetchPr(ref: PrRef, refresh: boolean, sources: boolean): Promise<PrData> {
  const key = prKey(ref), hit = refresh ? null : await cached(key);
  if (hit && (hit.patches || !hit.number) && Date.now() - hit.fetchedAt < FRESH) {
    if (sources && !hit.sql) { await readSources(hit); await store(key, hit); }
    return hit;
  }
  let out: PrData;
  if (ref.number) {
    const base = `/repos/${ref.owner}/${ref.repo}/pulls/${ref.number}`;
    const info = await gh<{ title: string; state: string; merged?: boolean; user?: { login: string }; head: { sha: string }; html_url: string }>(base);
    const files: PrData["files"] = [];
    for (let page = 1; page <= 30; page++) {                                 // GitHub lists at most 3,000 files
      const rows = await gh<{ filename: string; previous_filename?: string; status: string; changes?: number; patch?: string }[]>(`${base}/files?per_page=100&page=${page}`);
      for (const f of rows) files.push({ path: f.filename, previous: f.previous_filename, status: f.status, size: f.changes ?? 0, patch: f.patch });
      if (rows.length < 100) break;
    }
    out = { ...ref, title: info.title, state: info.merged ? "merged" : info.state, author: info.user?.login ?? "", head: info.head.sha, url: info.html_url, files, patches: true, fetchedAt: Date.now() };
  } else {
    const info = await gh<{ full_name: string; description: string | null; default_branch: string; owner: { login: string }; html_url: string; archived?: boolean }>(`/repos/${ref.owner}/${ref.repo}`);
    const tree = await gh<{ tree: { path: string; type: string; size?: number }[] }>(`/repos/${ref.owner}/${ref.repo}/git/trees/${encodeURIComponent(info.default_branch)}?recursive=1`);
    out = { ...ref, title: info.description ? `${info.full_name}: ${info.description}` : info.full_name, state: info.archived ? "archived repository" : "repository", author: info.owner.login, head: info.default_branch, url: info.html_url,
      files: tree.tree.filter(t => t.type === "blob").map(t => ({ path: t.path, status: "added", size: t.size ?? 0 })), fetchedAt: Date.now() };
  }
  if (sources) await readSources(out);
  await store(key, out);
  return out;
}

/** Who wrote a pull request, as git author names (contributor mode knows people by those, not by GitHub logins). */
export interface PrAuthor { names: string[]; how: "opened" | "most" | "latest" }
const authorCache = new Map<string, Promise<PrAuthor>>();
/**
 * The names on the commits by whoever opened it (one request, the first 100 commits). When none of the commits is theirs,
 * the name with the most commits, and between equals the one with the latest commit.
 */
export function loadPrAuthor(pr: PrData): Promise<PrAuthor> {
  const key = `${prKey(pr)}@${pr.head}`;
  let hit = authorCache.get(key);
  if (!hit) {
    hit = gh<{ author: { login: string } | null; commit: { author: { name: string; date: string } } }[]>(`/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/commits?per_page=100`).then(rows => {
      const opened = [...new Set(rows.filter(r => r.author?.login === pr.author).map(r => r.commit.author.name))];
      if (opened.length) return { names: opened, how: "opened" as const };
      const by = new Map<string, { n: number; last: string }>();
      for (const { commit: { author: { name, date } } } of rows) { const c = by.get(name) ?? { n: 0, last: "" }; by.set(name, { n: c.n + 1, last: date > c.last ? date : c.last }); }
      const ranked = [...by].sort((x, y) => y[1].n - x[1].n || y[1].last.localeCompare(x[1].last));
      return { names: ranked.slice(0, 1).map(r => r[0]), how: ranked[1]?.[1].n === ranked[0]?.[1].n ? "latest" as const : "most" as const };
    });
    hit.catch(() => authorCache.delete(key));                                  // a rate limit or a network error may pass
    authorCache.set(key, hit);
  }
  return hit;
}

/** What a pull request touches in the dataset. */
export interface PrMapping {
  known: boolean;                                      // the repository is one the dataset holds
  repository: string;                                  // its name in the dataset
  modules: Map<string, string[]>;                      // module id to the changed files in it
  tables: Map<string, string[]>;                       // database table id to the changed files that define or own it
  unmatched: string[];                                 // changed files in no module (or in a repository the dataset does not hold)
  uses: Map<string, { files: string[]; types: [string, number][] }>;   // a repository Atlas does not hold: the ZAP modules its Java imports reach, with the files and types
  dbTypes: string[];                                   // imported types of ZAP's database layer (org.parosproxy.paros.db)
  schema: DbSchema | null;                             // a repository Atlas does not hold: the tables its Flyway migrations and JDO classes define
  sqlFiles: number; jdoClasses: number;
  zapImports: number; otherImports: number;            // imports that resolved to ZAP types, and imports that did not (the JDK, other libraries)
}

/** Match changed paths to modules (the longest module path that contains the file) and to database tables (their DDL or owner file), through the paths the Code explorer uses. */
export function mapPr(pr: PrData, modules: Module[], schemas: DbSchema[]): PrMapping {
  const repository = [...new Set(modules.map(m => m.repository))].find(r => r.toLowerCase() === pr.repo.toLowerCase()) ?? "";
  const out: PrMapping = { known: !!repository, repository, modules: new Map(), tables: new Map(), unmatched: [], uses: new Map(), dbTypes: [], schema: null, sqlFiles: 0, jdoClasses: 0, zapImports: 0, otherImports: 0 };
  if (!repository) { out.unmatched = pr.files.map(f => f.path); return out; }
  const mine = modules.filter(m => m.repository === repository).sort((a, b) => b.path.length - a.path.length);
  const owners = new Map<string, string[]>();                                 // file path to the table ids it defines or owns
  for (const s of schemas) if (s.repository === repository) for (const t of s.tables) if (!t.external) for (const f of [...t.files, ...(t.owner ? [t.owner] : [])]) owners.set(f, [...(owners.get(f) ?? []), t.id]);
  for (const f of pr.files) {
    let hit = false;
    for (const p of [f.path, f.previous].filter((x): x is string => !!x)) {
      const m = mine.find(k => p === k.path || p.startsWith(`${k.path}/`));
      if (m) { out.modules.set(m.id, [...new Set([...(out.modules.get(m.id) ?? []), f.path])]); hit = true; }
      for (const t of owners.get(p) ?? []) out.tables.set(t, [...new Set([...(out.tables.get(t) ?? []), f.path])]);
    }
    if (!hit) out.unmatched.push(f.path);
  }
  return out;
}

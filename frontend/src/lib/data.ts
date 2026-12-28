/** Lightweight static-data loader for the Atlas dataset.

Loads chunked JSONL on demand and exposes typed accessors. Designed so the app
shell never downloads the whole dataset at startup.
*/

export interface Repo { id: string; name: string; url: string; default_branch: string; sha: string; description?: string }
export interface Commit { id: string; repository: string; sha: string; parents: string[]; author_name: string; author_date: string; committer_date: string; subject: string; message: string; branches: string[]; tags: string[]; additions?: number; deletions?: number }
export interface Module { id: string; repository: string; name: string; path: string; kind: string; addon: boolean }
export interface AddOn { id: string; module: string; name: string; status: string; author: string; url: string; dependencies: string[]; optional_dependencies?: string[] }
export interface Symbol { id: string; repository: string; file: string; qualified_name: string; kind: string; signature: string; start_line: number; end_line: number; resolution: string; annotations?: string[] }
export interface Relationship { source: string; target: string; type: string; repository: string; evidence_type: string; source_file?: string; source_line?: number }
export interface Doc { id: string; repository: string; module?: string; commit_count?: number; last_changed?: string | null; commits?: string[]; path: string; title: string; headings: string[]; anchors: string[] }
export interface Story { id: string; status?: string; group?: string; date?: string; title: string; description: string; narrative?: string; narrative_sources?: { label: string; url: string }[]; chapters: any[]; entities: string[]; commits: string[]; documents: string[]; authors?: Record<string, number> }
export interface Manifest { schema_version: string; generator_version: string; generated_at: string; sources: any[]; inventory: any[]; coverage: any; chunks: string[] }

const DATA_DIR = import.meta.env.DEV ? "/data" : (import.meta.env.BASE_URL || "/") + "data";

let manifestCache: Manifest | null = null;
const jsonlCache = new Map<string, any[]>();

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status}`);
  const text = await res.text();
  // Static hosts and the dev server answer unknown paths with index.html; report that clearly.
  if (res.headers.get("content-type")?.includes("text/html") && !url.endsWith(".html")) {
    throw new Error(`data file missing: ${url}`);
  }
  return text;
}

async function parseJsonl(text: string): Promise<any[]> {
  return text.split("\n").map(l => l.trim()).filter(Boolean).map(l => JSON.parse(l));
}

export async function loadManifest(): Promise<Manifest> {
  if (manifestCache) return manifestCache;
  const text = await fetchText(`${DATA_DIR}/manifest.json`);
  manifestCache = JSON.parse(text);
  return manifestCache!;
}

export async function loadChunk(name: string): Promise<any[]> {
  if (jsonlCache.has(name)) return jsonlCache.get(name)!;
  const text = await fetchText(`${DATA_DIR}/${name}`);
  const rows = await parseJsonl(text);
  jsonlCache.set(name, rows);
  return rows;
}

export async function loadRepos(): Promise<Repo[]> {
  const rows = await loadChunk("repos.jsonl");
  return rows as Repo[];
}
/** repo -> year -> row counts per kind; small, tells the UI which shards exist. */
export type HistoryIndex = Record<string, Record<string, { commits?: number; files?: number }>>;

let historyIndexCache: HistoryIndex | null = null;
export async function loadHistoryIndex(): Promise<HistoryIndex> {
  if (historyIndexCache) return historyIndexCache;
  historyIndexCache = JSON.parse(await fetchText(`${DATA_DIR}/history_index.json`));
  return historyIndexCache!;
}

/** Commits for one repository and year (one lazily loaded shard). */
export async function loadCommits(repo: string, year: string): Promise<Commit[]> {
  return loadChunk(`commits/${repo}/${year}.jsonl`) as Promise<Commit[]>;
}
export async function loadModules(): Promise<Module[]> {
  return loadChunk("modules.jsonl") as Promise<Module[]>;
}
export async function loadAddons(): Promise<AddOn[]> {
  return loadChunk("addons.jsonl") as Promise<AddOn[]>;
}
/**
 * Symbols and relationships are sharded per module (see atlas/sharding.py): shards/<repo>.json lists
 * the shards, their row counts and which shard declares each symbol, so a page loads only what it shows.
 */
export interface ShardIndex { keys: string[]; n: number[][]; s: Record<string, number> }
export type ShardKind = "symbols" | "relationships" | "incoming";
const KIND_AT: Record<ShardKind, number> = { symbols: 0, relationships: 1, incoming: 2 };

const shardIndexCache = new Map<string, Promise<ShardIndex>>();
export function loadShardIndex(repo: string): Promise<ShardIndex> {
  if (!shardIndexCache.has(repo)) shardIndexCache.set(repo, fetchText(`${DATA_DIR}/shards/${repo}.json`).then(t => JSON.parse(t)));
  return shardIndexCache.get(repo)!;
}
const shardFile = (kind: ShardKind, repo: string, key: string) => `${kind}/${repo}/${key.replace(/\//g, "__")}.jsonl`;
async function loadShards(repo: string, kind: ShardKind, keep: (key: string) => boolean = () => true): Promise<any[]> {
  const ix = await loadShardIndex(repo);
  const parts = await Promise.all(ix.keys.filter((k, i) => ix.n[i][KIND_AT[kind]] && keep(k)).map(k => loadChunk(shardFile(kind, repo, k))));
  return parts.flat();
}
/** Every symbol of a repository (all shards); prefer the narrower loaders below. */
export const loadRepoSymbols = (repo: string) => loadShards(repo, "symbols") as Promise<Symbol[]>;
export const loadRepoRelationships = (repo: string) => loadShards(repo, "relationships") as Promise<Relationship[]>;
export async function loadSymbols(): Promise<Symbol[]> {
  return (await Promise.all((await loadRepos()).map(r => loadRepoSymbols(r.name)))).flat();
}
/** Symbols under a module path: its own shards and any finer shards below it. */
export async function loadModuleSymbols(repo: string, modPath: string): Promise<Symbol[]> {
  const all = await loadShards(repo, "symbols", k => k === modPath || k.startsWith(modPath + "/")) as Symbol[];
  return all.filter(s => { const p = filePathOf(s.file); return p === modPath || p.startsWith(modPath + "/"); });
}
/** Outgoing edges of the files under a module path (its own shards and finer ones below it). */
export async function loadModuleRelationships(repo: string, modPath: string): Promise<Relationship[]> {
  return loadShards(repo, "relationships", k => k === modPath || k.startsWith(modPath + "/")) as Promise<Relationship[]>;
}
/** Edges from other shards whose target is a symbol under a module path. */
export async function loadModuleIncoming(repo: string, modPath: string): Promise<Relationship[]> {
  return loadShards(repo, "incoming", k => k === modPath || k.startsWith(modPath + "/")) as Promise<Relationship[]>;
}
/** A file's own symbols and edges: its shard (the longest shard key that is a prefix of the path), the edges leaving it, and those reaching its symbols from other shards. */
export async function loadFileView(repo: string, path: string) {
  const ix = await loadShardIndex(repo);
  let at = -1;
  ix.keys.forEach((k, i) => { if ((path === k || path.startsWith(k + "/")) && ix.n[i][KIND_AT.symbols] && (at < 0 || k.length > ix.keys[at].length)) at = i; });
  if (at < 0) return null;
  const key = ix.keys[at];
  const [symbols, rels, incoming] = await Promise.all((["symbols", "relationships", "incoming"] as ShardKind[]).map(
    kind => ix.n[at][KIND_AT[kind]] ? loadChunk(shardFile(kind, repo, key)) : Promise.resolve([])));
  const mine = (symbols as Symbol[]).filter(s => filePathOf(s.file) === path);
  if (!mine.length) return null;
  const ids = new Set(mine.map(s => s.id));
  return {
    symbols: mine,
    out: (rels as Relationship[]).filter(r => r.source_file === path && ids.has(r.source)),
    inc: (incoming as Relationship[]).filter(r => ids.has(r.target)),
  };
}
/** The file (repository and path) that declares each of these symbols; a symbol not declared in the dataset (a library or JDK type) is left out. */
export async function loadSymbolFiles(targets: string[]): Promise<Map<string, { repo: string; path: string }>> {
  const byShard = new Map<string, { repo: string; at: number }>();
  const known = new Set<string>();
  await Promise.all([...new Set(targets.map(t => t.split(":")[1]))].map(async repo => {
    const ix = await loadShardIndex(repo);
    for (const t of targets) {
      if (t.split(":")[1] !== repo) continue;
      const at = ix.s[t.split(":").slice(2).join(":")];
      if (at === undefined) continue;
      known.add(t); byShard.set(`${repo}/${at}`, { repo, at });
    }
  }));
  const out = new Map<string, { repo: string; path: string }>();
  await Promise.all([...byShard.values()].map(async ({ repo, at }) => {
    const ix = await loadShardIndex(repo);
    for (const s of await loadChunk(shardFile("symbols", repo, ix.keys[at])) as Symbol[]) if (known.has(s.id)) out.set(s.id, { repo, path: filePathOf(s.file) });
  }));
  return out;
}
/** Module-to-module edge counts: nodes are module ids, edges are [source, target, type, count]. */
export interface ModuleGraph { nodes: string[]; edges: [number, number, string, number, string][] }   // [source, target, type, count, evidence]
let moduleGraphCache: Promise<ModuleGraph> | null = null;
export function loadModuleGraph(): Promise<ModuleGraph> {
  if (!moduleGraphCache) moduleGraphCache = fetchText(`${DATA_DIR}/module_graph.json`).then(t => JSON.parse(t));
  return moduleGraphCache;
}
/** Every source file with symbols, and the links between files: files are [repository index, path, symbols, module index or -1], edges [source, target, type, count, evidence]. */
export interface FileGraph { repos: string[]; modules: string[]; files: [number, string, number, number][]; edges: [number, number, string, number, string][] }
let fileGraphCache: Promise<FileGraph> | null = null;
export function loadFileGraph(): Promise<FileGraph> {
  if (!fileGraphCache) fileGraphCache = fetchText(`${DATA_DIR}/file_graph.json`).then(t => JSON.parse(t));
  return fileGraphCache;
}
/**
 * code_graph.json: every symbol as a number and the links between symbols as flat integer arrays (see atlas/sharding.py).
 * `file` indexes FileGraph.files; `parent` is a member's type or -1; `edges` is flat [source, target, type, evidence, count, ...].
 */
export interface CodeGraph { repos: string[]; kinds: string[]; types: string[]; evidence: string[]; names: string[]; repo: number[]; kind: number[]; file: number[]; line: number[]; parent: number[]; edges: number[]; site?: number[] }
let codeGraphCache: Promise<CodeGraph> | null = null;
export function loadCodeGraph(): Promise<CodeGraph> {
  if (!codeGraphCache) codeGraphCache = fetchText(`${DATA_DIR}/code_graph.json`).then(t => JSON.parse(t));
  return codeGraphCache;
}
/** True when the browser asks to save data (Save-Data, or a slow connection), so large files wait for a click. */
export const saveData = () => { const c = (navigator as any).connection; return !!c && (c.saveData || /(^|-)2g$/.test(c.effectiveType ?? "")); };

/** A symbol with its shard's symbols and edges, plus the edges that reach it from other shards. */
export async function loadSymbolShard(repo: string, symbolId: string) {
  const ix = await loadShardIndex(repo);
  const at = ix.s[symbolId.split(":").slice(2).join(":")];
  if (at === undefined) return null;
  const key = ix.keys[at];
  const [symbols, rels, incoming] = await Promise.all((["symbols", "relationships", "incoming"] as ShardKind[]).map(
    kind => ix.n[at][KIND_AT[kind]] ? loadChunk(shardFile(kind, repo, key)) : Promise.resolve([])));
  return { index: ix, symbols: symbols as Symbol[], rels: [...rels, ...incoming] as Relationship[] };
}
export async function loadDocs(): Promise<Doc[]> {
  return loadChunk("docs.jsonl") as Promise<Doc[]>;
}
export async function loadStories(): Promise<Story[]> {
  return loadChunk("stories.jsonl") as Promise<Story[]>;
}

export interface FileChange { id: string; commit: string; repository: string; path: string; change_type: string; old_path: string | null; additions: number; deletions: number }

/** Path of a symbol's file, from its file id `file:<repo>:<sha>:<path>`. */
export function filePathOf(fileId: string): string {
  return fileId.split(":").slice(3).join(":");
}

/** Short SHA from a commit id `commit:<repo>:<sha>`. */
export function shaOf(commitId: string): string {
  return commitId.split(":").pop()!;
}

/**
 * Find a commit by SHA without a global index: scan the repo's year shards, starting at the
 * hint year (parents are never newer than their children) and then going back in time.
 */
export async function findCommit(repo: string, sha: string, hintYear?: string): Promise<{ commit: Commit; year: string } | null> {
  const idx = await loadHistoryIndex();
  const years = Object.keys(idx[repo] ?? {}).sort().reverse();
  const ordered = hintYear && years.includes(hintYear)
    ? [hintYear, ...years.filter(y => y !== hintYear && y < hintYear), ...years.filter(y => y > hintYear)]
    : years;
  for (const year of ordered) {
    const hit = (await loadCommits(repo, year)).find(c => c.sha === sha || c.sha.startsWith(sha));
    if (hit) return { commit: hit, year };
  }
  return null;
}

export async function loadFileChanges(repo: string, year: string): Promise<FileChange[]> {
  return loadChunk(`files/${repo}/${year}.jsonl`) as Promise<FileChange[]>;
}

/** Build a pinned GitHub blob link for a file at a given repo SHA. */
export function githubBlob(repo: Repo, path: string, startLine?: number, endLine?: number): string {
  const anchor = startLine ? `#L${startLine}${endLine && endLine !== startLine ? `-L${endLine}` : ""}` : "";
  return `${repo.url.replace(/\.git$/, "")}/blob/${repo.sha}/${path}${anchor}`;
}

export function githubCommit(repo: Repo, sha: string): string {
  return `${repo.url.replace(/\.git$/, "")}/commit/${sha}`;
}

export interface SearchRecord { k: string; i: string; t: string; x?: string; u?: string | null; y?: string }
export type SearchGroup = "ecosystem" | "symbols" | "commits";

const searchCache = new Map<SearchGroup, Promise<SearchRecord[]>>();
/** One search group (search/<group>.json); loaded on first use, never at startup. */
export function loadSearchGroup(group: SearchGroup): Promise<SearchRecord[]> {
  if (!searchCache.has(group)) {
    searchCache.set(group, fetchText(`${DATA_DIR}/search/${group}.json`).then(t => JSON.parse(t)));
  }
  return searchCache.get(group)!;
}

export interface LanguageRow { id: string; repository: string; module: string; language: string; files: number; lines: number }
export async function loadLanguages(): Promise<LanguageRow[]> {
  return loadChunk("languages.jsonl") as Promise<LanguageRow[]>;
}

export const isDeprecated = (s: { annotations?: string[] }) => !!s.annotations?.includes("java.lang.Deprecated");

export interface Milestone { id: string; repository: string; title: string; date: string; commits: string[]; kind: string; version: string; tag: string; addon: string | null; release_notes: string | null }
export async function loadMilestones(): Promise<Milestone[]> {
  return loadChunk("milestones.jsonl") as Promise<Milestone[]>;
}
/** milestone id -> commits between the previous ZAP release and this one, and the top contributors (published names). */
export type CoreWindows = Record<string, { n: number; top: [string, number][]; by?: Record<string, number> }>;
let coreWindowsCache: Promise<CoreWindows> | null = null;
export function loadCoreWindows(): Promise<CoreWindows> {
  if (!coreWindowsCache) coreWindowsCache = fetchText(`${DATA_DIR}/core_release_windows.json`).then(t => JSON.parse(t));
  return coreWindowsCache;
}
/** GitHub source tree at a release tag. */
export function githubTag(repo: Repo, tag: string): string {
  return `${repo.url.replace(/\.git$/, "")}/tree/${tag}`;
}

/** repo -> "YYYY-MM" -> [commits, distinct authors, lines added, lines deleted]; small, drives the zoomable timeline. */
export type Timeline = Record<string, Record<string, number[]>>;
let timelineCache: Promise<Timeline> | null = null;
export function loadTimeline(): Promise<Timeline> {
  if (!timelineCache) timelineCache = fetchText(`${DATA_DIR}/timeline.json`).then(t => JSON.parse(t));
  return timelineCache;
}

/** Module id -> first and last commit day, commits touching it and lines changed (added + deleted). */
export interface ModuleActivity { first: string; last: string; commits: number; lines: number }
let activityCache: Promise<Record<string, ModuleActivity>> | null = null;
export function loadModuleActivity(): Promise<Record<string, ModuleActivity>> {
  if (!activityCache) activityCache = fetchText(`${DATA_DIR}/module_activity.json`).then(t => JSON.parse(t));
  return activityCache;
}

/** Curated: names that are one person, and how that person is shown (contributors/aliases.json). Empty when the dataset has none. */
export interface ContributorAliases { people: { display: string; names: string[] }[] }
let aliasCache: Promise<ContributorAliases> | null = null;
export function loadContributorAliases(): Promise<ContributorAliases> {
  if (!aliasCache) aliasCache = fetchText(`${DATA_DIR}/contributor_aliases.json`).then(t => JSON.parse(t)).catch(() => ({ people: [] }));
  return aliasCache;
}

/** A type that other modules extend or implement, and who does: users are [source symbol id, source module id, EXTENDS or IMPLEMENTS]. */
export interface ExtensionPoint { id: string; name: string; qualified_name: string; kind: string; module: string; users: [string, string, string][] }
let pointsCache: Promise<ExtensionPoint[]> | null = null;
export function loadExtensionPoints(): Promise<ExtensionPoint[]> {
  if (!pointsCache) pointsCache = fetchText(`${DATA_DIR}/extension_points.json`).then(t => JSON.parse(t).points);
  return pointsCache;
}

/** Repository -> path -> [[author, commits]], most commits first (at most six), for the same files as FileActivity. */
export type FileAuthors = Record<string, Record<string, [string, number][]>>;
let fileAuthorsCache: Promise<FileAuthors> | null = null;
export function loadFileAuthors(): Promise<FileAuthors> {
  if (!fileAuthorsCache) fileAuthorsCache = fetchText(`${DATA_DIR}/file_authors.json`).then(t => JSON.parse(t));
  return fileAuthorsCache;
}

/** Module id -> "YYYY-MM" -> [commits changing its code, commits changing its help pages, commits changing both]. */
export type CodeDocs = Record<string, Record<string, [number, number, number]>>;
let codeDocsCache: Promise<CodeDocs> | null = null;
export function loadCodeDocs(): Promise<CodeDocs> {
  if (!codeDocsCache) codeDocsCache = fetchText(`${DATA_DIR}/code_docs.json`).then(t => JSON.parse(t));
  return codeDocsCache;
}

/** One file's lineage: earlier names (newest first), activity, and the files that often change with it. */
export interface Lineage { commits: number; first: string; last: string; names?: [string, string, string][]; deleted?: string; with?: [string, number][] }
const lineageCache = new Map<string, Promise<Record<string, Lineage>>>();
export function loadLineage(repo: string): Promise<Record<string, Lineage>> {
  if (!lineageCache.has(repo)) lineageCache.set(repo, fetchText(`${DATA_DIR}/lineage/${repo}.json`).then(t => JSON.parse(t)));
  return lineageCache.get(repo)!;
}

/** Help page links ([source doc id, target doc id], once each) and the pages the help's table of contents and index lead to. */
export interface HelpLinks { links: [string, string][]; toc: string[]; index: string[] }
let helpLinksCache: Promise<HelpLinks> | null = null;
export function loadHelpLinks(): Promise<HelpLinks> {
  if (!helpLinksCache) helpLinksCache = fetchText(`${DATA_DIR}/help_links.json`).then(t => { const d = JSON.parse(t); return { links: d.links, toc: d.toc ?? [], index: d.index ?? [] }; });
  return helpLinksCache;
}

/** "YYYY-MM" -> [[author, module id, commits]] for one year: who committed to which module. */
export type AuthorMonths = Record<string, [string, string, number][]>;
const authorCache = new Map<string, Promise<AuthorMonths>>();
export function loadAuthorModules(year: number): Promise<AuthorMonths> {
  if (!authorCache.has(String(year))) authorCache.set(String(year), fetchText(`${DATA_DIR}/author_modules/${year}.json`).then(t => JSON.parse(t)).catch(() => ({})));
  return authorCache.get(String(year))!;
}

/** Short commit id (10 characters) -> the add-ons it touched, for one zap-extensions year. A commit touching several is listed under each. */
export type CommitAddons = Record<string, string[]>;
const commitAddonCache = new Map<string, Promise<CommitAddons>>();
export function loadCommitAddons(year: string): Promise<CommitAddons> {
  if (!commitAddonCache.has(year)) commitAddonCache.set(year, fetchText(`${DATA_DIR}/commit_modules/${year}.json`).then(t => JSON.parse(t)).catch(() => ({})));
  return commitAddonCache.get(year)!;
}

/** Current path -> "MM" -> commits that changed the file that month, for one repository and year. Translations and binaries are left out. */
export type FileChurn = Record<string, Record<string, number>>;
const churnCache = new Map<string, Promise<FileChurn>>();
export function loadFileChurn(repo: string, year: string): Promise<FileChurn> {
  const key = `${repo}/${year}`;
  if (!churnCache.has(key)) churnCache.set(key, fetchText(`${DATA_DIR}/file_churn/${repo}/${year}.json`).then(t => JSON.parse(t)).catch(() => ({})));
  return churnCache.get(key)!;
}

/** Curated dated facts with a source, for "On this day". */
export interface DayEvent { date: string; title: string; description: string; source: { label: string; url: string } }
let eventsCache: Promise<DayEvent[]> | null = null;
export function loadEvents(): Promise<DayEvent[]> {
  if (!eventsCache) eventsCache = fetchText(`${DATA_DIR}/events.json`).then(t => JSON.parse(t).events as DayEvent[]).catch(() => []);
  return eventsCache;
}

/** Add-on id -> [core path, day it left core, add-on path, day it appeared]: Java files that look moved out of core (inferred from names and dates). */
export type Migrations = Record<string, [string, string, string, string][]>;
let migrationsCache: Promise<Migrations> | null = null;
export function loadMigrations(): Promise<Migrations> {
  if (!migrationsCache) migrationsCache = fetchText(`${DATA_DIR}/migrations.json`).then(t => JSON.parse(t)).catch(() => ({}));
  return migrationsCache;
}

/** One year of renames and moves: [day, old path, new path, short commit id]. */
export type RenameRow = [string, string, string, string];
const renameCache = new Map<string, Promise<RenameRow[]>>();
export function loadRenames(repo: string, year: string): Promise<RenameRow[]> {
  const key = `${repo}/${year}`;
  if (!renameCache.has(key)) renameCache.set(key, fetchText(`${DATA_DIR}/renames/${repo}/${year}.json`).then(t => JSON.parse(t)).catch(() => []));
  return renameCache.get(key)!;
}

/** Repository -> path -> [first day, last day, commits, lines changed] for files that currently declare symbols. */
export type FileActivity = Record<string, Record<string, [string, string, number, number]>>;
let fileActivityCache: Promise<FileActivity> | null = null;
export function loadFileActivity(): Promise<FileActivity> {
  if (!fileActivityCache) fileActivityCache = fetchText(`${DATA_DIR}/file_activity.json`).then(t => JSON.parse(t));
  return fileActivityCache;
}

/** Module id -> "YYYY-MM" -> [commits, distinct authors, lines added, lines deleted], on each file's current path. */
export type ModuleTimeline = Record<string, Record<string, number[]>>;
let sectionTimelineCache: Promise<ModuleTimeline> | null = null;
/** "path:<repo>:<directory>" or "lang:<repo>:<language>" -> month -> same row as ModuleTimeline. */
export function loadSectionTimeline(): Promise<ModuleTimeline> {
  if (!sectionTimelineCache) sectionTimelineCache = fetchText(`${DATA_DIR}/timeline_sections.json`).then(t => JSON.parse(t));
  return sectionTimelineCache;
}
let moduleTimelineCache: Promise<ModuleTimeline> | null = null;
export function loadModuleTimeline(): Promise<ModuleTimeline> {
  if (!moduleTimelineCache) moduleTimelineCache = fetchText(`${DATA_DIR}/timeline_modules.json`).then(t => JSON.parse(t));
  return moduleTimelineCache;
}

/** The core team over time, from the history of the help credits page: each person's listed intervals [from, to or null]. */
export interface CoreTeam { source: string; snapshots: number; first: string; people: { name: string; intervals: [string, string | null][] }[] }
let coreTeamCache: Promise<CoreTeam> | null = null;
export function loadCoreTeam(): Promise<CoreTeam> {
  if (!coreTeamCache) coreTeamCache = fetchText(`${DATA_DIR}/core_team.json`).then(t => JSON.parse(t));
  return coreTeamCache;
}

/** The History page for a repository between two dates (whole months), optionally narrowed to one author (a display or git name). */
export function historyLink(repo: string, from: string, to: string, author?: string): string {
  const q = new URLSearchParams({ repo, from: from.slice(0, 7), to: to.slice(0, 7) });
  if (author) q.append("author", author);
  return `/history?${q}`;
}

/** The database tables a repository defines (db_schema.json): columns with types and keys, the files that define them, and the edges between them. */
export interface DbColumn { name: string; type: string; pk: boolean; nullable: boolean; identity: boolean; default: string | null }
export interface DbTable { id: string; name: string; external?: boolean; files: string[]; owner: string | null; columns: DbColumn[] }
export interface DbEdge { from: string; to: string; kind: "declared" | "inferred"; columns: [string, string][] }
export interface DbSchema { id: string; repository: string; title: string; module?: string; tables: DbTable[]; edges: DbEdge[] }
let dbSchemaCache: Promise<DbSchema[]> | null = null;
export function loadDbSchemas(): Promise<DbSchema[]> {
  if (!dbSchemaCache) dbSchemaCache = fetchText(`${DATA_DIR}/db_schema.json`).then(t => JSON.parse(t).schemas as DbSchema[]);
  return dbSchemaCache;
}

/** Commits a person wrote for a story (0 when none): `authors` maps git author names to the story's cited commits. */
export function storyShare(story: Story, names: string[]): number {
  const mine = new Set(names.map(n => n.toLowerCase()));
  return Object.entries(story.authors ?? {}).reduce((a, [who, n]) => a + (mine.has(who.toLowerCase()) ? n : 0), 0);
}

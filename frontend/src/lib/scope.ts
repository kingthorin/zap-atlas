import { createContext, useContext } from "react";
import { Timeline, loadAuthorModules, loadContributorAliases, loadHistoryIndex } from "./data";

/** A contributor the whole site is scoped to: the address starts with their name (/kingthorin/graph), and everything shows only their work. */
export interface Scope { slug: string; display: string; names: string[] }

/** First address segments that are pages, so a contributor cannot take their name. */
export const RESERVED = new Set(["repositories", "history", "timeline", "graph", "source", "lineage", "file", "files", "packages", "code", "search", "stories", "commit", "addon", "module",
  "extension-points", "releases", "release", "doc", "symbol", "data", "assets"]);

export const slugOf = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "-");
export const ScopeContext = createContext<Scope | null>(null);
export const useScope = () => useContext(ScopeContext);

/** The segment after the site's base path, or "" when there is none. */
export function firstSegment(pathname = window.location.pathname): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  return decodeURIComponent(rest.split("/")[1] ?? "");
}

let authorSlugsCache: Promise<Set<string>> | null = null;
/** Slugs of every git author name that has changes in the data; a curated person with none of their names here has no profile to show. */
function authorSlugs(): Promise<Set<string>> {
  return (authorSlugsCache ??= (async () => {
    const out = new Set<string>(), years = new Set<number>();
    for (const ys of Object.values(await loadHistoryIndex())) for (const y of Object.keys(ys)) years.add(+y);
    for (const y of years) for (const rows of Object.values(await loadAuthorModules(y))) for (const [who] of rows) out.add(slugOf(who));
    return out;
  })());
}

/** Who the first address segment names: a person in the curated alias list (any of their names or their display) who has commits, or any git author name. Null when nobody. */
export async function resolveScope(segment: string): Promise<Scope | null> {
  const key = slugOf(segment);
  if (!key || RESERVED.has(key)) return null;
  const aliases = await loadContributorAliases(), authors = await authorSlugs();
  for (const p of aliases.people) {
    const all = [p.display, ...p.names];
    if (all.some(n => slugOf(n) === key) && all.some(n => authors.has(slugOf(n)))) return { slug: segment, display: p.display, names: p.names };
  }
  if (!authors.has(key)) return null;
  for (const y of [...new Set(Object.values(await loadHistoryIndex()).flatMap(ys => Object.keys(ys).map(Number)))].sort((x, z) => z - x)) {
    for (const rows of Object.values(await loadAuthorModules(y))) {
      const hit = rows.find(([who]) => slugOf(who) === key);
      if (hit) return { slug: segment, display: hit[0], names: [hit[0]] };
    }
  }
  return null;
}

/** The monthly timeline for one person: module changes per repository and month (a commit touching several modules counts in each); lines are not known per person, so they are 0. */
export async function scopedTimeline(scope: Scope): Promise<Timeline> {
  const mine = new Set(scope.names.map(n => n.toLowerCase())), out: Timeline = {};
  const years = new Set<number>(), index = await loadHistoryIndex();
  for (const repo of Object.keys(index)) out[repo] = {};            // every repository has a series, empty when they never worked in it
  for (const ys of Object.values(index)) for (const y of Object.keys(ys)) years.add(+y);
  for (const y of years) for (const [month, rows] of Object.entries(await loadAuthorModules(y))) for (const [who, id, n] of rows) {
    if (!mine.has(who.toLowerCase())) continue;
    const repo = id.split(":")[1], cell = ((out[repo] ??= {})[month] ??= [0, 1, 0, 0]);
    cell[0] += n;
  }
  return out;
}

/** The months a person was active (first and last) and the repository they changed most, for the header links in contributor mode. */
export async function scopePeriod(scope: Scope): Promise<{ first: string; last: string; repo: string } | null> {
  const tl = await scopedTimeline(scope), months: string[] = [], byRepo: [string, number][] = [];
  for (const [repo, ms] of Object.entries(tl)) {
    let n = 0;
    for (const [m, c] of Object.entries(ms)) { months.push(m); n += c[0]; }
    byRepo.push([repo, n]);
  }
  if (!months.length) return null;
  months.sort();
  return { first: months[0], last: months[months.length - 1], repo: byRepo.sort((a, b) => b[1] - a[1])[0][0] };
}

/** The address slugs that open a contributor profile: every curated name and every git author name. A credited person with no commits has none. */
export async function knownContributors(): Promise<Set<string>> {
  const out = new Set(await authorSlugs());
  for (const p of (await loadContributorAliases()).people) {
    const all = [p.display, ...p.names];
    if (all.some(n => out.has(slugOf(n)))) for (const n of all) out.add(slugOf(n));        // a person with commits under any of their names
  }
  return out;
}

/** A full-page address into contributor mode for this name (the mode is chosen when the site loads). */
export const contributorHref = (name: string) => `${import.meta.env.BASE_URL}${encodeURIComponent(slugOf(name))}`;

/** Commits per module (module id to count, all years) for one person, from the per-month author shards. Used by graph views that show only the modules they changed. */
export async function scopedModuleCommits(scope: Scope): Promise<Map<string, number>> {
  const mine = new Set(scope.names.map(n => n.toLowerCase())), out = new Map<string, number>(), years = new Set<number>();
  for (const ys of Object.values(await loadHistoryIndex())) for (const y of Object.keys(ys)) years.add(+y);
  for (const y of years) for (const rows of Object.values(await loadAuthorModules(y))) for (const [who, id, n] of rows) if (mine.has(who.toLowerCase())) out.set(id, (out.get(id) ?? 0) + n);
  return out;
}

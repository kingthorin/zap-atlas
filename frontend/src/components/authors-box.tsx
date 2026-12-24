import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { loadContributorAliases, loadFileAuthors } from "../lib/data";
import { useScope } from "../lib/scope";
import { qv } from "../lib/routes";
import { isBot } from "./sweep";

/**
 * Who changed these files most, from each file's top six authors (names merged through the contributor list, bots left out).
 * For several files (a package) the counts add up, so a person who is in some files' top six but not others' is slightly under-counted.
 * Shown for everyone; in contributor mode the person's own row is marked, or the box says they are not among the top authors.
 */
export default function AuthorsBox({ repo, paths, title = "Who changed this" }: { repo: string; paths: string[]; title?: string }) {
  const scope = useScope();
  const [rows, setRows] = useState<{ name: string; n: number }[] | null>(null);
  const key = `${repo}\u0000${paths.join("\u0001")}`;
  useEffect(() => {
    let live = true;
    Promise.all([loadFileAuthors(), loadContributorAliases()]).then(([all, aliases]) => {
      const display = new Map<string, string>();
      for (const p of aliases.people) for (const n of [p.display, ...p.names]) display.set(n.toLowerCase(), p.display);
      const sum = new Map<string, number>();
      for (const p of paths) for (const [who, n] of all[repo]?.[p] ?? []) {
        if (isBot(who)) continue;
        const name = display.get(who.toLowerCase()) ?? who;
        sum.set(name, (sum.get(name) ?? 0) + n);
      }
      if (live) setRows([...sum].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)));
    }).catch(() => live && setRows([]));
    return () => { live = false; };
  }, [key]);
  if (!rows) return null;
  const total = rows.reduce((s, r) => s + r.n, 0);
  const mine = scope ? rows.find(r => r.name === scope.display || scope.names.includes(r.name)) : undefined;
  return (
    <section aria-label={title} className="space-y-1">
      <h2 className="text-lg font-semibold">{title}</h2>
      {rows.length === 0 ? <p className="text-sm text-slate-600">No commits by named people are recorded for {paths.length === 1 ? "this file" : "these files"}.</p> : (
        <>
          <ol className="text-sm divide-y divide-slate-100">
            {rows.slice(0, 8).map(r => (
              <li key={r.name} className={`py-0.5 flex justify-between gap-3 ${r === mine ? "font-semibold" : ""}`}>
                <Link className="text-indigo-600 hover:underline" to={`/history?author=${qv(r.name)}`}>{r.name}{r === mine && " (this person)"}</Link>
                <span className="tabular-nums text-slate-600">{r.n} commits ({Math.round((100 * r.n) / total)}%)</span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-slate-600">Counts are commits that changed the file, on its current path{paths.length > 1 ? ", added up over its files" : ""}; shares are of the commits counted here.</p>
        </>
      )}
      {scope && !mine && rows.length > 0 && <p className="text-xs text-slate-600">{scope.display} is not among the top authors here.</p>}
    </section>
  );
}

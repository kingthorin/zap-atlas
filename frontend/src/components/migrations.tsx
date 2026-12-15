import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AddOn, Migrations, loadAddons, loadMigrations } from "../lib/data";
import { idPath, qv } from "../lib/routes";

/** Java files that look moved out of core into add-ons, one row per add-on. ``addonId`` limits it to one add-on; ``from`` and ``to`` ("YYYY-MM") to when the file left core. */
export default function MovedFromCore({ addonId, from, to }: { addonId?: string; from?: string; to?: string }) {
  const [moves, setMoves] = useState<Migrations>({});
  const [addons, setAddons] = useState<AddOn[]>([]);
  useEffect(() => { loadMigrations().then(setMoves); loadAddons().then(setAddons).catch(() => {}); }, []);
  const rows = useMemo(() => Object.entries(moves)
    .filter(([id]) => !addonId || id === addonId)
    .map(([id, files]) => [id, files.filter(f => (!from || f[1].slice(0, 7) >= from) && (!to || f[1].slice(0, 7) <= to))] as const)
    .filter(([, files]) => files.length > 0)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])), [moves, addonId, from, to]);
  if (rows.length === 0) return null;
  const total = rows.reduce((n, [, files]) => n + files.length, 0);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-700">Moved out of core{addonId ? "" : ` (${total} ${total === 1 ? "file" : "files"} in ${rows.length} ${rows.length === 1 ? "add-on" : "add-ons"})`}</summary>
      <ul className="mt-2 max-w-4xl space-y-1 text-sm" aria-label="Moved out of core">
        {rows.map(([id, files]) => {
          const years = [...new Set(files.map(f => f[1].slice(0, 4)))].join(", ");
          return (
            <li key={id}>
              <details>
                <summary className="cursor-pointer">
                  {addonId ? "" : <Link className="text-indigo-600 hover:underline" to={`/addon/${idPath(id)}`}>{addons.find(a => a.id === id)?.name ?? id}</Link>}
                  {addonId ? "" : ": "}{files.length} {files.length === 1 ? "file" : "files"}, removed from core in {years}
                </summary>
                <ul className="ml-4 mt-1 divide-y divide-slate-100">
                  {files.map(f => (
                    <li key={f[0]} className="py-0.5 break-all font-mono">
                      <Link className="text-indigo-600 hover:underline" to={`/lineage?repo=zaproxy&path=${qv(f[0])}`} title={f[0]}>{f[0].split("/").pop()}</Link>
                      <span className="text-slate-500"> removed from core {f[1]}, </span>
                      <Link className="text-indigo-600 hover:underline" to={`/lineage?repo=zap-extensions&path=${qv(f[2])}`} title={f[2]}>{f[2].split("/").slice(2).join("/")}</Link>
                      <span className="text-slate-500"> in the add-on {f[3]}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-xs text-slate-600">Inferred: a Java file deleted from core and a file with the same name that appeared in an add-on from five years before to a year after. Files that were renamed during the move are not found.</p>
    </details>
  );
}

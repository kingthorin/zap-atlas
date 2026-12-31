import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { loadFileAuthors } from "../lib/data";
import { PrAuthor, PrData, PrMapping, loadPrAuthor, prKey } from "../lib/pr";
import { Scope, slugOf } from "../lib/scope";
import { qv } from "../lib/routes";
import { plural } from "../pages/graph/deps";

/**
 * Contributor mode on a pull request: whether it is this person's, and if not, who wrote it. With `files`, for someone else's
 * pull request, also the changed files this person is a top author of (only the top six of each file are recorded).
 */
export default function PrOwner({ pr, mapping, scope, files }: { pr: PrData; mapping: PrMapping; scope: Scope; files: boolean }) {
  const [author, setAuthor] = useState<PrAuthor | null | undefined>(undefined);     // null: the commits could not be read
  const [known, setKnown] = useState<string[] | null>(null);
  const mine = new Set([scope.display, ...scope.names].map(slugOf));
  useEffect(() => {
    let live = true;
    setAuthor(undefined);
    loadPrAuthor(pr).then(a => live && setAuthor(a), () => live && setAuthor(null));
    return () => { live = false; };
  }, [pr]);
  const theirs = !!author && [...author.names, ...(author.how === "opened" ? [pr.author] : [])].some(n => mine.has(slugOf(n)))
    || mine.has(slugOf(pr.author));
  const listFiles = files && mapping.known && author !== undefined && !theirs;
  useEffect(() => {
    let live = true;
    setKnown(null);
    if (listFiles) loadFileAuthors().then(all => {
      const rows = all[mapping.repository] ?? {};
      const out = pr.files.map(f => [f.path, f.previous].find(p => p && rows[p]?.some(([who]) => mine.has(slugOf(who))))).filter((p): p is string => !!p);
      if (live) setKnown(out);
    }, () => {});
    return () => { live = false; };
  }, [listFiles, pr, mapping, scope]);                                         // eslint-disable-line react-hooks/exhaustive-deps
  if (author === undefined) return <p role="status">Checking who wrote it…</p>;
  const name = author?.names[0] ?? pr.author;
  const why = !author ? " (its commits could not be read)" : author.how === "most" ? " (most commits)" : author.how === "latest" ? " (latest of those with the most commits)" : "";
  return (
    <div className="space-y-1">
      <p className="font-medium">{theirs ? `This is ${scope.display}'s pull request.` : `Written by ${name}${why}, not ${scope.display}.`}</p>
      {listFiles && known && (known.length === 0
        ? <p>{scope.display} is not a top author of any file it changes.</p>
        : <>
            <p>{scope.display} is a top author of {plural(known.length, "file")} it changes:</p>
            <ul className="font-mono text-xs break-all" aria-label={`Files ${scope.display} knows`}>
              {known.map(p => <li key={p}><Link className="text-indigo-600 hover:underline" to={`/code?sel=${qv(`file:${mapping.repository}:${p}`)}&pr=${qv(prKey(pr))}`}>{p.split("/").pop()}</Link></li>)}
            </ul>
          </>)}
      {files && !mapping.known && !theirs && <p>Atlas has no file history for this repository.</p>}
    </div>
  );
}

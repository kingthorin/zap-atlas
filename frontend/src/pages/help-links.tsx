import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Doc, HelpLinks as HelpData, loadDocs, loadHelpLinks, loadModules } from "../lib/data";
import { Loading, ErrorBox } from "../components/ui";
import { idPath } from "../lib/routes";

const TOP = 15;
const docLink = (d: Doc) => <Link className="text-indigo-600 hover:underline" to={`/doc/${idPath(d.id)}`}>{d.title}</Link>;

/**
 * The Code explorer's Help links view: how help pages link to each other. Hubs (most linked to), dead ends (link to nothing),
 * and pages nothing links to. With a module selected, only its pages. No help link crosses from one module to another in this data
 * (add-on help links only to its own pages), so there is no cross-add-on section.
 */
export default function HelpLinks({ selected }: { selected: string }) {
  const [data, setData] = useState<{ docs: Doc[]; help: HelpData; names: Map<string, string> } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([loadDocs(), loadHelpLinks(), loadModules()])
      .then(([docs, help, modules]) => setData({ docs, help, names: new Map(modules.map((m: any) => [m.id, m.name as string])) }))
      .catch(e => setError(e.message));
  }, []);

  const view = useMemo(() => {
    if (!data) return null;
    const byId = new Map(data.docs.map(d => [d.id, d]));
    const links = data.help.links.filter(([s, t]) => byId.has(s) && byId.has(t));
    const inn = new Map<string, number>(), out = new Map<string, number>();
    for (const [s, t] of links) { out.set(s, (out.get(s) ?? 0) + 1); inn.set(t, (inn.get(t) ?? 0) + 1); }
    const inScope = (d: Doc) => !selected || d.module === selected;
    const pages = data.docs.filter(inScope);
    const hubs = [...pages].filter(d => inn.get(d.id)).sort((a, b) => inn.get(b.id)! - inn.get(a.id)! || a.title.localeCompare(b.title)).slice(0, TOP);
    const deadEnds = pages.filter(d => !out.has(d.id)).sort((a, b) => a.title.localeCompare(b.title));
    const nav = new Set([...data.help.toc, ...data.help.index]);
    const byTitle = (a: Doc, b: Doc) => a.title.localeCompare(b.title);
    const orphans = pages.filter(d => !nav.has(d.id) && !inn.has(d.id)).sort(byTitle);          // no way in: not in the toc or index, no page links to it
    const linkOnly = pages.filter(d => !nav.has(d.id) && inn.has(d.id)).sort(byTitle);           // reachable only by following a link
    return { byId, inn, out, pages, hubs, deadEnds, orphans, linkOnly, shownLinks: links.filter(([s, t]) => inScope(byId.get(s)!) || inScope(byId.get(t)!)).length };
  }, [data, selected]);

  if (error) return <ErrorBox message={error} />;
  if (!data || !view) return <Loading />;
  const name = (m: string) => data.names.get(m) ?? m.split(":").slice(2).join(":");
  const list = (docs: Doc[], limit = 60) => docs.length === 0 ? <p className="text-sm italic text-slate-500">None.</p> : (
    <>
      <ul className="text-sm columns-1 sm:columns-2 lg:columns-3 gap-6">
        {docs.slice(0, limit).map(d => <li key={d.id} className="break-inside-avoid">{docLink(d)}{!selected && d.module && <span className="text-slate-500 text-xs"> {name(d.module)}</span>}</li>)}
      </ul>
      {docs.length > limit && <p className="text-xs text-slate-500 mt-1">Showing {limit} of {docs.length}. Select a module to narrow the list.</p>}
    </>
  );

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-600 max-w-3xl">
        How the help pages link to each other: {view.pages.length} pages and {view.shownLinks} links{selected ? ` for ${name(selected)}` : ""}.
        Links come from the page HTML; the table of contents and index come from each help's <code>toc.xml</code> and <code>index.xml</code>.
        {selected ? " Clear the module selection to see every page." : " Select a module in the tree to see just its pages."}
      </p>
      <section aria-label="Hubs"><h3 className="font-semibold">Hubs: most linked to</h3>
        {view.hubs.length === 0 ? <p className="text-sm italic text-slate-500">None.</p> : (
          <ol className="text-sm list-decimal pl-5">
            {view.hubs.map(d => <li key={d.id}>{docLink(d)} <span className="text-slate-500">linked from {view.inn.get(d.id)}{!selected && d.module ? `, ${name(d.module)}` : ""}</span></li>)}
          </ol>
        )}
      </section>
      <section aria-label="Dead ends"><h3 className="font-semibold">Dead ends ({view.deadEnds.length})</h3>
        <p className="text-xs text-slate-500 mb-1">Pages that link to no other help page.</p>{list(view.deadEnds)}</section>
      <section aria-label="Orphans"><h3 className="font-semibold">Orphans ({view.orphans.length})</h3>
        <p className="text-xs text-slate-500 mb-1">Pages that are not in the help's table of contents or index and that no other help page links to: nothing leads to them.</p>{list(view.orphans)}</section>
      <section aria-label="Only reachable by links"><h3 className="font-semibold">Not in the table of contents or index ({view.linkOnly.length})</h3>
        <p className="text-xs text-slate-500 mb-1">Pages that can only be reached by following a link from another page.</p>{list(view.linkOnly)}</section>
    </div>
  );
}

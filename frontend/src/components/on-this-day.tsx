import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DayEvent, Story, loadEvents, loadStories } from "../lib/data";

interface Item { date: string; kind: string; title: string; text: string; to?: string; href?: string; source?: string }
const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];       // 29 for February, so 29 Feb has its own page
const MONTH = (n: number) => new Date(Date.UTC(2000, n - 1, 1)).toLocaleString("en", { month: "short", timeZone: "UTC" });

/** Past stories and curated events that fall on one calendar date (today unless ``otd=MM-DD`` says otherwise), newest year first. */
export default function OnThisDay({ home = false }: { home?: boolean }) {
  const [params, setParams] = useSearchParams();
  const [userOpen, setUserOpen] = useState<boolean | null>(null);       // on History it starts open when there is something to show, until the reader chooses
  const [events, setEvents] = useState<DayEvent[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  useEffect(() => { loadEvents().then(setEvents); loadStories().then(setStories); }, []);
  const now = new Date();
  const today = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const raw = params.get("otd") ?? "";
  const md = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(raw) ? raw : today;      // without otd: today
  const setDay = (v: string) => setParams(p => { const q = new URLSearchParams(p); v && v !== today ? q.set("otd", v) : q.delete("otd"); return q; }, { replace: true });
  const items = useMemo(() => {
    const out: Item[] = [];
    for (const e of events) out.push({ date: e.date, kind: "Event", title: e.title, text: e.description, href: e.source.url, source: e.source.label });
    for (const s of stories) if (s.date?.length === 10) out.push({ date: s.date, kind: "Story", title: s.title, text: s.description, to: `/stories/${s.id.split(":").pop()}` });
    return out.filter(i => i.date.slice(5) === md).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  }, [events, stories, md]);
  const label = `${+md.slice(3)} ${MONTH(+md.slice(0, 2))}`;
  const list = (
    <>
      {items.length === 0 ? <p className="text-slate-600">Nothing recorded for this day.</p> : (
          <ol className="text-sm divide-y divide-slate-100" aria-label="On this day">
            {items.map(i => (
              <li key={`${i.date}${i.kind}${i.title}`} className="py-1 flex gap-3 items-baseline">
                <span className="tabular-nums text-slate-500 w-12 shrink-0">{i.date.slice(0, 4)}</span>
                <span className="w-16 shrink-0 text-slate-500">{i.kind}</span>
                <span className="flex-1 min-w-0">
                  {i.to ? <Link className="text-indigo-600 hover:underline" to={i.to}>{i.title}</Link> : <span className="font-medium">{i.title}</span>}
                  {i.text && <span className="text-slate-600"> - {i.text}</span>}
                  {i.href && <> (<a className="text-indigo-600 hover:underline" href={i.href}>{i.source}</a>)</>}
                </span>
              </li>
            ))}
          </ol>
        )}
    </>
  );
  if (home && items.length === 0) return null;                              // Home: nothing for the day, no section at all
  if (home) {
    return (
      <section aria-label="On this day" className="otd-card rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-2 text-sm">
        <h2 className="text-lg font-semibold">On this day, {label}</h2>
        {list}
        <p className="text-xs text-slate-600">Pick another day on the <Link className="text-indigo-600 hover:underline" to={`/history${raw ? `?otd=${md}` : ""}`}>History page</Link>.</p>
      </section>
    );
  }
  return (
    <details className="text-sm" open={userOpen ?? true} onToggle={e => setUserOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer"><h2 className="inline text-lg font-semibold">On this day</h2></summary>
      <div className="mt-2 space-y-2">
        <div className="flex items-center gap-2 text-sm">
          <select aria-label="Month" value={+md.slice(0, 2)} className="border border-slate-300 rounded px-2 py-0.5 bg-white"
            onChange={e => { const m = +e.target.value; setDay(`${String(m).padStart(2, "0")}-${String(Math.min(+md.slice(3), DAYS[m - 1])).padStart(2, "0")}`); }}>
            {DAYS.map((_, k) => <option key={k} value={k + 1}>{MONTH(k + 1)}</option>)}
          </select>
          <select aria-label="Day of the month" value={+md.slice(3)} className="border border-slate-300 rounded px-2 py-0.5 bg-white"
            onChange={e => setDay(`${md.slice(0, 2)}-${String(+e.target.value).padStart(2, "0")}`)}>
            {Array.from({ length: DAYS[+md.slice(0, 2) - 1] }, (_, k) => <option key={k} value={k + 1}>{k + 1}</option>)}
          </select>
          {md !== today && <button className="text-indigo-600 hover:underline" onClick={() => setDay("")}>Today</button>}
        </div>
        {list}
        <p className="text-xs text-slate-600">Curated events with a source, and stories with a full start date. Releases are not listed. The date range and filters below do not apply.</p>
      </div>
    </details>
  );
}

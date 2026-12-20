import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Timeline } from "../lib/data";

/** The last `n` months of a repository's commits, oldest first, ending at the newest month in the data. */
export function recentMonths(tl: Timeline, repo: string, n: number): { month: string; commits: number }[] {
  const rows = tl[repo] ?? {};
  const all = Object.keys(tl).flatMap(r => Object.keys(tl[r]));
  const [ey, em] = all.sort().at(-1)!.split("-").map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(ey, em - 1 - i, 1));
    const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({ month, commits: rows[month]?.[0] ?? 0 });
  }
  return out;
}

/** A small bar chart of monthly commits; the label carries the numbers for screen readers. */
export function Sparkline({ data, label }: { data: { month: string; commits: number }[]; label: string }) {
  const max = Math.max(1, ...data.map(d => d.commits));
  const w = 4, h = 28;
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${data.length * w} ${h}`} className="w-full h-7 text-indigo-500" preserveAspectRatio="none">
      {data.map((d, i) => {
        const bar = d.commits ? Math.max(1.5, (d.commits / max) * h) : 0.6;
        return <rect key={d.month} x={i * w} y={h - bar} width={w - 0.8} height={bar} fill="currentColor" opacity={d.commits ? 1 : 0.25}><title>{d.month}: {d.commits} commits</title></rect>;
      })}
    </svg>
  );
}

const level = (n: number, max: number) => (n === 0 ? 0 : Math.min(4, 1 + Math.floor((n / max) * 4 - 1e-9)));
const SHADE = ["heat-0", "bg-indigo-200 heat-1", "bg-indigo-300 heat-2", "bg-indigo-500 heat-3", "bg-indigo-700 heat-4"];
/** The background class for a count out of a maximum: darker is more, as on GitHub; shared by every activity grid. */
export const shade = (n: number, max: number) => SHADE[level(n, max)];

type Col = { days: (string | null)[]; label: string } | null;   // null is the blank column between years

/**
 * Days from `from` to `to` (YYYY-MM-DD, inclusive), one column per week and shaded by commit count. The columns run on from year to year
 * (one blank column between years) and wrap to fit the width of the screen, not at year ends. Days with commits are buttons that pick that day.
 */
export function Heatmap({ counts, day, onPick, from, to }: { counts: Map<string, number>; day: string; onPick: (d: string) => void; from: string; to: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth || 1000);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cols: Col[] = [];
  const y0 = +from.slice(0, 4), y1 = +to.slice(0, 4);
  for (let y = y0; y <= y1; y++) {
    const first = from > `${y}-01-01` ? from : `${y}-01-01`, last = to < `${y}-12-31` ? to : `${y}-12-31`;
    const t0 = Date.parse(first + "T00:00:00Z"), t1 = Date.parse(last + "T00:00:00Z");
    let cur: (string | null)[] = Array(new Date(t0).getUTCDay()).fill(null);
    let label = "";
    const flush = () => { if (cur.length) { while (cur.length < 7) cur.push(null); cols.push({ days: cur, label }); } cur = []; label = ""; };
    for (let t = t0; t <= t1; t += 86400000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (!label && (d.slice(8) === "01" || d === first)) label = new Date(t).toLocaleString("en", { month: "short", timeZone: "UTC" }) + (d.slice(5, 7) === "01" || d === from ? ` ${d.slice(0, 4)}` : "");
      cur.push(d);
      if (cur.length === 7) flush();
    }
    flush();
    if (y < y1) cols.push(null);
  }

  const GAP = 2, MIN = 14, MAX = 26;
  const fit = Math.max(1, Math.floor((width + GAP) / (MIN + GAP)));
  const perLine = Math.min(cols.length, fit);
  const cell = Math.max(MIN, Math.min(MAX, Math.floor((width + GAP) / perLine - GAP)));
  const lines: Col[][] = [];
  for (let i = 0; i < cols.length; i += perLine) {
    const line = cols.slice(i, i + perLine);
    while (line.length && line[0] === null) line.shift();
    while (line.length && line[line.length - 1] === null) line.pop();
    if (line.length) lines.push(line);
  }
  const max = Math.max(1, ...counts.values());
  return (
    <div ref={box} className="w-full space-y-2" aria-label={`Commits per day from ${from} to ${to}`} role="group">
      {lines.map((line, li) => (
        <div key={li} className="grid" style={{ gridTemplateColumns: `repeat(${line.length}, ${cell}px)`, gridTemplateRows: `14px repeat(7, ${cell}px)`, gap: GAP }}>
          {line.map((c, ci) => c && c.label ? <span key={`l${ci}`} className="text-[10px] text-slate-500 leading-[14px] whitespace-nowrap" style={{ gridColumn: ci + 1, gridRow: 1 }}>{c.label}</span> : null)}
          {line.map((c, ci) => c?.days.map((d, ri) => {
            const pos = { gridColumn: ci + 1, gridRow: ri + 2 };
            if (!d) return <span key={`${ci}-${ri}`} aria-hidden="true" style={pos} />;
            const n = counts.get(d) ?? 0;
            if (!n) return <span key={d} aria-hidden="true" title={`${d}: no commits`} className={`rounded-sm ${SHADE[0]}`} style={pos} />;
            return (
              <button key={d} type="button" title={`${d}: ${n} commits`} aria-label={`${d}: ${n} commits`} aria-pressed={day === d}
                onClick={() => onPick(day === d ? "" : d)} style={pos}
                className={`rounded-sm ${SHADE[level(n, max)]} ${day === d ? "ring-2 ring-slate-900 heat-pick" : ""}`} />
            );
          }))}
        </div>
      ))}
    </div>
  );
}

export function HeatmapLegend() {
  return <div className="flex items-center gap-1 text-[10px] text-slate-500" aria-hidden="true">Less {SHADE.map(s => <span key={s} className={`inline-block w-3 h-3 rounded-sm ${s}`} />)} More</div>;
}

const nextMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };

/**
 * Every month of a repository as bars with a range brush: drag the band to move it, drag its edges (or use the arrow keys on them) to resize it.
 * Release lines mark core releases; blocks under the bars count add-on releases per month and open the Releases page for that month.
 * `from` and `to` are inclusive YYYY-MM months.
 */
export function EraBars({ repo, months, releases, addonReleases, from, to, onRange }: {
  repo: string; months: Record<string, number[]>; releases: { date: string; version: string }[]; addonReleases: string[];
  from: string; to: string; onRange: (from: string, to: string) => void;
}) {
  const keys = Object.keys(months).sort();
  const [drag, setDrag] = useState<{ mode: "move" | "start" | "end"; x0: number; a: number; b: number } | null>(null);
  const [live, setLive] = useState<[number, number] | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [focused, setFocused] = useState<"start" | "end" | null>(null);
  if (!keys.length) return null;
  const [y0] = keys[0].split("-").map(Number), [y1] = keys.at(-1)!.split("-").map(Number);
  const total = (y1 - y0 + 1) * 12, h = 60;
  const idx = (ym: string) => { const [y, m] = ym.split("-").map(Number); return (y - y0) * 12 + m - 1; };
  const ym = (i: number) => `${y0 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
  const clamp = (i: number) => Math.max(0, Math.min(total - 1, i));
  const a = live ? live[0] : clamp(idx(from)), b = live ? live[1] : clamp(idx(to));
  const max = Math.max(1, ...keys.map(k => months[k][0]));
  const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => String(y0 + i));
  const perMonth = new Map<string, number>();
  for (const d of addonReleases) perMonth.set(d.slice(0, 7), (perMonth.get(d.slice(0, 7)) ?? 0) + 1);
  const maxRel = Math.max(1, ...perMonth.values());

  const monthAt = (clientX: number) => { const r = svg.current!.getBoundingClientRect(); return clamp(Math.floor(((clientX - r.left) / r.width) * total)); };
  const begin = (mode: "move" | "start" | "end") => (e: React.PointerEvent) => {
    e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDrag({ mode, x0: monthAt(e.clientX), a, b });
  };
  const moveTo = (e: React.PointerEvent) => {
    if (!drag) return;
    const m = monthAt(e.clientX);
    if (drag.mode === "move") { const d = Math.max(-drag.a, Math.min(total - 1 - drag.b, m - drag.x0)); setLive([drag.a + d, drag.b + d]); }
    else if (drag.mode === "start") setLive([Math.min(m, drag.b), drag.b]);
    else setLive([drag.a, Math.max(m, drag.a)]);
  };
  const end = () => { if (live) onRange(ym(live[0]), ym(live[1])); setDrag(null); setLive(null); };
  const key = (which: "start" | "end") => (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    if (which === "start") onRange(ym(Math.max(0, Math.min(b, a + step))), ym(b)); else onRange(ym(a), ym(Math.min(total - 1, Math.max(a, b + step))));
  };
  const long = (i: number) => new Date(Date.UTC(y0 + Math.floor(i / 12), i % 12, 1)).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });
  const short = (i: number) => new Date(Date.UTC(y0 + Math.floor(i / 12), i % 12, 1)).toLocaleString("en", { month: "short", year: "numeric", timeZone: "UTC" });
  const showStart = drag ? drag.mode !== "end" : focused === "start", showEnd = drag ? drag.mode !== "start" : focused === "end";
  const pct = (i: number) => `${(i / total) * 100}%`;
  const handle = (which: "start" | "end", i: number) => (
    <rect role="slider" tabIndex={0} aria-label={which === "start" ? "Range start" : "Range end"} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={total - 1}
      aria-valuenow={i} aria-valuetext={long(i)} onFocus={() => setFocused(which)} onBlur={() => setFocused(null)} onKeyDown={key(which)} onPointerDown={begin(which)}
      x={which === "start" ? i * 4 - 1.5 : (i + 1) * 4 - 1.5} y={0} width={3} height={h} className="fill-indigo-600 focus:fill-amber-500 outline-none" style={{ cursor: "ew-resize" }} />
  );
  return (
    <div className="relative pt-5">
      {(showStart || showEnd) && (
        <div aria-hidden="true" className="absolute top-0 left-0 right-0 h-5 text-xs pointer-events-none">
          {a === b && showStart && showEnd
            ? <span className="absolute -translate-x-1/2 px-1.5 rounded bg-slate-800 text-white whitespace-nowrap" style={{ left: pct(a + 0.5) }}>{short(a)}</span>
            : <>
                {showStart && <span className="absolute px-1.5 rounded bg-slate-800 text-white whitespace-nowrap" style={{ left: pct(a), transform: a > total * 0.85 ? "translateX(-100%)" : undefined }}>{short(a)}</span>}
                {showEnd && <span className="absolute px-1.5 rounded bg-slate-800 text-white whitespace-nowrap" style={{ left: pct(b + 1), transform: "translateX(-100%)" }}>{short(b)}</span>}
              </>}
        </div>
      )}
      <svg ref={svg} role="group" aria-label={`Commits per month from ${y0} to ${y1}, ${releases.length} core releases marked. The shaded range is ${long(a)} to ${long(b)}`}
        viewBox={`0 0 ${total * 4} ${h}`} preserveAspectRatio="none" className="w-full h-16 text-indigo-500 touch-none select-none"
        onPointerMove={moveTo} onPointerUp={end} onPointerCancel={end}>
        {years.slice(1).map((y, i) => <line key={y} x1={(i + 1) * 48} x2={(i + 1) * 48} y1={0} y2={h} stroke="currentColor" className="text-slate-400" strokeOpacity={0.6} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
        <line x1={0} x2={total * 4} y1={h - 0.5} y2={h - 0.5} stroke="currentColor" className="text-slate-600" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        {keys.map(k => { const n = months[k][0], bar = Math.max(1, (n / max) * (h - 4)); return <rect key={k} x={idx(k) * 4} y={h - bar} width={3.2} height={bar} fill="currentColor"><title>{k}: {n} commits</title></rect>; })}
        {releases.map(r => <line key={r.version + r.date} x1={idx(r.date.slice(0, 7)) * 4 + 1.6} x2={idx(r.date.slice(0, 7)) * 4 + 1.6} y1={0} y2={h} stroke="currentColor" className="text-amber-600" strokeWidth={0.8}><title>{r.version} ({r.date.slice(0, 10)})</title></line>)}
        <rect x={a * 4} y={0} width={(b - a + 1) * 4} height={h} className="brush-band fill-indigo-500/25 stroke-indigo-600" strokeWidth={0.6} vectorEffect="non-scaling-stroke" style={{ cursor: "grab" }} onPointerDown={begin("move")} />
        {handle("start", a)}{handle("end", b)}
      </svg>
      {perMonth.size > 0 && (
        <div className="relative h-3 mt-0.5" aria-label="Add-on releases per month">
          {[...perMonth].map(([m, n]) => (
            <Link key={m} to={`/releases?kind=addon-release&repo=${repo}&from=${m}-01&to=${nextMonth(m)}-01`} aria-label={`${n} add-on ${n === 1 ? "release" : "releases"} in ${m}`} title={`${m}: ${n} add-on ${n === 1 ? "release" : "releases"}`}
              className="absolute top-0 h-3 rounded-sm bg-amber-600" style={{ left: pct(idx(m)), width: `max(2px, calc(${100 / total}% - 1px))`, opacity: 0.35 + 0.65 * (n / maxRel) }} />
          ))}
        </div>
      )}
      <div className="flex text-[11px]">
        {years.map(y => (
          <button key={y} type="button" onClick={() => onRange(`${y}-01`, `${y}-12`)} title={`Show ${y}`}
            className={`flex-1 min-w-0 truncate px-0 py-0.5 text-[9px] sm:text-[11px] hover:underline ${+y >= +ym(a).slice(0, 4) && +y <= +ym(b).slice(0, 4) ? "font-bold text-slate-900" : "text-slate-500"}`}>{y}</button>
        ))}
      </div>
      <p className="text-[11px] text-slate-500">Bars are commits per month. Drag the shaded range to move it, or its edges to resize it (arrow keys work on the edges). Amber lines are core releases; amber blocks count add-on releases and open the Releases page.</p>
    </div>
  );
}

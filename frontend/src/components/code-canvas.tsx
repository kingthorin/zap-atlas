import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CanvasModel, NODE_H, NODE_W, layerOf } from "../lib/canvas";

/** Link colours by layer; the same in the legend. */
export const LAYER_COLOUR: Record<string, string> = { calls: "#6366f1", inherit: "#059669", imports: "#d97706", typeflow: "#e11d48" };
const LAYER_ORDER = Object.keys(LAYER_COLOUR), LANE = 7;
const words = (types: Map<string, number>) => [...types].sort((a, b) => b[1] - a[1]).map(([t, c]) => `${(t === "DISPATCHES_TO" ? "overridden by" : t.toLowerCase().replace(/_/g, " "))} ${c}`).join(", ");

/**
 * Draws a canvas model as SVG: boxes for nodes (filled by the chosen colour mode), curved links coloured by layer and as thick as
 * their count. Hovering or focusing a node fades what it is not linked to; a click or Enter picks it. Zoom with the buttons.
 */
export default function CodeCanvas({ model, fills, rings, touched, selected, pick, stuck, label, expand }: {
  model: CanvasModel; fills: string[]; rings?: boolean[]; selected: string; pick: (key: string) => void; label: string;
  /** Keys a pull request in the address changes: their boxes carry a "PR" tag. */
  touched?: Set<string>;
  /** Path only: boxes with nowhere further to go. A click marks one and leaves the diagram as it is. */
  stuck?: Set<string>;
  /** Focus only: a round button on the outer side of each box shows or hides that box's own neighbours. */
  expand?: { open: (key: string) => boolean; toggle: (key: string) => void };
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [marked, setMarked] = useState<string | null>(null);
  const [hot, setHot] = useState<number | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; head: string; lines: string[] } | null>(null);
  // While the diagram scrolls, boxes slide under a still pointer; reacting to that re-renders the whole SVG on every frame and makes the scroll stutter.
  const quiet = useRef(0);
  const calm = () => performance.now() < quiet.current;
  const showAt = (x: number, y: number, head: string, lines: string[]) => { if (!calm()) setTip({ x, y, head, lines }); };
  const showFor = (el: Element, head: string, lines: string[]) => { const b = el.getBoundingClientRect(); showAt(b.left + b.width / 2, b.bottom, head, lines); };
  const fit = () => { const w = box.current?.clientWidth ?? model.width; setScale(Math.max(0.6, Math.min(1, (w - 4) / (model.width + 60)))); };
  useLayoutEffect(() => setScale(1), [model]);   // full size, so text and lines stay readable; a wide diagram scrolls (Fit shrinks it, to 60% at most)
  useEffect(() => { setHot(null); setTip(null); setMarked(null); }, [model]);
  const near = new Set<number>();
  if (hot !== null) { near.add(hot); for (const e of model.edges) if (e.s === hot || e.t === hot) { near.add(e.s); near.add(e.t); } }
  const [grabbing, setGrabbing] = useState(false);
  // Dragging the empty background pans the diagram, so there is no need to find the scroll bars; boxes and buttons still click.
  const startPan = (ev: React.PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!el || ev.button !== 0 || (ev.target as Element).closest(".cc-node, .cc-expand")) return;
    const r = el.getBoundingClientRect();
    if (ev.clientX - r.left >= el.clientWidth || ev.clientY - r.top >= el.clientHeight) return;   // the scroll bars are the browser's own: leave them alone
    const x = ev.clientX, y = ev.clientY, left = el.scrollLeft, top = el.scrollTop;
    setGrabbing(true);
    const move = (m: PointerEvent) => { el.scrollLeft = left - (m.clientX - x); el.scrollTop = top - (m.clientY - y); };
    const up = () => { setGrabbing(false); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    ev.preventDefault();
  };
  const nodes = model.nodes;
  const act = (n: CanvasModel["nodes"][number]) => { if (n.centre) return; if (stuck?.has(n.key)) setMarked(n.key); else pick(n.key); };
  const nodeTip = (n: CanvasModel["nodes"][number]) => [...(touched?.has(n.key) ? ["The pull request changes this."] : []), ...(n.sub ? [n.sub.trim()] : []), n.centre ? "The selection." : n.weight ? `${n.weight} links to or from the selection here.` : "", n.centre ? "" : stuck?.has(n.key) ? "No path continues from here, so a click only marks it." : "Click to make it the selection."].filter(Boolean);
  const path = (s: number, t: number, back: boolean, dy: number) => {
    const a = nodes[s], b = nodes[t], ay = a.y + NODE_H / 2 + dy, by = b.y + NODE_H / 2 + dy;
    if (!back && b.x > a.x) { const x1 = a.x + NODE_W, x2 = b.x, dx = Math.max(40, (x2 - x1) / 2); return `M${x1},${ay} C${x1 + dx},${ay} ${x2 - dx},${by} ${x2},${by}`; }
    if (Math.abs(a.x - b.x) < 1) { const x = a.x + NODE_W, bend = 40 + Math.min(60, Math.abs(ay - by) / 4); return `M${x},${ay} C${x + bend},${ay} ${x + bend},${by} ${x},${by}`; }
    const x1 = a.x, x2 = b.x + NODE_W; return `M${x1},${ay} C${x1 - 50},${ay + 30} ${x2 + 50},${by + 30} ${x2},${by}`;
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 text-sm">
        <span className="text-slate-600">Zoom:</span>
        <button type="button" className="rounded border border-slate-400 px-2 leading-6" aria-label="Zoom out" onClick={() => setScale(s => Math.max(0.3, s / 1.25))}>−</button>
        <button type="button" className="rounded border border-slate-400 px-2 leading-6" aria-label="Zoom in" onClick={() => setScale(s => Math.min(2, s * 1.25))}>+</button>
        <button type="button" className="rounded border border-slate-400 px-2 leading-6" onClick={fit}>Fit</button>
        <span className="tabular-nums text-slate-500">{Math.round(scale * 100)}%</span>
        <span className="text-slate-500">Drag the background to move around.</span>
      </div>
      <div ref={box} onPointerDown={startPan} onScroll={() => { quiet.current = performance.now() + 150; setTip(t => (t ? null : t)); }} style={{ cursor: grabbing ? "grabbing" : "grab", overscrollBehavior: "contain" }} className="code-canvas overflow-auto rounded-xl border border-slate-300 bg-white max-h-[85vh]">
        <svg role="group" aria-label={label} width={(model.width + 60) * scale} height={(model.height + 40) * scale} viewBox={`0 0 ${model.width + 60} ${model.height + 40}`} preserveAspectRatio="xMinYMin meet">
          <defs>
            <clipPath id="cc-clip"><rect x={4} width={NODE_W - 10} height={NODE_H} /></clipPath>
            {Object.entries(LAYER_COLOUR).map(([id, c]) => <marker key={id} id={`cc-arrow-${id}`} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={c} /></marker>)}
          </defs>
          <g>
            {model.edges.flatMap((e, i) => {
              // One line per layer between the same two boxes, side by side, so the colours never sit on top of each other.
              const byLayer = new Map<string, Map<string, number>>();
              for (const [t, c] of e.types) { const l = layerOf(t), m = byLayer.get(l) ?? new Map<string, number>(); m.set(t, c); byLayer.set(l, m); }
              const lanes = LAYER_ORDER.filter(l => byLayer.has(l));
              const dim = hot !== null && e.s !== hot && e.t !== hot;
              return lanes.map((layer, k) => {
                const types = byLayer.get(layer)!, n = [...types.values()].reduce((a, b) => a + b, 0);
                const head = `${nodes[e.s].label} → ${nodes[e.t].label}`, lines = [`${layer === "typeflow" ? "Type flow" : layer === "inherit" ? "Inheritance and API" : layer === "imports" ? "Imports and references" : "Calls and overrides"}: ${words(types)}`, ...(e.back ? ["Points back: the two are part of a cycle."] : [])];
                const d = path(e.s, e.t, e.back, (k - (lanes.length - 1) / 2) * LANE);
                return (
                  <g key={`${i}-${layer}`} onMouseMove={ev => showAt(ev.clientX, ev.clientY + 14, head, lines)} onMouseLeave={() => setTip(null)}>
                    <path d={d} fill="none" stroke={LAYER_COLOUR[layer]} strokeWidth={Math.min(5, 1.5 + Math.log2(n) / 1.5)} strokeDasharray={e.back ? "5 4" : undefined} opacity={dim ? 0.08 : 0.85} markerEnd={`url(#cc-arrow-${layer})`} />
                    <path d={d} fill="none" stroke="transparent" strokeWidth={10} />
                  </g>
                );
              });
            })}
          </g>
          <g>
            {nodes.map((n, i) => {
              const dim = hot !== null && !near.has(i);
              const isSel = n.key === selected || n.centre || n.key === marked;
              return (
                <g key={`${n.key}-${i}`} className="cc-node" role="button" tabIndex={0} transform={`translate(${n.x},${n.y})`} opacity={dim ? 0.3 : 1}
                  onMouseEnter={() => { if (!calm()) setHot(i); }} onMouseMove={ev => showAt(ev.clientX, ev.clientY + 14, n.label, nodeTip(n))} onMouseLeave={() => { setHot(null); setTip(null); }}
                  onFocus={ev => { setHot(i); showFor(ev.currentTarget, n.label, nodeTip(n)); }} onBlur={() => { setHot(null); setTip(null); }}
                  onClick={() => act(n)} onKeyDown={ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); act(n); } }}>
                  <rect width={NODE_W} height={NODE_H} rx={6} fill={fills[i] ?? "#e2e8f0"} stroke={isSel ? "#4338ca" : rings?.[i] ? "#7c3aed" : "#64748b"} strokeWidth={isSel || rings?.[i] ? 3 : 1} />
                  <text clipPath="url(#cc-clip)" fontSize={14}>
                    <tspan x={8} y={n.sub ? 19 : 27} className="cc-label" fontWeight={isSel ? 700 : 500}>{n.label}</tspan>
                    {n.sub && <tspan x={8} y={36} className="cc-sub" fontSize={12}>{` ${n.sub}`}</tspan>}
                  </text>
                  {touched?.has(n.key) && <g className="cc-pr"><rect x={NODE_W - 28} y={-8} width={26} height={16} rx={4} /><text x={NODE_W - 15} y={4} textAnchor="middle" fontSize={11} fontWeight={700}>PR</text></g>}
                </g>
              );
            })}
          </g>
          {expand && nodes[0]?.centre && <g>
            {nodes.map((n, i) => {
              if (n.centre) return null;
              const left = n.x < nodes[0].x, open = expand.open(n.key), what = `${open ? "Hide" : "Show"} ${left ? `what depends on ${n.label}` : `what ${n.label} depends on`}`, hint = ["Adds or removes its busiest neighbours, a step further out."], cx = left ? n.x - 11 : n.x + NODE_W + 11, cy = n.y + NODE_H / 2;
              return (
                <g key={`x-${n.key}-${i}`} className="cc-expand" role="button" tabIndex={0} aria-pressed={open}
                  aria-label={left ? `Show what depends on ${n.label}` : `Show what ${n.label} depends on`}
                  onMouseMove={ev => showAt(ev.clientX, ev.clientY + 14, what, hint)} onMouseLeave={() => setTip(null)}
                  onFocus={ev => showFor(ev.currentTarget, what, hint)} onBlur={() => setTip(null)}
                  onClick={() => expand.toggle(n.key)} onKeyDown={ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); expand.toggle(n.key); } }}>
                  <circle cx={cx} cy={cy} r={8} />
                  <path d={open ? `M${cx - 4},${cy} H${cx + 4}` : `M${cx - 4},${cy} H${cx + 4} M${cx},${cy - 4} V${cy + 4}`} />
                </g>
              );
            })}
          </g>}
        </svg>
      </div>
      {tip && <div aria-hidden="true" className="cc-tip fixed z-50 max-w-xs rounded border border-slate-400 bg-white px-2 py-1 text-xs shadow-lg pointer-events-none" style={{ left: Math.min(tip.x + 8, window.innerWidth - 280), top: tip.y }}>
        <div className="font-semibold break-all">{tip.head}</div>{tip.lines.map(l => <div key={l}>{l}</div>)}</div>}
    </div>
  );
}

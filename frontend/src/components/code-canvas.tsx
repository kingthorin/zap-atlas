import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CanvasModel, NODE_H, NODE_W, dominant, layerOf } from "../lib/canvas";

/** Link colours by layer; the same in the legend. */
export const LAYER_COLOUR: Record<string, string> = { calls: "#6366f1", inherit: "#059669", imports: "#d97706", typeflow: "#e11d48" };
const words = (types: Map<string, number>) => [...types].sort((a, b) => b[1] - a[1]).map(([t, c]) => `${t.toLowerCase().replace(/_/g, " ")} ${c}`).join(", ");

/**
 * Draws a canvas model as SVG: boxes for nodes (filled by the chosen colour mode), curved links coloured by layer and as thick as
 * their count. Hovering or focusing a node fades what it is not linked to; a click or Enter picks it. Zoom with the buttons.
 */
export default function CodeCanvas({ model, fills, rings, selected, pick, label, expand }: {
  model: CanvasModel; fills: string[]; rings?: boolean[]; selected: string; pick: (key: string) => void; label: string;
  /** Focus only: a round button on the outer side of each box shows or hides that box's own neighbours. */
  expand?: { open: (key: string) => boolean; toggle: (key: string) => void };
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [hot, setHot] = useState<number | null>(null);
  const fit = () => { const w = box.current?.clientWidth ?? model.width; setScale(Math.max(0.75, Math.min(1, (w - 4) / (model.width + 60)))); };
  useLayoutEffect(fit, [model]);
  useEffect(() => setHot(null), [model]);
  const near = new Set<number>();
  if (hot !== null) { near.add(hot); for (const e of model.edges) if (e.s === hot || e.t === hot) { near.add(e.s); near.add(e.t); } }
  const nodes = model.nodes;
  const path = (s: number, t: number, back: boolean) => {
    const a = nodes[s], b = nodes[t], ay = a.y + NODE_H / 2, by = b.y + NODE_H / 2;
    if (!back) { const x1 = a.x + NODE_W, x2 = b.x, dx = Math.max(40, (x2 - x1) / 2); return `M${x1},${ay} C${x1 + dx},${ay} ${x2 - dx},${by} ${x2},${by}`; }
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
      </div>
      <div ref={box} className="code-canvas overflow-auto rounded-xl border border-slate-300 bg-white max-h-[75vh]">
        <svg role="group" aria-label={label} width={(model.width + 60) * scale} height={(model.height + 40) * scale} viewBox={`0 0 ${model.width + 60} ${model.height + 40}`} preserveAspectRatio="xMinYMin meet">
          <defs>
            <clipPath id="cc-clip"><rect x={4} width={NODE_W - 10} height={NODE_H} /></clipPath>
            {Object.entries(LAYER_COLOUR).map(([id, c]) => <marker key={id} id={`cc-arrow-${id}`} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={c} /></marker>)}
          </defs>
          <g>
            {model.edges.map((e, i) => {
              const layer = layerOf(dominant(e.types));
              const dim = hot !== null && e.s !== hot && e.t !== hot;
              return (
                <path key={i} d={path(e.s, e.t, e.back)} fill="none" stroke={LAYER_COLOUR[layer]} strokeWidth={Math.min(8, 1 + Math.log2(e.n))} strokeDasharray={e.back ? "5 4" : undefined}
                  opacity={dim ? 0.08 : 0.6} markerEnd={`url(#cc-arrow-${layer})`}>
                  <title>{`${nodes[e.s].label} → ${nodes[e.t].label}: ${words(e.types)}${e.back ? " (points back: part of a cycle)" : ""}`}</title>
                </path>
              );
            })}
          </g>
          <g>
            {nodes.map((n, i) => {
              const dim = hot !== null && !near.has(i);
              const isSel = n.key === selected || n.centre;
              return (
                <g key={`${n.key}-${i}`} className="cc-node" role="button" tabIndex={0} transform={`translate(${n.x},${n.y})`} opacity={dim ? 0.3 : 1}
                  onMouseEnter={() => setHot(i)} onMouseLeave={() => setHot(null)} onFocus={() => setHot(i)} onBlur={() => setHot(null)}
                  onClick={() => !n.centre && pick(n.key)} onKeyDown={ev => { if ((ev.key === "Enter" || ev.key === " ") && !n.centre) { ev.preventDefault(); pick(n.key); } }}>
                  <rect width={NODE_W} height={NODE_H} rx={6} fill={fills[i] ?? "#e2e8f0"} stroke={isSel ? "#4338ca" : rings?.[i] ? "#7c3aed" : "#64748b"} strokeWidth={isSel || rings?.[i] ? 3 : 1} />
                  <text clipPath="url(#cc-clip)" fontSize={12.5}>
                    <tspan x={8} y={n.sub ? 16 : 23} className="cc-label" fontWeight={isSel ? 700 : 500}>{n.label}</tspan>
                    {n.sub && <tspan x={8} y={31} className="cc-sub" fontSize={10.5}>{` ${n.sub}`}</tspan>}
                  </text>
                </g>
              );
            })}
          </g>
          {expand && nodes[0]?.centre && <g>
            {nodes.map((n, i) => {
              if (n.centre) return null;
              const left = n.x < nodes[0].x, open = expand.open(n.key), cx = left ? n.x - 11 : n.x + NODE_W + 11, cy = n.y + NODE_H / 2;
              return (
                <g key={`x-${n.key}-${i}`} className="cc-expand" role="button" tabIndex={0} aria-pressed={open}
                  aria-label={left ? `Show what depends on ${n.label}` : `Show what ${n.label} depends on`}
                  onClick={() => expand.toggle(n.key)} onKeyDown={ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); expand.toggle(n.key); } }}>
                  <circle cx={cx} cy={cy} r={8} />
                  <path d={open ? `M${cx - 4},${cy} H${cx + 4}` : `M${cx - 4},${cy} H${cx + 4} M${cx},${cy - 4} V${cy + 4}`} />
                </g>
              );
            })}
          </g>}
        </svg>
      </div>
    </div>
  );
}

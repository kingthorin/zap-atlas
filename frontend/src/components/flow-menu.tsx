import { useEffect, useId, useRef, useState } from "react";
import { FLOW_GROUPS, Flow } from "../lib/flows";

/**
 * The Named flow menu: a button that opens a list of flows under group names that open to their flows. It is built by hand, not as a select with groups,
 * because the browser draws a select's group headings in a grey of its own that cannot be restyled and is hard to read in the dark theme.
 */
export default function FlowMenu({ current, pick }: { current: Flow | undefined; pick: (f: Flow) => void }) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<string | null>(null);
  const shown = group ?? current?.group ?? null;   // the current flow's group is open when the menu opens
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="inline-flex max-w-full items-center gap-1">
      <span id={`${id}-label`} className="text-slate-600">Named flow:</span>
    <div ref={box} className="relative inline-block min-w-0 max-w-full">
      <button ref={button} id={`${id}-button`} type="button" aria-labelledby={`${id}-label ${id}-button`} aria-expanded={open} aria-controls={`${id}-list`} onClick={() => { setOpen(o => !o); setGroup(null); }}
        className="max-w-full rounded border border-slate-400 bg-white px-2 py-0.5 text-left">
        {current?.title ?? "Choose…"} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div id={`${id}-list`} className="cc-flow-menu absolute left-0 z-20 mt-1 flex max-w-[90vw] flex-col rounded border border-slate-400 bg-white text-sm shadow-lg sm:flex-row">
          <div role="group" aria-label="Flow groups" className="min-w-[11rem] py-1">
            {FLOW_GROUPS.map(g => (
              <button key={g.group} type="button" aria-expanded={shown === g.group} aria-haspopup="true"
                className={`cc-flow-group flex w-full items-center justify-between gap-3 px-3 py-1 text-left font-semibold hover:bg-indigo-50 ${shown === g.group ? "bg-indigo-50" : ""}`}
                onMouseEnter={() => setGroup(g.group)} onClick={() => setGroup(g.group)}
                onKeyDown={e => { if (e.key === "ArrowRight") { setGroup(g.group); e.preventDefault(); } }}>
                {g.group}<span aria-hidden="true">›</span>
              </button>
            ))}
          </div>
          {shown && (
            <div role="group" aria-label={`${shown} flows`} className="cc-flow-items w-max max-w-full border-t border-slate-300 py-1 sm:max-w-[26rem] sm:border-l sm:border-t-0">
              {FLOW_GROUPS.find(g => g.group === shown)?.flows.map(f => (
                <button key={f.id} type="button" aria-current={current?.id === f.id ? "true" : undefined}
                  className={`block w-full px-3 py-1 text-left hover:bg-indigo-50 ${current?.id === f.id ? "font-semibold" : ""}`}
                  onClick={() => { setOpen(false); pick(f); button.current?.focus(); }}>{f.title}</button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
    </div>
  );
}

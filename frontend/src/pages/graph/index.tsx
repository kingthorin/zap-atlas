import { Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { WidthToggle } from "../../components/width";
import { Loading } from "../../components/ui";
import { GRAPH_VIEWS } from "./views";

/** The Graph page: a switcher over the registered views (hidden while there is only one) and the chosen view below it. */
export default function GraphPage() {
  const [params, setParams] = useSearchParams();
  const current = GRAPH_VIEWS.find(v => v.id === params.get("tab")) ?? GRAPH_VIEWS[0];
  const View = current.component;
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        {GRAPH_VIEWS.length > 1 ? (
          <div role="tablist" aria-label="Graph views" className="flex flex-wrap gap-1">
            {GRAPH_VIEWS.map(v => (
              <button key={v.id} role="tab" aria-selected={v.id === current.id} onClick={() => setParams(v.id === GRAPH_VIEWS[0].id ? {} : { tab: v.id })}
                className={`px-3 py-1 rounded text-sm border ${v.id === current.id ? "bg-zap-orange-deep text-white border-zap-orange-deep" : "bg-white text-slate-700 border-slate-300"}`}>{v.label}</button>
            ))}
          </div>
        ) : <span />}
        <WidthToggle />
      </div>
      <Suspense fallback={<Loading />}><View /></Suspense>
    </div>
  );
}

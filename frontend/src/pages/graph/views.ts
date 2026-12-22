import { ComponentType, LazyExoticComponent, lazy } from "react";

/**
 * The Graph page is a container; each view is a swappable display with its own renderer and controls.
 * A view reads and writes its own URL keys (the code graph owns sel, focus, exp, from, to and its `view` mode), so a new view must pick
 * names that do not clash. The container itself uses `tab=`; the first view is the default and is left out of the URL.
 */
export interface GraphViewDef { id: string; label: string; component: LazyExoticComponent<ComponentType> }

export const GRAPH_VIEWS: GraphViewDef[] = [
  { id: "code", label: "Code graph", component: lazy(() => import("./code-graph")) },
  { id: "matrix", label: "Matrix", component: lazy(() => import("./matrix")) },
  { id: "arc", label: "Arcs", component: lazy(() => import("./arc")) },
  { id: "chord", label: "Chords", component: lazy(() => import("./chord")) },
  { id: "treemap", label: "Treemap", component: lazy(() => import("./treemap")) },
  { id: "sunburst", label: "Sunburst", component: lazy(() => import("./sunburst")) },
  { id: "db", label: "Database", component: lazy(() => import("./db-schema")) },
];

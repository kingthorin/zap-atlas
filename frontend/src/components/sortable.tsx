import { useMemo, useState } from "react";

type Value = string | number;
export interface SortState { key: string; dir: "asc" | "desc" }

/**
 * Click-to-sort for a table. `cols` maps a column key to what the column sorts by. Number columns start with the largest first,
 * text columns with A to Z; a second click reverses, a third goes back to the table's own order (`initial`, or as given).
 */
export function useSort<T>(rows: T[], cols: Record<string, (r: T) => Value>, initial: SortState | null = null) {
  const [sort, setSort] = useState<SortState | null>(initial);
  const sorted = useMemo(() => {
    const get = sort && cols[sort.key];
    if (!sort || !get) return rows;
    const sign = sort.dir === "asc" ? 1 : -1;
    return rows.map((r, i) => [r, i, get(r)] as const).sort((a, b) => {
      const x = a[2], y = b[2];
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" });
      return c * sign || a[1] - b[1];
    }).map(t => t[0]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const toggle = (key: string) => setSort(s => {
    const firstDir = typeof (rows[0] && cols[key]?.(rows[0])) === "number" ? "desc" : "asc";
    if (!s || s.key !== key) return { key, dir: firstDir };
    if (s.dir === firstDir) return { key, dir: firstDir === "asc" ? "desc" : "asc" };
    return initial;
  });
  return { sorted, sort, toggle };
}

/** A column header that sorts when clicked; the button inside the `th` carries the sort state for screen readers (`aria-sort`). */
export function SortTh({ label, col, sort, toggle, className = "" }: { label: string; col: string; sort: SortState | null; toggle: (key: string) => void; className?: string }) {
  const on = sort?.key === col;
  return (
    <th className={className} aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => toggle(col)} className="inline-flex items-center gap-1 whitespace-nowrap font-semibold hover:text-indigo-600 text-inherit">
        {label}<span aria-hidden="true" className={`text-[10px] ${on ? "" : "opacity-40"}`}>{on ? (sort!.dir === "asc" ? "▲" : "▼") : "↕"}</span>
      </button>
    </th>
  );
}

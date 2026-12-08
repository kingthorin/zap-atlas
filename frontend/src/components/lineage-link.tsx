import { Link } from "react-router-dom";
import { qv } from "../lib/routes";

/** A small pedigree chart: one name at the left, branching to earlier names and partners on the right. */
export function PedigreeIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 8h3m0 0V4m0 4v4M5 4h3M5 12h3m0-8V2.5M8 4v1.5M8 12v-1.5m0 1.5v1.5M8 2.5h5M8 5.5h5M8 10.5h5M8 13.5h5" />
    </svg>
  );
}

/** A visible pill that opens the lineage of a file (earlier names, files that change with it). */
export default function LineageLink({ repo, path, label = "Lineage" }: { repo: string; path: string; label?: string }) {
  return (
    <Link to={`/lineage?repo=${qv(repo)}&path=${qv(path)}`} title={`File lineage: earlier names and files that change with ${path}`}
      aria-label={`${label}: ${path}`}
      className="inline-flex items-center gap-1 align-middle rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-sans text-xs font-medium text-indigo-700 hover:bg-indigo-100 hover:border-indigo-300">
      <PedigreeIcon />{label}
    </Link>
  );
}

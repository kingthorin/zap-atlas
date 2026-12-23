import { createContext, useContext } from "react";

/** The page-width choice (standard or the whole window), shared by the layout and the title row of each page that offers it. */
export const WidthContext = createContext<{ wide: boolean; toggle: () => void; canWiden: boolean }>({ wide: false, toggle: () => {}, canWiden: false });

const ExpandIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" /></svg>
);
const ShrinkIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h7M14 12h7M7 8l4 4-4 4M17 8l-4 4 4 4" /></svg>
);

/** The width button: only on screens 1352 px and wider, and only on pages that can use the room. */
export function WidthToggle() {
  const { wide, toggle, canWiden } = useContext(WidthContext);
  if (!canWiden) return null;
  return (
    <button className="width-toggle hidden min-[1352px]:flex shrink-0 items-center gap-1.5 px-2.5 py-1 rounded border border-indigo-300 bg-white text-sm font-semibold text-indigo-700 hover:border-indigo-500 hover:bg-indigo-50"
      aria-pressed={wide} onClick={toggle}>
      {wide ? <ShrinkIcon /> : <ExpandIcon />}
      {wide ? "Standard width" : "Full width"}
    </button>
  );
}

/** A title (left) with the width button (right) on one line. */
export function TitleRow({ children }: { children: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-3">{children}<WidthToggle /></div>;
}

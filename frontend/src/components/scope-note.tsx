import { ReactNode } from "react";

/** The line in a view's lead-in that says it shows one person's work: set apart (own line, accent bar, bold label) so it is not missed. */
export default function ScopeNote({ children }: { children: ReactNode }) {
  return <span className="scope-note"><strong>Contributor mode:</strong> {children}</span>;
}

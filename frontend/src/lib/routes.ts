/** Internal route for an entity id, or null if it has no page (e.g. docs open GitHub instead). */
export function routeForEntity(id: string, commitYearHint?: string): string | null {
  const parts = id.split(":");
  const [kind, a] = parts;
  const b = parts.slice(2).join(":");
  switch (kind) {
    case "repo": return "/repositories";
    case "module": return `/module/${a}/${b}`;
    case "addon": return `/addon/${idPath(id)}`;
    case "commit": return `/commit/${a}/${b}${commitYearHint ? `?y=${commitYearHint}` : ""}`;
    case "symbol": return `/symbol/${idPath(id)}`;
    case "doc": return `/doc/${idPath(id)}`;
    case "milestone": return `/release/${idPath(id)}`;
    case "story": return `/stories/${id.split(":").pop()}`;
    default: return null;
  }
}

export const safeHttps = (u: string): string | undefined => (/^https:\/\//i.test(u) ? u : undefined);

/** An entity id as a path segment: colons stay readable (`/symbol/symbol:zaproxy:org.x.Y`); everything else that needs it is escaped. */
export const idPath = (id: string) => encodeURIComponent(id).replace(/%3A/gi, ":");
/** A value in a query string with the characters that need no escaping there (`:`, `/` and `,`) left readable. */
export const qv = (v: string) => encodeURIComponent(v).replace(/%3A/gi, ":").replace(/%2F/gi, "/").replace(/%2C/gi, ",");
/** The same relaxation for a whole address, used to tidy what the router wrote into the address bar. */
export const prettyUrl = (pathname: string, search: string) =>
  pathname.replace(/%3A/gi, ":") + search.replace(/%3A/gi, ":").replace(/%2F/gi, "/").replace(/%2C/gi, ",");

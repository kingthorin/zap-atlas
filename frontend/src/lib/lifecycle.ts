import { AddOn, Milestone } from "./data";

export type Phase = "current" | "dormant" | "gone";
export interface Lifecycle { key: string; name: string; id: string | null; first: string; last: string; releases: number; phase: Phase; status: string }

const DORMANT_MONTHS = 24;     // a current add-on with no release for this long
const GONE_MONTHS = 12;        // a tag with no current add-on and no release for this long

/** Per-platform packages released under their own tags, counted with the add-on that holds their source. */
const PACKAGES: Record<string, string> = { webdriverlinux: "webdrivers", webdrivermacos: "webdrivers", webdriverwindows: "webdrivers" };
export const tagKey = (m: Milestone) => m.tag.replace(/-v\d+(\.\d+)*$/, "");
const monthIndex = (d: string) => +d.slice(0, 4) * 12 + +d.slice(5, 7);

/**
 * One lifecycle per add-on release tag: first and last release, release count, and where it stands now. Matching a tag to a current add-on is by name,
 * so translated help add-ons (`help_xx`) are left out, the per-platform webdriver packages count with `webdrivers`, and a tag that matches no add-on but is still released is skipped (`skipped`) rather than called retired.
 */
export function addonLifecycles(ms: Milestone[], addons: AddOn[]): { rows: Lifecycle[]; skipped: number; latest: string } {
  const byTag = new Map<string, Milestone[]>();
  for (const m of ms) if (m.kind === "addon-release") { const k = PACKAGES[tagKey(m)] ?? tagKey(m); byTag.set(k, [...(byTag.get(k) ?? []), m]); }
  const current = new Map(addons.map(a => [a.id.replace("addon:", "").toLowerCase(), a]));
  const latest = [...byTag.values()].flat().map(m => m.date.slice(0, 10)).sort().pop() ?? "";
  const rows: Lifecycle[] = [];
  let skipped = 0;
  for (const [key, list] of byTag) {
    if (key.startsWith("help_")) continue;
    const dates = list.map(m => m.date.slice(0, 10)).sort();
    const first = dates[0], last = dates[dates.length - 1], age = monthIndex(latest) - monthIndex(last);
    const a = current.get(key.toLowerCase());
    if (a) rows.push({ key, name: a.name, id: a.id, first, last, releases: list.length, phase: age > DORMANT_MONTHS ? "dormant" : "current", status: a.status || "" });
    else if (age > GONE_MONTHS) rows.push({ key, name: list[0].title.replace(/ \d+(\.\d+)*$/, ""), id: null, first, last, releases: list.length, phase: "gone", status: "" });
    else skipped++;
  }
  return { rows, skipped, latest };
}

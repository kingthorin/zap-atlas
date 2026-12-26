import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AddOn, ExtensionPoint, loadAddons, loadExtensionPoints, loadModules } from "../lib/data";
import { Loading, ErrorBox } from "../components/ui";
import { idPath } from "../lib/routes";

const STATUS_ORDER = ["release", "beta", "alpha", "none", "other"] as const;
const STATUS_LABEL: Record<string, string> = {
  release: "Release add-ons", beta: "Beta add-ons", alpha: "Alpha add-ons", none: "Add-ons with no status", other: "Not an add-on (core, test utilities, libraries)",
};
const shortName = (symbolId: string) => symbolId.split(":").slice(2).join(":").split(".").pop()!;

interface Group { key: string; module: string; label: string; addon: AddOn | null; users: [string, string][] }

const TEST_ONLY = /(^|\.)(TestUtils|[A-Za-z]*Test[A-Za-z]*)$|\.testutils\./;   // test helpers that test classes extend: real links, but not extension points

/**
 * The Code explorer's Extension points view. With a module selected it shows the types that module offers to others and the types it
 * builds on; with none, every extension point. Pick a type to see who extends or implements it, grouped by add-on status.
 */
export default function ExtensionPoints({ selected, type, setType }: { selected: string; type: string; setType: (id: string) => void }) {
  const [data, setData] = useState<{ points: ExtensionPoint[]; addons: AddOn[]; moduleNames: Map<string, string> } | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [withTests, setWithTests] = useState(false);

  useEffect(() => {
    Promise.all([loadExtensionPoints(), loadAddons(), loadModules()])
      .then(([points, addons, modules]) => setData({ points, addons, moduleNames: new Map(modules.map((m: any) => [m.id, m.name as string])) }))
      .catch(e => setError(e.message));
  }, []);

  const shown = useMemo(() => {
    if (!data) return [];
    const q = filter.trim().toLowerCase();
    return data.points.filter(p => (withTests || !TEST_ONLY.test(p.qualified_name)) && (!selected || p.module === selected) && (!q || p.qualified_name.toLowerCase().includes(q)));
  }, [data, filter, withTests, selected]);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading />;
  const chosen = data.points.find(p => p.id === type) ?? null;
  const builtOn = selected ? data.points.filter(p => (withTests || !TEST_ONLY.test(p.qualified_name)) && p.users.some(u => u[1] === selected)) : [];

  const byModule = new Map(data.addons.map(a => [a.module, a]));
  const groups = new Map<string, Group[]>();
  if (chosen) {
    const per = new Map<string, Group>();
    for (const [symbol, module, type] of chosen.users) {
      const addon = byModule.get(module) ?? null;
      const g = per.get(module) ?? per.set(module, { key: module, module, addon, label: addon?.name ?? data.moduleNames.get(module) ?? module, users: [] }).get(module)!;
      g.users.push([symbol, type]);
    }
    for (const g of per.values()) {
      const status = g.addon ? (g.addon.status && STATUS_ORDER.includes(g.addon.status as any) ? g.addon.status : "none") : "other";
      groups.set(status, [...(groups.get(status) ?? []), g]);
    }
    for (const list of groups.values()) list.sort((a, b) => b.users.length - a.users.length || a.label.localeCompare(b.label));
  }
  const pick = setType;

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600 max-w-3xl">
        Types that other modules extend or implement, such as <code>ExtensionAdaptor</code> or <code>PluginPassiveScanner</code>, and who builds on them, grouped by add-on status.
        Only resolved links between different modules are counted, so a type used only inside its own module is not listed.
        {selected ? " Showing the selected module's types; clear the selection for all of them." : " Select a module in the tree to see what it offers and what it builds on."}
      </p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label>Filter <input value={filter} onChange={e => setFilter(e.target.value)} placeholder="e.g. Extension" className="border border-slate-300 rounded px-2 py-1 bg-white" /></label>
        <label className="block max-w-full">Type{" "}
          <select aria-label="Extension point" value={chosen?.id ?? ""} onChange={e => pick(e.target.value)} className="border border-slate-300 rounded px-2 py-1 bg-white w-full sm:w-auto max-w-full sm:max-w-[28rem]">
            <option value="">Choose a type ({shown.length})</option>
            {shown.map(p => <option key={p.id} value={p.id}>{p.name} ({p.users.length}) - {p.qualified_name.replace(/\.[^.]+$/, "")}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={withTests} onChange={e => setWithTests(e.target.checked)} />Include test helpers</label>
      </div>
      {selected && builtOn.length > 0 && (
        <section aria-label="Types this module builds on">
          <h3 className="font-semibold">Builds on ({builtOn.length})</h3>
          <ul className="text-sm space-y-0.5">
            {builtOn.map(p => (
              <li key={p.id}><button className="text-indigo-600 hover:underline" onClick={() => pick(p.id)}>{p.name}</button>
                <span className="text-slate-500"> in {data.moduleNames.get(p.module) ?? p.module}: {p.users.filter(u => u[1] === selected).map(u => `${shortName(u[0])} ${u[2] === "IMPLEMENTS" ? "implements" : "extends"}`).join(", ")}</span></li>
            ))}
          </ul>
        </section>
      )}
      {selected && !chosen && shown.length === 0 && builtOn.length === 0 && <p className="text-sm italic text-slate-500">No other module extends or implements types from this module, and it builds on none from elsewhere.</p>}
      {!chosen && (
        <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1 text-sm" aria-label="Most used extension points">
          {shown.slice(0, 18).map(p => (
            <li key={p.id}><button className="text-indigo-600 hover:underline text-left" onClick={() => pick(p.id)}>{p.name}</button> <span className="text-slate-500">{p.kind}, built on by {p.users.length}</span></li>
          ))}
        </ul>
      )}
      {chosen && (
        <section aria-label={`Who builds on ${chosen.name}`} className="space-y-3">
          <div>
            <h2 className="text-xl font-semibold"><Link className="text-indigo-600 hover:underline" to={`/symbol/${idPath(chosen.id)}`}>{chosen.name}</Link></h2>
            <p className="text-sm text-slate-600">{chosen.qualified_name} ({chosen.kind}, in <Link className="text-indigo-600 hover:underline" to={`/module/${chosen.module.split(":")[1]}/${chosen.module.split(":").slice(2).join(":")}`}>{data.moduleNames.get(chosen.module) ?? chosen.module}</Link>).
              {" "}{chosen.users.length} types in {[...groups.values()].reduce((n, l) => n + l.length, 0)} modules extend or implement it.</p>
          </div>
          {STATUS_ORDER.filter(s => groups.has(s)).map(s => (
            <div key={s}>
              <h3 className="font-semibold">{STATUS_LABEL[s]} ({groups.get(s)!.length})</h3>
              <ul className="mt-1 divide-y divide-slate-100 border border-slate-200 rounded bg-white text-sm">
                {groups.get(s)!.map(g => (
                  <li key={g.key} className="px-3 py-1.5">
                    <Link className="font-medium text-indigo-600 hover:underline"
                      to={g.addon ? `/addon/${idPath(g.addon.id)}` : `/module/${g.module.split(":")[1]}/${g.module.split(":").slice(2).join(":")}`}>{g.label}</Link>
                    <span className="text-slate-500"> ({g.users.length})</span>
                    <span className="block text-slate-700">
                      {g.users.map(([sym, type], i) => (
                        <span key={sym}>{i > 0 && ", "}<Link className="hover:underline" to={`/symbol/${idPath(sym)}`}>{shortName(sym)}</Link>
                          <span className="text-slate-500 text-xs"> {type === "IMPLEMENTS" ? "implements" : "extends"}</span></span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// WCAG 2.1 A and AA checks (axe) on every kind of page, in both themes. Fails on any violation.

const ROUTES = ["", "repositories", "source", "source?repo=zap-extensions&mod=addOns/automation&tab=symbols",
  "source?repo=zap-extensions&mod=addOns/automation&tab=rels", "source?tab=deps", "graph", "graph?tab=db&table=ALERT", "graph?tab=matrix", "graph?tab=arc&asel=module:zap-extensions:addOns/spider", "graph?tab=treemap&tsel=module:zaproxy:zap", "graph?tab=treemap&tcolor=recent", "graph?tab=chord", "graph?tab=chord&cgroup=repo", "graph?tab=sunburst", "graph?tab=sunburst&ucolor=status&usel=module:zaproxy:zap", "graph?tab=treemap&tcolor=status", "timeline", "history", "history?repo=zap-extensions&from=2022-01&to=2024-06", "releases", "releases?kind=addon-release", "source?tab=points", "source?tab=help", "source?tab=drift", "lineage?repo=zap-extensions&path=addOns%2Fascanrules%2Fsrc%2Fmain%2Fjava%2Forg%2Fzaproxy%2Fzap%2Fextension%2Fascanrules%2FCodeInjectionScanRule.java", "source?tab=points&type=symbol%3Azaproxy%3Aorg.parosproxy.paros.extension.ExtensionAdaptor",
  "file?repo=zap-extensions&path=addOns/commonlib/src/main/java/org/zaproxy/addon/commonlib/ExtensionCommonlib.java",
  "files?repo=zap-extensions&path=addOns/commonlib/src/main/java/org/zaproxy/addon/commonlib/ExtensionCommonlib.java", "files", "packages?module=zap-extensions:addOns/commonlib&pkg=org.zaproxy.addon.commonlib", "source?repo=zap-extensions&mod=addOns/commonlib&tab=files", "source?tab=diagnosis", "code?sel=pkg:zap-extensions:addOns/commonlib:org.zaproxy.addon.commonlib", "code?sel=module:zap-extensions:addOns/commonlib&mode=focus&colour=owner", "code?sel=symbol:zaproxy:org.parosproxy.paros.extension.ExtensionAdaptor", "symbol/symbol:zaproxy:org.parosproxy.paros.extension.ExtensionAdaptor", "symbol/symbol:zaproxy:org.parosproxy.paros.extension.ExtensionAdaptor%23hook(ExtensionHook)",
  "stories", "stories/feature-auth-helper", "stories/feature-dark-mode-themes", "search?q=spider", "addon/addon%3Aspider", "symbol/symbol%3Azap-extensions%3Aorg.zaproxy.addon.automation.AutomationJob"];

for (const scheme of ["light", "dark"] as const) {
  test(`axe ${scheme}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ colorScheme: scheme });
    const out: string[] = [];
    for (const r of ROUTES) {
      await page.goto(r);
      await page.waitForLoadState("networkidle");
      if (r === "") await page.getByText("Newest commit").waitFor();          // the Overview panels load after the page: audit them, not the loading state
      await page.waitForTimeout(500);
      const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      for (const v of res.violations) out.push(`${scheme} /${r} ${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0].target.join(" ")} :: ${(v.nodes[0].failureSummary ?? "").split("\n")[1] ?? ""}`);
    }
    expect(out, out.join("\n")).toEqual([]);
  });
}

test("no page scrolls sideways at phone width", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 800 });
  const wide: string[] = [];
  for (const r of ROUTES) {
    await page.goto(r);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(300);
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    if (sw > cw) wide.push(`/${r}: ${sw}px wide in ${cw}px`);
  }
  expect(wide, wide.join("\n")).toEqual([]);
});

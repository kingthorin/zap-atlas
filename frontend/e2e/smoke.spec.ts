import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { FLOWS } from "../src/lib/flows";

// Every page must load real data: no error box, no script errors, no failed data requests.
test.beforeEach(async ({ page }) => {
  page.on("pageerror", e => { throw new Error(`page error: ${e.message}`); });
  page.on("response", r => { if (r.url().includes("/data/") && r.status() >= 400) throw new Error(`${r.status()} ${r.url()}`); });
});

const noError = async (page: any) => {
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(page.locator(".bg-red-50")).toHaveCount(0);
};

async function openTours(page: Page) { const d = page.getByRole("region", { name: "Guided tours" }).locator("details"); if (!(await d.evaluate(e => (e as HTMLDetailsElement).open))) await d.locator("summary").click(); }

test("overview shows non-zero totals", async ({ page }) => {
  await page.goto("");
  const stats = page.locator(".text-3xl.text-indigo-600");
  await expect(stats).toHaveCount(3);
  for (const s of await stats.allTextContents()) expect(Number(s)).toBeGreaterThan(0);
});

test("overview: the π hat tip opens and closes its card", async ({ page }) => {
  await page.goto("");
  const tip = page.getByRole("button", { name: /hat tip/ });
  await expect(tip).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#hat-tip-card")).toHaveCount(0);
  await tip.click();
  await expect(tip).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#hat-tip-card")).toContainText("the Praetorians");
  await tip.click();
  await expect(page.locator("#hat-tip-card")).toHaveCount(0);
  await tip.click();
  await page.keyboard.press("Escape");                                   // Escape hides it again
  await expect(page.locator("#hat-tip-card")).toHaveCount(0);
  await expect(tip).toBeFocused();
});

test("overview: tiles, activity chart, latest panel and latest stories", async ({ page }) => {
  await page.goto("");
  const explore = page.getByRole("region", { name: "Explore" });
  await expect(explore.getByRole("link")).toHaveCount(6);
  await expect(explore.getByRole("link", { name: /^Releases \d+ ZAP releases/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Commits per month, \d{4}-\d\d to \d{4}-\d\d/ })).toBeVisible();
  const latest = page.getByRole("heading", { name: "Latest" }).locator("xpath=../..");
  await expect(latest.getByRole("link", { name: /^ZAP \d/ })).toBeVisible();
  await expect(latest.getByText("Newest commit")).toBeVisible();                 // loads after the rest
  await expect(latest.locator("a[href*='/commit/']")).toBeVisible();
  const featured = page.getByRole("region", { name: "Latest stories" });
  const n = await featured.locator("li").count();
  expect(n).toBeGreaterThanOrEqual(3);
  expect(n).toBeLessThanOrEqual(4);
  expect(await featured.getByText("draft").count()).toBe(0);                     // reviewed stories only
  await featured.locator("li a").first().click();
  await expect(page).toHaveURL(/\/stories\//);
  await page.goBack();
  await page.getByRole("region", { name: "Explore" }).getByRole("link", { name: /^Timeline/ }).click();
  await expect(page).toHaveURL(/\/timeline$/);
});

test("repositories list modules and languages, and a module page opens", async ({ page }) => {
  await page.goto("repositories");
  await expect(page.getByRole("table", { name: "Lines of code by language" }).first()).toBeVisible();
  await page.locator("summary", { hasText: "Modules (" }).first().click();
  await page.locator("a[href*='/module/zap-extensions/']").first().click();
  await noError(page);
});

test("repository cards show a commit sparkline", async ({ page }) => {
  await page.goto("repositories");
  await expect(page.getByRole("img", { name: /Commits per month for the last 5 years/ }).first()).toBeVisible();
  await expect(page.getByText(/last active \d{4}-\d{2}/).first()).toBeVisible();
});

test("history has a year heatmap that filters to a day, and release bars", async ({ page }) => {
  await page.goto("history");
  await expect(page.getByRole("group", { name: /Commits per month from \d{4} to \d{4}/ })).toBeVisible();
  const day = page.getByRole("group", { name: /Commits per day from/ }).getByRole("button").first();
  await day.click();
  await expect(page.getByText(/Showing \d+ commits on \d{4}-\d{2}-\d{2}/)).toBeVisible();
  await page.getByRole("button", { name: "Show the whole range" }).click();
  await expect(page.getByText(/Showing \d+ commits on/)).toHaveCount(0);
});

test("releases, repositories and commits link into History", async ({ page }) => {
  await page.goto("releases");
  await page.getByRole("link", { name: "commits in History" }).first().click();
  await expect(page).toHaveURL(/\/history\?repo=zaproxy&from=\d{4}-\d{2}&to=\d{4}-\d{2}/);
  await page.goto("releases");
  await page.locator("a[title$=\"commits in History\"]").first().click();
  await expect(page.getByRole("button", { name: /^Remove author / })).toBeVisible();
  await page.goto("repositories");
  await page.locator("a[href*='history?repo=']").first().click();   // the card link, not the header link
  await expect(page).toHaveURL(/\/history\?repo=/);
  await page.goto("repositories");
  await page.locator("a[href*='timeline?hide=']").first().click();
  await expect(page).toHaveURL(/\/timeline\?hide=.+/);
  await page.goto("history");
  await page.locator("td a[href*='/commit/']").first().click();
  await page.getByRole("link", { name: "their commits that year" }).click();
  await expect(page).toHaveURL(/\/history\?repo=.*&author=/);
  await noError(page);
});

test("graph: the Matrix view marks dependencies, shows a pair's details and lists cycles", async ({ page }) => {
  await page.goto("graph");
  await page.getByRole("tab", { name: "Matrix" }).click();
  await expect(page).toHaveURL(/tab=matrix/);
  const svg = page.getByRole("group", { name: /^Dependency matrix of \d+ modules/ });
  await expect(svg).toBeVisible();
  await expect(page.getByText(/\d+ modules shown/)).toBeVisible();
  await expect(page.getByText("No cycles among modules with these link types.")).toBeVisible();   // add-on dependencies are layered
  await page.getByLabel("imports").click();                                                       // code imports between modules loop back
  await expect(page.getByLabel("imports")).toBeChecked();
  await expect(page.getByText("No cycles among modules with these link types.")).toHaveCount(0);
  await expect(page).toHaveURL(/mtypes=/);
  await page.getByLabel("imports").click();
  await expect(page).not.toHaveURL(/mtypes=/);
  await page.goto("graph?tab=matrix&mcell=module:zap-extensions:addOns/spider>module:zap-extensions:addOns/commonlib");
  const pair = page.getByRole("region", { name: "Selected link" });
  await expect(pair).toContainText("spider (zap-extensions) depends on commonlib (zap-extensions)");
  await expect(pair.getByRole("link", { name: "Open commonlib" })).toBeVisible();
  await page.getByText("Table: links between modules").click();
  await expect(page.getByRole("table", { name: "Links between modules" }).getByRole("row").nth(1)).toBeVisible();
});

test("graph: the Arcs view draws a module's links", async ({ page }) => {
  await page.goto("graph?tab=arc");
  await page.getByRole("button", { name: "Select all" }).click();
  await expect(page.getByLabel("calls")).toBeChecked();
  await page.getByRole("button", { name: "Default selection" }).click();
  await expect(page.getByLabel("calls")).not.toBeChecked();
  await expect(page).not.toHaveURL(/atypes=/);
  await page.goto("graph");
  await page.getByRole("tab", { name: "Arcs" }).click();
  await expect(page).toHaveURL(/tab=arc/);
  await expect(page.getByRole("group", { name: /^Arc diagram of \d+ modules/ })).toBeVisible();
  await page.goto("graph?tab=arc&asel=module:zap-extensions:addOns/spider");
  const sel = page.getByRole("region", { name: "Selected module" });
  await expect(sel).toContainText("Depends on");
  await expect(page.getByRole("list", { name: "Arc key" }).getByText("declared dependency")).toBeVisible();
  await expect(page.getByRole("list", { name: "Arc key" }).getByText("it depends on the selected module")).toBeVisible();
  await expect(sel.getByRole("link", { name: "Open spider" })).toBeVisible();
});

test("graph: the Chords view shows repository coupling and a repository narrows the table", async ({ page }) => {
  await page.goto("graph");
  await page.getByRole("tab", { name: "Chords" }).click();
  await expect(page).toHaveURL(/tab=chord/);
  await page.getByLabel("Repository", { exact: true }).click();                                   // the view opens grouped by add-on
  await expect(page).toHaveURL(/cgroup=repo/);
  await expect(page.getByRole("group", { name: /^Chord diagram of coupling between \d+ repositories/ })).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByRole("row", { name: /^zap-extensions zaproxy / })).toBeVisible();
  await page.goto("graph?tab=chord&cgroup=repo&csel=zap-hud");
  await expect(page.getByRole("heading", { name: "Links between repositories involving zap-hud" })).toBeVisible();
  await expect(page.getByRole("table").getByRole("row", { name: /^zap-extensions zaproxy / })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/csel=/);
  await page.goto("graph?tab=chord&cgroup=repo&csel=zap-hud");
  await page.getByRole("heading", { name: "Links between repositories involving zap-hud" }).click();
  await expect(page).not.toHaveURL(/csel=/);
  await page.goto("graph?tab=chord&cgroup=repo&ctypes=DEPENDS_ON,OPTIONAL_DEPENDS_ON");
  await expect(page.getByText(/^\d+ repositories? · /)).toBeVisible();
});

test("graph: the Treemap view sizes modules by commits and shows one's details", async ({ page }) => {
  await page.goto("graph");
  await page.getByRole("tab", { name: "Treemap" }).click();
  await expect(page).toHaveURL(/tab=treemap/);
  await expect(page.getByRole("group", { name: /^Treemap of \d+ modules/ })).toBeVisible();
  await page.getByLabel("Add-on status").click();
  await expect(page).toHaveURL(/tcolor=status/);
  await expect(page.getByRole("checkbox", { name: "beta" })).toBeVisible();
  await page.goto("graph?tab=treemap&tsel=module:zaproxy:zap");
  await expect(page.getByRole("region", { name: "Selected module" })).toContainText(/\d[\d,]* commits and [\d,]+ lines/);
  await expect(page.getByRole("status")).toContainText(/zaproxy \(zaproxy\)/);                      // a selected cell keeps its tooltip
  await page.getByLabel("not an add-on").click();
  await expect(page).toHaveURL(/tstatus=release,beta,alpha/);
  await page.goto("graph?tab=treemap&trepo=zest");
  await expect(page.getByRole("status")).toContainText(/zest\d+ modules?/);                         // so does a selected repository
});

test("graph: the Chords view can group by add-on and keeps the busiest, pooling the rest", async ({ page }) => {
  await page.goto("graph?tab=chord");                                                              // grouped by add-on without any choice
  await expect(page.getByRole("group", { name: /^Chord diagram of coupling between \d+ add-ons and repositories/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Links between add-ons" })).toBeVisible();
  await expect(page.getByRole("table").getByRole("row", { name: /other add-ons/ }).first()).toBeVisible();
  await page.goto("graph?tab=chord&cn=30");
  await expect(page.getByLabel("Show the busiest")).toHaveValue("30");
});

test("graph: the Sunburst view rings repositories and modules and shows one's details", async ({ page }) => {
  await page.goto("graph");
  await page.getByRole("tab", { name: "Sunburst" }).click();
  await expect(page).toHaveURL(/tab=sunburst/);
  await expect(page.getByRole("group", { name: /^Sunburst of \d+ modules in \d+ repositories/ })).toBeVisible();
  await page.getByLabel("Add-on status").click();
  await expect(page).toHaveURL(/ucolor=status/);
  await page.goto("graph?tab=sunburst&usel=module:zaproxy:zap");
  await expect(page.getByRole("region", { name: "Selected module" })).toContainText(/\d[\d,]* commits and [\d,]+ lines/);
  await expect(page.getByRole("status")).toContainText(/zaproxy \(zaproxy\)/);                      // a selected slice keeps its tooltip
  const all = await page.getByRole("group", { name: /^Sunburst of (\d+) modules/ }).getAttribute("aria-label");
  await page.getByLabel("not an add-on").click();
  await expect(page).toHaveURL(/ustatus=release,beta,alpha/);
  await expect(page.getByRole("group", { name: /^Sunburst of \d+ modules/ })).not.toHaveAttribute("aria-label", all!);
  await page.goto("graph?tab=sunburst&urepo=zest");
  await expect(page.getByRole("status")).toContainText(/zest\d+ modules?/);                         // so does a selected repository
});

test("contributor mode: Matrix, Arcs and Treemap show only the modules the person changed", async ({ page }) => {
  await page.goto("kingthorin/graph?tab=matrix");
  await expect(page.getByText(/Contributor mode: Only the modules kingthorin/)).toBeVisible();
  await expect(page.getByText("Show modules with no links")).toHaveCount(0);
  await page.goto("kingthorin/graph?tab=arc");
  await expect(page.getByText(/Contributor mode: Only the modules kingthorin/)).toBeVisible();
  await page.goto("kingthorin/graph?tab=treemap");
  await expect(page.getByText(/Contributor mode: Only the modules kingthorin.* changed are shown/)).toBeVisible();
  await expect(page.getByRole("group", { name: /^Treemap of \d+ modules/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Lines (includes word lists and translations)" })).toHaveCount(0);
  await page.goto("graph?tab=treemap");                                                              // unscoped: the choice is back
  await expect(page.getByRole("radio", { name: "Lines (includes word lists and translations)" })).toBeVisible();
});

test("contributor mode: Sunburst and add-on Chords show only the modules the person changed", async ({ page }) => {
  await page.goto("kingthorin/graph?tab=sunburst");
  await expect(page.getByText(/Contributor mode: Only the modules kingthorin.* changed are shown/)).toBeVisible();
  await expect(page.getByRole("group", { name: /^Sunburst of \d+ modules/ })).toBeVisible();
  await page.goto("kingthorin/graph?tab=chord");
  await expect(page.getByText(/Contributor mode: Only the modules kingthorin/)).toBeVisible();
  await expect(page.getByRole("group", { name: /^Chord diagram of coupling/ })).toBeVisible();
});

/** Answer GitHub's API (and raw file host) from memory, so the tests never reach the network. */
async function mockPr(page: import("@playwright/test").Page, repo: string, files: string[], java = "", sql = "") {
  await page.route("https://raw.githubusercontent.com/**", route => route.fulfill({ contentType: "text/plain", body: route.request().url().endsWith(".sql") ? sql : java }));
  await page.route("https://api.github.com/repos/**", route => {
    const url = route.request().url();
    if (url.includes(`/repos/${repo}/pulls/`) && url.includes("/files")) return route.fulfill({ json: files.map(filename => ({ filename, status: "modified", changes: 5 })) });
    if (url.includes(`/repos/${repo}/pulls/`)) return route.fulfill({ json: { title: "A test change", state: "open", user: { login: "someone" }, head: { sha: "abc" }, html_url: `https://github.com/${repo}/pull/1` } });
    if (url.includes(`/repos/${repo}/git/trees/`)) return route.fulfill({ json: { tree: files.map(path => ({ path, type: "blob", size: 100 })) } });
    if (url.endsWith(`/repos/${repo}`)) return route.fulfill({ json: { full_name: repo, description: "A test repository", default_branch: "main", owner: { login: repo.split("/")[0] }, html_url: `https://github.com/${repo}` } });
    return route.fulfill({ status: 404, json: {} });
  });
}

test("graph: a pull request lights the modules it touches and lists files in no module", async ({ page }) => {
  await mockPr(page, "zaproxy/zap-extensions", ["addOns/spider/src/main/java/Foo.java", "addOns/spider/CHANGELOG.md", "addOns/ascanrules/src/Bar.java", "README.md"]);
  await page.goto("graph?pr=zaproxy/zap-extensions/1");
  const region = page.getByRole("region", { name: "What the pull request touches" });
  await expect(region).toContainText("A test change");
  await expect(region).toContainText("Touches 2 modules");
  await expect(region.getByRole("list", { name: "Touched modules" }).getByRole("button", { name: "spider" })).toBeVisible();
  await expect(region).toContainText("1 file in no module");
  const fade = page.getByRole("checkbox", { name: "Fade the other modules" });                   // the rest of the graph is shown unless asked to fade
  await expect(fade).not.toBeChecked();
  await fade.click();
  await expect(page).toHaveURL(/prfade=1/);
  await expect(fade).toBeChecked();
  await region.getByRole("button", { name: "spider" }).click();
  await expect(page).toHaveURL(/sel=module:zap-extensions:addOns\/spider/);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page).not.toHaveURL(/pr=/);
});

test("contributor mode: every internal link on the scoped pages keeps the /kingthorin prefix", async ({ page }) => {
  test.setTimeout(120_000);
  const stray: string[] = [];
  for (const r of ["", "/timeline", "/graph", "/graph?tab=matrix", "/graph?tab=arc", "/graph?tab=treemap", "/graph?tab=chord", "/graph?tab=sunburst", "/releases", "/stories", "/history", "/code", "/code?view=addons", "/repositories"]) {
    await page.goto("kingthorin" + r);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(800);
    const hrefs = await page.evaluate(() => [...document.querySelectorAll("a[href]")].map(a => [a.getAttribute("href")!, a.textContent!.trim()]));
    const base = new URL(page.url()).pathname.replace(/kingthorin.*$/, "");        // "/" locally, "/zap-atlas/" in CI
    for (const [h, text] of hrefs) if (h.startsWith(base) && !h.startsWith(base + "kingthorin") && text !== "Exit contributor mode" && !(r === "/timeline" && /^[^/]+$/.test(h.slice(base.length)))) stray.push(`${r || "/"}: ${h}`);
  }
  expect(stray, stray.join("\n")).toEqual([]);   // the Timeline's core-team links go to other people's contributor pages on purpose
});

test("file page: what a file declares, the files it depends on and the files that depend on it", async ({ page }) => {
  await page.goto("file?repo=zap-extensions&path=addOns/commonlib/src/main/java/org/zaproxy/addon/commonlib/ExtensionCommonlib.java");
  await expect(page.getByRole("heading", { name: "ExtensionCommonlib.java", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Symbols" }).getByRole("link", { name: "ExtensionCommonlib", exact: true })).toBeVisible();
  const dep = page.getByRole("region", { name: "Depends on" });
  await expect(dep.getByRole("heading", { name: /Depends on \(\d+ files\)/ })).toBeVisible();      // loads after the file's own symbols
  await expect(dep.getByRole("link", { name: /ExtensionAdaptor\.java/ })).toBeVisible();          // a file in another repository
  await expect(dep.getByText(/types outside the dataset/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Depended on by" }).getByRole("table").getByRole("link").first()).toBeVisible();
  await dep.getByRole("link", { name: /GspmRegistry\.java/ }).first().click();                     // files link to each other
  await expect(page).toHaveURL(/file\?repo=zap-extensions&path=addOns\/commonlib\//);
  await expect(page.getByRole("heading", { name: "GspmRegistry.java", level: 1 })).toBeVisible();
  await page.goto("kingthorin/file?repo=zap-extensions&path=addOns/commonlib/src/main/java/org/zaproxy/addon/commonlib/ExtensionCommonlib.java");
  await expect(page.getByText(/Contributor mode: A file's structure and links are the same for everyone/)).toBeVisible();
  await page.goto("file?repo=zap-extensions&path=nope/Missing.java");
  await expect(page.getByText(/No Java file/)).toBeVisible();
});

test("graph: Reset all clears the filters, colours, selection and overlay, and keeps the tab", async ({ page }) => {
  await page.goto("graph?colour=recency&size=commits&edges=IMPORTS&sel=module:zap-extensions:addOns/spider&view=deps");
  await page.waitForSelector("canvas");
  const reset = page.getByRole("button", { name: "Reset all" });
  await reset.click();
  await expect(page).not.toHaveURL(/colour=|size=|edges=|sel=|view=/);
  await expect(page.getByLabel("Colour by")).toHaveValue("repo");
  await expect(page.getByRole("radio", { name: "All links" })).toBeChecked();
  await expect(reset).toHaveCount(0);                                     // nothing left to reset
  await page.goto("graph?tab=matrix");
  await expect(reset).toHaveCount(0);
});

test("graph: Copy link puts the overlay address on the clipboard, and a tour loads an example pull request", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await mockPr(page, "kingthorin/neonmarker", ["src/main/java/A.java", "README.md"], "import org.zaproxy.zap.extension.spider.SpiderParam;\nclass A {}");
  await page.goto("graph?pr=kingthorin/neonmarker/74&colour=recency");
  await expect(page.getByRole("region", { name: "What the pull request touches" })).toContainText("A test change");
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain("pr=kingthorin/neonmarker/74");
  expect(url).toContain("colour=recency");
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await openTours(page);
  await page.getByRole("button", { name: "A pull request on the graph" }).click();
  await expect(page).toHaveURL(/pr=kingthorin\/neonmarker\/74/);
  await expect(page.getByLabel("Address")).toHaveValue("kingthorin/neonmarker#74");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/prfade=1/);
});

test("graph: a pull request or repository Atlas does not hold lights the ZAP modules its Java imports, and a bad address is refused", async ({ page }) => {
  const java = "package a;\nimport java.util.List;\nimport org.parosproxy.paros.extension.ExtensionAdaptor;\nimport org.parosproxy.paros.network.HttpMessage;\nimport org.parosproxy.paros.db.Database;\nclass A {}\n";
  await mockPr(page, "kingthorin/neonmarker", ["src/main/java/A.java", "README.md"], java);
  await page.goto("graph?pr=kingthorin/neonmarker/1");
  const region = page.getByRole("region", { name: "What the pull request touches" });
  await expect(region).toContainText("is not one of the repositories Atlas analyses");
  await expect(region).toContainText("3 imports of ZAP types in 1 ZAP module");
  await expect(region.getByRole("list", { name: "Touched modules" }).getByRole("button", { name: "zap" })).toBeVisible();
  await expect(region).toContainText("It uses ZAP's database layer (Database)");
  await expect(region).toContainText("no table is outlined");
  await page.goto("graph?pr=kingthorin/neonmarker");                                                  // the whole repository, no pull request
  await expect(page.getByRole("region", { name: "What the pull request touches" })).toContainText("3 imports of ZAP types");
  await page.getByLabel("Address", { exact: true }).fill("not an address");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("alert")).toContainText("not a GitHub address");
});

test("database: a repository Atlas does not hold shows the tables its Flyway migrations define, linked to core", async ({ page }) => {
  const sql = 'CREATE CACHED TABLE IF NOT EXISTS "NM_RULE" (\n "ID" BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,\n "TAG" VARCHAR(4096) NOT NULL\n);\n' +
    'CREATE TABLE "NM_COLOR" ("HISTORYID" INTEGER PRIMARY KEY, "COLOR" INTEGER NOT NULL, "RULE_ID" BIGINT, FOREIGN KEY ("RULE_ID") REFERENCES "NM_RULE" ("ID"));\n';
  const sql2 = 'ALTER TABLE "NM_RULE" ADD COLUMN "ENABLED" BOOLEAN DEFAULT TRUE NOT NULL;\n';
  await mockPr(page, "kingthorin/neonmarker", ["src/main/java/A.java", "src/main/resources/x/db/migration/V1__Create.sql", "src/main/resources/x/db/migration/V2__Add.sql"],
    "package a;\nimport org.parosproxy.paros.db.Database;\nclass A {}\n", sql);
  await page.route("https://raw.githubusercontent.com/**/V2__Add.sql", route => route.fulfill({ contentType: "text/plain", body: sql2 }));
  await page.goto("graph?tab=db&pr=kingthorin/neonmarker");
  await expect(page.getByRole("heading", { name: /kingthorin\/neonmarker database/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Table NM_RULE, 3 columns/ })).toBeVisible();      // the ALTER in V2 added ENABLED
  await expect(page.getByRole("button", { name: /Table NM_COLOR, 3 columns/ })).toBeVisible();
  await page.getByRole("button", { name: /Table NM_COLOR/ }).click();
  await expect(page.getByText(/Refers to NM_RULE/)).toBeVisible();                                   // the declared foreign key
  await expect(page.getByText(/Refers to core.HISTORY|Refers to HISTORY/).first()).toBeVisible();   // HISTORYID is named like a core key
  await page.getByLabel("Schema", { exact: true }).selectOption("overlay");   // core and the overlay together
  await expect(page.getByRole("heading", { name: "Core and kingthorin/neonmarker" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Table core\.HISTORY,/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Table kingthorin\/neonmarker\.NM_RULE,/ }).or(page.getByRole("button", { name: /Table neonmarker\.NM_RULE,/ }))).toBeVisible();
  await page.getByRole("button", { name: /Overlay/ }).click();                                        // the one-line box beside the schema list
  await expect(page.getByRole("group", { name: "Pull request or repository" })).toContainText("It defines 2 database tables");
});

test("graph: a pull request outlines the database tables whose files it changes", async ({ page }) => {
  await mockPr(page, "zaproxy/zaproxy", ["zap/src/main/resources/org/zaproxy/zap/resources/zapdb.script"]);
  await page.goto("graph?tab=db&pr=zaproxy/zaproxy/1");
  await expect(page.getByText(/zaproxy\/zaproxy #1: \d+ tables? touched/)).toBeVisible();      // the line beside the schema list
  await page.getByRole("button", { name: /Overlay/ }).click();
  await expect(page.getByRole("region", { name: "What the pull request touches" })).toContainText(/\d+ database tables?/);
  await expect(page.locator("rect.db-pr").first()).toBeVisible();
});

test("graph: the Database view draws the core tables and a table shows its columns and links", async ({ page }) => {
  await page.goto("graph");
  await page.getByRole("tab", { name: "Database" }).click();
  await expect(page).toHaveURL(/tab=db/);
  await expect(page.getByRole("heading", { name: /ZAP core database/ })).toBeVisible();
  await page.getByRole("button", { name: /^Table ALERT,/ }).click();
  await expect(page).toHaveURL(/table=ALERT/);
  const detail = page.getByRole("region", { name: "Table ALERT" });
  await expect(detail.getByRole("cell", { name: "SOURCEHISTORYID" })).toBeVisible();
  await expect(detail.getByText(/Refers to/).first()).toBeVisible();
  await page.getByLabel("Schema").selectOption({ label: "websocket (3)" });          // an add-on's tables, with a stub for the core table it points at
  await expect(page.getByRole("heading", { name: /add-on database/ })).toBeVisible();
  await page.getByRole("button", { name: /^Core table HISTORY/ }).click();           // opens that table in the core schema
  await expect(page).toHaveURL(/table=HISTORY/);
  await expect(page.getByRole("heading", { name: /ZAP core database/ })).toBeVisible();
  await page.getByLabel("Schema").selectOption("all");   // every schema at once, tables named by their database
  await expect(page.getByRole("heading", { name: /All databases/ })).toBeVisible();
  await expect(page).toHaveURL(/tab=db/);
  await page.getByRole("button", { name: /^Table websocket\.WEBSOCKET_CHANNEL,/ }).click();
  await expect(page.getByRole("region", { name: "Table websocket.WEBSOCKET_CHANNEL" })).toBeVisible();
  await page.getByRole("link", { name: /authhelper/ }).first().click();              // a cluster title opens that schema alone
  await expect(page.getByRole("heading", { name: /add-on database/ })).toBeVisible();
  await page.getByRole("tab", { name: "Code graph" }).click();
  await expect(page).not.toHaveURL(/tab=/);
  await noError(page);
});

test("graph: the combined Database view names tables by database, so core.ALERT and oast.ALERT differ", async ({ page }) => {
  await page.goto("graph?tab=db&schema=all&table=oast.ALERT");
  await expect(page.getByRole("region", { name: "Table oast.ALERT" })).toBeVisible();
  await page.getByRole("button", { name: /^Table core\.ALERT,/ }).click();
  await expect(page).toHaveURL(/table=core\.ALERT/);
  await expect(page.getByRole("region", { name: "Table core.ALERT" })).toBeVisible();
  await page.goto("graph?tab=db&schema=all&table=ALERT");                              // an older link with the bare name opens core's table
  await expect(page.getByRole("region", { name: "Table core.ALERT" })).toBeVisible();
  await page.getByRole("button", { name: /^Table core\.STRUCTURE,/ }).click();
  await expect(page.getByRole("region", { name: "Table core.STRUCTURE" }).getByText(/Refers to/).first()).toBeVisible();   // PARENTID points at its own table
  await expect(page.getByRole("button", { name: /^Table plugnhack\.PLUGNHACK_MESSAGE,/ })).toBeVisible();
  await noError(page);
});

test("releases of the smaller repositories show their commit window and top contributors", async ({ page }) => {
  await page.goto("releases?kind=hud-release");
  const row = page.getByRole("row").filter({ hasText: /v0\.19\.0/ }).first();
  await expect(row.getByRole("link", { name: /\d+ commits?/ })).toHaveAttribute("href", /\/history\?repo=zap-hud/);
  await expect(row.getByText(/top:/)).toBeVisible();
  await row.getByRole("link", { name: "ZAP HUD 0.19.0" }).click();
  await expect(page.getByText("Window", { exact: true })).toBeVisible();
  await noError(page);
});

test("releases: a tick on another repository's strip stays on that tab and scrolls to its row", async ({ page }) => {
  await page.goto("releases?kind=zest-release");
  await page.getByRole("button", { name: /^Zest .*, \d{4}-/ }).first().click();
  await expect(page).toHaveURL(/kind=zest-release/);
  await expect(page.locator("tr[id^='rel-']").first()).toBeVisible();
  await expect(page).toHaveURL(/rel=/);                                                // the choice is in the URL, so a link shares it
  await expect(page.getByRole("button", { name: /Back to the timeline/ })).toBeVisible();
  const shared = page.url();
  await page.goto("releases");
  await page.goto(shared);                                                             // opening the shared link selects the same release
  await expect(page.getByRole("button", { name: /Back to the timeline/ })).toBeVisible();
  await page.goBack();                                                                 // Back undoes the pick
  await expect(page).not.toHaveURL(/rel=/);
  await expect(page.getByRole("button", { name: /Back to the timeline/ })).toHaveCount(0);
  await noError(page);
});

test("addresses keep colons and slashes readable, in links and in the address bar", async ({ page }) => {
  await page.goto("graph?sel=" + encodeURIComponent("module:zap-extensions:addOns/automation"));
  await expect(page).toHaveURL(/sel=module:zap-extensions:addOns\/automation/);
  await page.goto("releases?kind=hud-release");
  await expect(page.getByRole("link", { name: "ZAP HUD 0.19.0" })).toHaveAttribute("href", /\/release\/milestone:zap-hud:v0\.19\.0$/);
  await page.getByRole("link", { name: "ZAP HUD 0.19.0" }).click();
  await expect(page).toHaveURL(/\/release\/milestone:zap-hud:v0\.19\.0$/);
  await noError(page);
});

test("history author filter limits the commit list", async ({ page }) => {
  await page.goto("history?repo=zap-extensions&from=2024-01&to=2024-12&author=thc202");
  await expect(page.getByRole("button", { name: "Remove author thc202" })).toBeVisible();
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  for (const t of await rows.locator("td:nth-child(3)").allTextContents()) expect(t).toBe("thc202");
});

test("graph: a selected add-on shows a details panel with links out", async ({ page }) => {
  await page.goto("graph?sel=" + encodeURIComponent("module:zap-extensions:addOns/automation"));
  const panel = page.getByRole("region", { name: "Details of addOns/automation" });
  await expect(panel.getByText("Recent commits:")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Add-on page", exact: true })).toHaveAttribute("href", /\/addon\/addon:automation/);
  await expect(panel.getByRole("link", { name: "History", exact: true })).toHaveAttribute("href", /addon=automation/);
  await panel.getByRole("link", { name: "Module page" }).click();
  await expect(page).toHaveURL(/\/module\/zap-extensions\/addOns\/automation/);
  await noError(page);
});

test("module and add-on pages link to the graph, and History opens it on its range, add-on and authors", async ({ page }) => {
  await page.goto("addon/addon:automation");
  await page.getByRole("link", { name: "Show in graph" }).click();
  await expect(page).toHaveURL(/\/graph\?sel=module:zap-extensions:addOns\/automation/);
  await page.goto("module/zap-extensions/addOns/automation");
  await expect(page.getByRole("link", { name: "Show in graph" })).toHaveAttribute("href", /\/graph\?sel=module:zap-extensions:addOns\/automation/);
  await page.goto("history?repo=zap-extensions&from=2024-01&to=2024-12&addon=automation&author=thc202");
  await page.getByRole("link", { name: "Show what changed in the graph" }).click();
  await expect(page).toHaveURL(/\/graph\?from=2024-01&to=2024-12&sel=module:zap-extensions:addOns\/automation&bots=1&who=thc202&whomode=only/);
  await expect(page.getByLabel("Name or username")).toHaveValue("thc202");
  await expect(page.getByLabel("How to use the name text")).toHaveValue("only");
  await noError(page);
});

test("history includes bots by default and the Include bots box leaves them out", async ({ page }) => {
  await page.goto("history?repo=zap-extensions&from=2024-01&to=2024-12");
  const box = page.getByLabel("Include bots");
  await expect(box).toBeChecked();
  const authorCells = page.locator("tbody tr td:nth-child(3)");
  await expect(authorCells.first()).toBeVisible();
  await box.click();
  await expect(page).toHaveURL(/bots=0/);
  await expect(page.getByLabel("Include bots")).not.toBeChecked();
  for (const t of await authorCells.allTextContents()) expect(t).not.toMatch(/zapbot|\[bot\]|github-actions/i);
  await noError(page);
});

test("history lists the most changed files for the range and the add-on, linking to Lineage", async ({ page }) => {
  await page.goto("history?repo=zap-extensions&from=2024-01&to=2024-12&addon=pscanrules");
  const summary = page.getByText(/^Most changed files in 2024-01 to 2024-12/);
  await expect(summary).toBeVisible();
  await summary.click();
  const rows = page.getByRole("list", { name: "Most changed files" }).getByRole("listitem");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeLessThanOrEqual(15);
  for (const p of await rows.locator("span[title]").evaluateAll(els => els.map(e => e.getAttribute("title")))) expect(p).toMatch(/^addOns\/pscanrules\//);
  await rows.first().getByRole("link", { name: /^Lineage of / }).click();
  await expect(page).toHaveURL(/\/lineage\?repo=zap-extensions&path=addOns\/pscanrules\//);
  await noError(page);
});

test("history lists moves and renames for the range, grouping files moved together", async ({ page }) => {
  await page.goto("history?repo=zaproxy&from=2019-01&to=2019-12");
  const summary = page.getByText(/^Moves and renames in 2019-01 to 2019-12/);
  await expect(summary).toBeVisible();
  await summary.click();
  const rows = page.getByRole("list", { name: "Moves and renames" }).getByRole("listitem");
  await expect(rows.first()).toBeVisible();
  await expect(rows.filter({ hasText: /\d+ files moved from/ }).first()).toBeVisible();
  await rows.first().getByRole("link", { name: /^Lineage of / }).click();
  await expect(page).toHaveURL(/\/lineage\?repo=zaproxy&path=/);
  await noError(page);
});

test("history and the add-on page show code that moved out of core", async ({ page }) => {
  await page.goto("history?repo=zaproxy&from=2013-01&to=2013-12");
  const summary = page.getByText(/^Moved out of core \(\d+ files? in \d+ add-ons?\)/);
  await expect(summary).toBeVisible();
  await summary.click();
  const list = page.getByRole("list", { name: "Moved out of core" });
  await expect(list.getByText(/WebSockets?/i).first()).toBeVisible();
  await list.getByRole("link", { name: /WebSockets?/i }).first().click();
  await expect(page).toHaveURL(/\/addon\//);
  await expect(page.getByText("Moved out of core")).toBeVisible();
  await noError(page);
});

test("history lists what happened on a calendar day, from events and stories", async ({ page }) => {
  await page.goto("history?repo=zaproxy&otd=09-06");
  await expect(page.getByRole("heading", { name: "On this day", exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "On this day" })).toBeVisible();                       // open without a click when the day has entries
  const list = page.getByRole("list", { name: "On this day" });
  const birthday = list.getByRole("listitem").filter({ hasText: "ZAP 1.0.0 announced" });
  await expect(birthday).toContainText("2010");
  await expect(list.getByRole("listitem").filter({ hasText: "ZAP is ten years old" })).toContainText("2020");
  await expect(birthday.getByRole("link", { name: /Bugtraq/ })).toHaveAttribute("href", "https://seclists.org/bugtraq/2010/Sep/38");
  await page.getByLabel("Day of the month").selectOption("16");                         // 16 Sep 2014: the ZAP logo story starts
  await expect(page).toHaveURL(/otd=09-16/);
  await expect(page.getByText("The ZAP logo: the bolt, the 2017 icons, and the 2024 rebrand")).toBeVisible();
  await page.goto("history?repo=zaproxy&otd=02-03");                                    // nothing on that day: the heading and pickers stay
  await expect(page.getByRole("heading", { name: "On this day", exact: true })).toBeVisible();
  await expect(page.getByText("Nothing recorded for this day.")).toBeVisible();
  await page.getByLabel("Day of the month").selectOption("6");
  await page.getByLabel("Month", { exact: true }).selectOption("9");
  await expect(page.getByText("ZAP 1.0.0 announced")).toBeVisible();
  await noError(page);
});

test("the home page shows what happened on today's date, and nothing when there is none", async ({ page }) => {
  await page.clock.install({ time: new Date("2025-09-06T12:00:00") });
  await page.goto("");
  const section = page.getByRole("region", { name: "On this day" });
  await expect(section.getByRole("heading", { name: "On this day, 6 Sep" })).toBeVisible();
  await expect(section.getByText("ZAP 1.0.0 announced")).toBeVisible();
  await expect(section.getByRole("link", { name: "History page" })).toBeVisible();
  await page.clock.setSystemTime(new Date("2025-02-03T12:00:00"));
  await page.goto("");
  await expect(page.getByRole("heading", { name: "ZAP Atlas" })).toBeVisible();
  await expect(page.getByRole("region", { name: "On this day" })).toHaveCount(0);
  await page.goto("?otd=09-06");                                                           // a day in the address is shown on the home page too
  await expect(page.getByRole("region", { name: "On this day" }).getByText("ZAP is ten years old", { exact: true })).toBeVisible();
  await page.goto("?otd=02-03");
  await expect(page.getByRole("heading", { name: "ZAP Atlas" })).toBeVisible();
  await expect(page.getByRole("region", { name: "On this day" })).toHaveCount(0);
  await noError(page);
});

test("history add-on filter limits the commit list and is kept in the URL", async ({ page }) => {
  await page.goto("history?repo=zap-extensions&from=2024-01&to=2024-12");
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();
  await page.getByLabel("Add-on filter").selectOption("pscanrules");
  await expect(page).toHaveURL(/addon=pscanrules/);
  await expect(page.getByText(/Showing \d+ of \d+ commits/)).toBeVisible();
  expect(await rows.count()).toBeLessThanOrEqual(all);
  await page.goto("history?repo=zap-extensions&from=2024-01&to=2024-12&addon=pscanrules");
  await expect(page.getByLabel("Add-on filter")).toHaveValue("pscanrules");
  await noError(page);
});

test("history range brush resizes with the keyboard, the table can show everything, and top and bottom buttons exist", async ({ page }) => {
  await page.goto("history?repo=zap-extensions&from=2024-01&to=2024-12");
  const end = page.getByRole("slider", { name: "Range end" });
  await end.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(/to=2024-11/);
  await page.getByRole("button", { name: /^Show all [\d,]+ commits$/ }).click();
  await expect(page.getByRole("button", { name: /^Show only the newest/ })).toBeVisible();
  await page.getByRole("button", { name: "Jump to bottom" }).click();
  await page.getByRole("button", { name: "Jump to top" }).click();
  await noError(page);
});

test("every repository's symbol data loads", async ({ page }) => {
  for (const [repo, mod, listed] of [["zaproxy", "zap", true], ["zap-extensions", "addOns/accessControl", true], ["zap-core-help", "addOns/help", false], ["zap-hud", "src", true]] as const) {
    await page.goto(`module/${repo}/${mod}`);
    await noError(page);
    if (listed) await expect(page.locator("details").first()).toBeVisible(); // symbols loaded from the module's shards
  }
});

test("history shows commits and a commit page opens", async ({ page }) => {
  await page.goto("history");
  await page.locator("td a[href*='/commit/']").first().click();
  await expect(page.getByText("Changed files")).toBeVisible();
  await noError(page);
});

test("search finds an add-on and, once enabled, a commit", async ({ page }) => {
  await page.goto("search?q=graphql");
  await expect(page.getByRole("link", { name: /graphql/i }).first()).toBeVisible();
  await page.getByLabel(/Commits/).check();
  await page.getByLabel("Search", { exact: true }).fill("gradle");
  await expect(page.locator("a[href*='/commit/']").first()).toBeVisible({ timeout: 30_000 });
});

test("search prefixes pick one kind, and Ctrl+K goes to the search box", async ({ page }) => {
  await page.goto("search?q=" + encodeURIComponent("a:graphql"));
  await expect(page.getByText("Searching add-ons only.")).toBeVisible();
  const kinds = page.locator("li > span.w-16");
  await expect(kinds.first()).toHaveText("add-on");
  expect(await kinds.allTextContents()).toEqual(expect.arrayContaining(["add-on"]));
  expect((await kinds.allTextContents()).every(k => k === "add-on")).toBe(true);
  await page.goto("search?q=" + encodeURIComponent("t:ExtensionScript"));
  await expect(page.getByText("Searching types only.")).toBeVisible();
  await expect(page.locator("a[href*='/symbol/']").first()).toBeVisible({ timeout: 30_000 });
});

test("the search palette ends with a See all results row that opens the Search page", async ({ page }) => {
  await page.goto("timeline");
  await expect(page.getByRole("heading", { name: "Timeline" })).toBeVisible();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(dialog.getByRole("option", { name: /See all results/ })).toHaveCount(0);      // nothing typed: no row
  await dialog.getByRole("combobox").fill("a:pscan");
  const last = dialog.getByRole("option", { name: /See all results for "a:pscan"/ });
  await expect(last).toBeVisible();
  await page.keyboard.press("End");
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowDown");                         // the arrow keys reach it
  await expect(last).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=a(:|%3A)pscan/);
  await page.goto("timeline");                                                               // the Search page uses Ctrl+K for its own box
  await expect(page.getByRole("heading", { name: "Timeline" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(dialog.getByRole("combobox")).toBeFocused();                                   // the box is cleared on open; fill only after that
  await dialog.getByRole("combobox").fill("a:pscan");
  await expect(dialog.getByRole("option").first()).toContainText("add-on");                    // let the results arrive before clicking the last row
  await dialog.getByRole("option", { name: /See all results/ }).click();
  await expect(page).toHaveURL(/\/search\?q=a(:|%3A)pscan/);
  await noError(page);
});

test("Ctrl+K opens a search palette over the page: results, arrow keys, Enter, Escape", async ({ page }) => {
  await page.goto("timeline");
  await expect(page.getByRole("heading", { name: "Timeline" })).toBeVisible();      // the app is up, so the shortcut is listening
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search" });
  const box = dialog.getByRole("combobox");
  await expect(box).toBeFocused();
  await box.fill("a:pscan");
  const options = dialog.getByRole("option");
  await expect(options.first()).toContainText("add-on");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");                                  // opens the add-on and closes the palette
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/addon\//);
  await page.keyboard.press("Control+k");                              // Escape closes it and puts focus back
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Control+k");                              // Ctrl+Enter goes to the full results
  await dialog.getByRole("combobox").fill("t:ExtensionScript");
  await page.keyboard.press("Control+Enter");
  await expect(page).toHaveURL(/\/search\?q=t(%3A|:)ExtensionScript/);
});

test("Copy for GitHub puts a Markdown summary on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("addon/addon%3Aascanrules");
  await page.getByRole("button", { name: "Copy for GitHub" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/^\*\*Active scanner rules\*\* \(`ascanrules`\)/);
  expect(text).toMatch(/- Source: \[addOns\/ascanrules\]\(https:\/\/github\.com\/zaproxy\/zap-extensions\/tree\/[0-9a-f]{40}\/addOns\/ascanrules\)/);
  await page.goto("history");
  await page.locator("td a[href*='/commit/']").first().click();
  await page.getByRole("button", { name: "Copy for GitHub" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/- Commit: \[`[0-9a-f]{40}`\]\(https:\/\/github\.com\//);
});

test("stories are one flat list tagged by group, sortable and filterable", async ({ page }) => {
  await page.goto("stories");
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0); // no group headings
  const cards = page.locator("a[href*='/stories/']");
  await expect(cards.first()).toBeVisible();                                    // wait for the list before reading it
  const meta = page.locator("a[href*='/stories/'] div.text-xs");
  const dates = async () => (await meta.allTextContents()).map(t => t.match(/\d{4}(-\d\d){0,2}/)![0]);
  const titles = async () => (await page.locator("a[href*='/stories/'] h3").allTextContents()).map(t => t.replace(/draft$/i, ""));
  const desc = await dates();                                                   // newest first is the default
  expect(desc.length).toBeGreaterThan(30);
  expect([...desc].sort().reverse()).toEqual(desc);
  const asc = [...desc].reverse();
  const tags = new Set((await meta.allTextContents()).map(t => t.split(/\d{4}/)[0]));
  expect(tags).toEqual(new Set(["Student project", "Feature", "History"]));
  const sel = page.getByLabel("Sort");
  await sel.selectOption("date-asc");
  await expect.poll(dates).toEqual(asc);                                        // the list redraws after the choice
  const az = [...await titles()].sort((a, b) => a.localeCompare(b));
  await sel.selectOption("az");
  await expect.poll(titles).toEqual(az);
  await sel.selectOption("za");
  await expect.poll(titles).toEqual([...az].reverse());
  await page.getByRole("button", { name: /^Features and add-ons/ }).click();
  await expect.poll(async () => new Set((await meta.allTextContents()).map(t => t.split(/\d{4}/)[0]))).toEqual(new Set(["Feature"]));
  expect(await cards.count()).toBeLessThan(asc.length);
});

test("stories filter by status, keep it in the URL and step to the next draft", async ({ page }) => {
  await page.goto("stories");
  const cards = page.locator("a[href*='/stories/']");
  await expect(cards.first()).toBeVisible();
  const all = await cards.count();
  const status = page.getByRole("group", { name: "Story status" });
  const n = async (name: string) => Number((await status.getByRole("button", { name: new RegExp(`^${name} \\(`) }).textContent())!.match(/\((\d+)\)/)![1]);
  const [drafts, reviewed] = [await n("Draft"), await n("Reviewed")];
  expect(drafts + reviewed).toBe(all);
  await status.getByRole("button", { name: /^Draft/ }).click();
  await expect(page).toHaveURL(/status=draft/);
  await expect(cards).toHaveCount(drafts);
  expect(await page.locator("a[href*='/stories/'] h3", { hasText: "draft" }).count()).toBe(drafts);
  await page.getByRole("button", { name: /^Features and add-ons/ }).click();   // counts follow the group
  await expect.poll(() => n("Draft")).not.toBe(drafts);                       // the group filter has applied
  const featureDrafts = await n("Draft");
  await expect(cards).toHaveCount(featureDrafts);                              // the list follows the group
  expect(await n("Draft")).toBe(featureDrafts);
  await page.goto("stories?status=draft");                                      // a bookmarked queue
  await expect(cards).toHaveCount(drafts);
  const first = await page.locator("a[href*='/stories/'] h3").first().textContent();
  await cards.first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(first!.replace(/draft$/, ""));
  await page.getByRole("link", { name: /^Next draft/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).not.toContainText(first!.replace(/draft$/, ""));
  await expect(page.getByText("draft").first()).toBeVisible();
  await page.getByRole("link", { name: "← Stories" }).click();
  await expect(page).toHaveURL(/status=draft/);
  await page.goto("stories");                                                   // unfiltered list: Next story
  await cards.first().click();
  await expect(page.getByRole("link", { name: /^Next story/ })).toBeVisible();
  await page.goto("stories/feature-scan-rules");                                // a direct link: no next link
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Next/ })).toHaveCount(0);
});

test("stories list and a story open, labelled draft", async ({ page }) => {
  await page.goto("stories");
  // Reviewed stories carry no badge, so open one that is still a draft.
  await page.locator("a[href*='/stories/']", { hasText: "draft" }).first().click();
  await expect(page.getByText("draft").first()).toBeVisible();
  await noError(page);
});

test("a story with a narrative shows it instead of the chapters", async ({ page }) => {
  await page.goto("stories/feature-dark-mode-themes");
  const paras = page.locator("section[aria-label=Story] p");
  await expect(paras).toHaveCount(4);
  await expect(paras.first()).toContainText("whatever look and feel the Java runtime supplied");
  await expect(page.getByRole("heading", { level: 2, name: /^\d+\./ })).toHaveCount(0);        // the numbered chapters are not shown
  await expect(page.getByRole("heading", { name: "Sources" })).toBeVisible();          // the narrative's sources are listed under it
  await expect(page.locator("section[aria-label=Story] a[href^='https://']").first()).toBeVisible();
});

test("the HUD, Zest and browser extension modules are named in full in the graph", async ({ page }) => {
  await page.goto("graph");
  const module = page.getByLabel("Module");
  await expect(module.getByRole("option", { name: "HUD add-on", exact: true })).toHaveCount(1);
  await expect(module.getByRole("option", { name: "Zest", exact: true })).toHaveCount(1);
  await expect(module.getByRole("option", { name: "Browser extension", exact: true })).toHaveCount(1);
  await expect(module.getByRole("option", { name: "hud", exact: true })).toHaveCount(0);
  await expect(module.getByRole("option", { name: "source", exact: true })).toHaveCount(0);
});

test("a help page and an add-on page open", async ({ page }) => {
  await page.goto("search?q=active scan");
  await page.locator("a[href*='/doc/']").first().click();
  await expect(page.getByText("Linked from")).toBeVisible();
  await page.goto("addon/addon%3Aascanrules");
  await expect(page.getByRole("heading", { name: /Active scanner rules/ })).toBeVisible();
});

test("theme choice persists across reloads", async ({ page }) => {
  await page.goto("");
  const btn = page.getByRole("button", { name: /^Theme:/ }).first();
  await btn.click(); await btn.click(); // system -> light -> dark
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
});

test("header stays pinned to the top while scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 600 });
  await page.goto("history");
  await page.waitForSelector("td a[href*='/commit/']");
  await page.evaluate(() => window.scrollTo(0, 2000));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
  expect(await page.evaluate(() => Math.round(document.querySelector("header")!.getBoundingClientRect().top))).toBe(0);
});

test("releases list, a release page, and release markers in history", async ({ page }) => {
  await page.goto("releases");
  await expect(page.getByText(/\d+ releases, newest first/)).toBeVisible();
  await page.getByRole("link", { name: /^ZAP 2\.1\d/ }).first().click();
  await expect(page.getByText("Tag", { exact: true })).toBeVisible();
  await page.goto("history");
  await expect(page.getByLabel("Releases this year")).toBeVisible();
  await noError(page);
});

test("ZAP releases: a strip of ticks, year groups and richer cards", async ({ page }) => {
  await page.goto("releases");
  const ticks = page.getByRole("group", { name: /ZAP releases over time/ }).getByRole("button");
  await expect(ticks).toHaveCount(35);
  await ticks.nth(20).hover();
  await expect(page.getByRole("tooltip")).toContainText(/^ZAP \d+\.\d+(\.\d+)? · \d{4}-\d\d-\d\d$/);
  const years = page.locator("section[aria-label] > h2");
  const counts = (await years.allTextContents()).map(t => +t.match(/(\d+) releases?/)![1]);
  expect(counts.reduce((a, b) => a + b, 0)).toBe(35);
  expect((await years.first().textContent())!).toMatch(/^2\d{3}/);
  const cards = page.locator("section[aria-label] li");
  await expect(cards).toHaveCount(35);
  await expect(page.getByText(/^\d+ of 35 ZAP releases have release notes/)).toBeVisible();
  expect(await page.getByText("No release notes in the core help").count()).toBe(35 - Number((await page.getByText(/ZAP releases have release notes/).textContent())!.match(/^(\d+)/)![1]));
  const first = cards.last();                                                   // the oldest release, far below the fold
  await expect(first).toContainText(/days after|first release/);
  await expect(cards.nth(1)).toContainText(/\d+ days? after .* · [\d,]+ commits? in this window/);
  await expect(cards.nth(1)).toContainText("Top contributors:");
  await expect(cards.nth(1)).not.toContainText("@");                            // names only
  const oldest = ticks.first();
  await oldest.focus();
  await page.keyboard.press("Enter");                                           // reachable and operable from the keyboard
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
});

test("add-on releases are grouped by year without listing every row", async ({ page }) => {
  await page.goto("releases?kind=addon-release");
  await expect(page.locator("section[aria-label] > h2").first()).toContainText(/\d+ releases?/);
  await expect(page.locator("section[aria-label] tbody tr").first()).toBeVisible();
  expect(await page.locator("section[aria-label] tbody tr").count()).toBe(100);
  await page.getByRole("button", { name: /^Show more/ }).click();
  expect(await page.locator("section[aria-label] tbody tr").count()).toBe(200);
});

test("releases: latest line, most released add-ons and a monthly heatmap", async ({ page }) => {
  await page.goto("releases");
  await expect(page.getByText(/^Latest ZAP release: ZAP \d.*latest add-on release: /)).toBeVisible();
  const countShown = async () => Number((await page.getByText(/^[\d,]+ releases, newest first/).textContent())!.match(/^([\d,]+)/)![1].replace(/,/g, ""));
  const zapCount = await countShown();
  await page.getByRole("tab", { name: /^Add-ons/ }).click();
  await expect.poll(countShown).not.toBe(zapCount);                             // the add-on count replaces the ZAP count
  const total = await countShown();
  const chips = page.getByRole("group", { name: "Most released add-ons" }).getByRole("button");
  await expect(chips).toHaveCount(12);
  const counts = await chips.allTextContents();
  const n = (t: string) => +t.match(/\((\d+)\)$/)![1];
  expect([...counts].map(n)).toEqual([...counts].map(n).sort((a, b) => b - a));
  await chips.first().click();
  await expect(page).toHaveURL(/add=/);
  await expect(page.getByText(new RegExp(`^${n(counts[0])} releases, newest first`))).toBeVisible();
  await chips.first().click();                                                  // a second click clears it
  await expect(page.getByText(/^[\d,]+ releases, newest first/)).toContainText(total.toLocaleString());
  const cells = page.getByRole("group", { name: /Add-on releases per month/ }).getByRole("button");
  await expect(cells.first()).toBeVisible();
  const label = await cells.first().getAttribute("aria-label");
  const [, month, c] = label!.match(/^(\d{4}-\d\d): (\d+) /)!;
  await cells.first().click();
  await expect(page).toHaveURL(new RegExp(`from=${month}-01`));
  await expect(page.getByText(new RegExp(`^${c} releases?, newest first`))).toBeVisible();
});

test("zest and browser-extension are listed after the core repositories and have their own release tabs", async ({ page }) => {
  await page.goto("repositories");
  const names = page.locator("div.mb-3 > span.font-semibold");
  await expect(names).toHaveCount(6);
  expect(await names.allTextContents()).toEqual(["zaproxy", "zap-extensions", "zest", "browser-extension", "zap-core-help", "zap-hud"]);
  await page.goto("releases");
  const tabs = page.getByRole("tablist").getByRole("tab");
  await expect(tabs).toHaveCount(7);
  expect((await tabs.allTextContents()).some(t => /releases/i.test(t))).toBe(false);          // the page is already Releases
  await page.getByRole("tab", { name: /^Zest \(\d+\)/ }).click();
  await expect(page).toHaveURL(/kind=zest-release/);
  await expect(page.getByRole("link", { name: /^Zest \d+\.\d+/ }).first()).toBeVisible();
  await page.getByRole("tab", { name: /^Browser extension \(\d+\)/ }).click();
  await expect(page.getByRole("link", { name: /^Browser Extension \d+\.\d+\.\d+$/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^Browser Recorder \d+/ }).first()).toBeVisible();
});

test("timeline draws the repositories with markers, zooms and has a table", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1500 });      // tall enough to hover the core team lane at the bottom of the chart
  await page.goto("timeline");
  await noError(page);
  await expect(page.getByRole("group", { name: /Commits per repository/ })).toBeVisible();
  expect(await page.locator("svg a[href*='/release/']").count()).toBeGreaterThan(0);
  expect(await page.locator("svg a[href*='/stories/']").count()).toBeGreaterThan(0);
  const status = page.locator("span.text-slate-500", { hasText: " bars" });
  await expect(status).toContainText("monthly bars");
  await page.getByRole("combobox", { name: /Jump to/ }).selectOption("2024");
  await expect(status).toContainText("weekly bars");
  const plot = page.locator("svg[role=group] rect[style*='touch-action']");
  const box = (await plot.boundingBox())!;
  const scale = box.width / 864;                      // svg units to pixels; lane geometry is fixed in svg units (extensions lane: bars near y=268, release strip near y=314)
  await page.mouse.move(box.x + box.width * 0.7, box.y + 268 * scale);
  await expect(page.getByRole("tooltip")).toContainText(/ · \d+ commits?/);
  await page.getByLabel("Show").selectOption("added");
  await page.mouse.move(box.x + box.width * 0.7, box.y + 268 * scale);
  await expect(page.getByRole("tooltip")).toContainText(/ · [\d,]+ lines? added/);
  await page.getByLabel("Show").selectOption("commits");
  await page.getByLabel("Focus").selectOption({ label: "zap-extensions · addOns/automation" });   // one add-on's own activity
  await page.mouse.move(box.x + box.width * 0.7, box.y + 268 * scale);
  await expect(page.getByRole("tooltip")).toContainText(/^zap-extensions · addOns\/automation · 20\d\d-\d\d · \d+ commits?/);
  await page.getByLabel("Focus").selectOption({ label: "zap-extensions · Java" });                  // a language
  await page.mouse.move(box.x + box.width * 0.7, box.y + 268 * scale);
  await expect(page.getByRole("tooltip")).toContainText(/^zap-extensions · Java · 20\d\d-\d\d · \d+ commits?/);
  await page.getByLabel("Focus").selectOption({ label: "zap-extensions · addOns/automation/" });  // a directory
  await page.mouse.move(box.x + box.width * 0.7, box.y + 268 * scale);
  await expect(page.getByRole("tooltip")).toContainText(/^zap-extensions · addOns\/automation · 20\d\d-\d\d · \d+ commits?/);
  await page.getByLabel("Focus").selectOption("");
  await page.mouse.move(box.x + box.width * 0.9, box.y + 314 * scale); // release strip under the zap-extensions lane
  await expect(page.getByRole("tooltip")).toContainText(/\d+ add-on releases?: /);
  await page.mouse.click(box.x + box.width * 0.9, box.y + 314 * scale);
  await expect(page).toHaveURL(/releases\?kind=addon-release&repo=zap-extensions&from=\d{4}-\d\d-\d\d&to=/);
  await expect(page.getByText(/\d+ releases, newest first · zap-extensions from/)).toBeVisible();
  await page.goBack();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.mouse.move(box.x + box.width * 0.55, box.y + 848 * scale);          // the second row of the core team lane under the six repository lanes, where Simon Bennetts (listed throughout) sits
  await expect(page.getByRole("tooltip")).toContainText(/^Simon Bennetts · in the credits' core team from 2010-12-04 to now/);
  await page.getByText("Table: commits per year").click();
  await expect(page.getByRole("table", { name: "Commits per year by repository" })).toBeVisible();
});

test("timeline: story markers are packed so that none sits on another", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto("timeline");
  const overlapping = async () => page.evaluate(() => {
    const pts = [...document.querySelectorAll("svg a[href*='/stories/'] path")].map(p => { const r = p.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    let n = 0;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (Math.abs(pts[i][0] - pts[j][0]) < 6 && Math.abs(pts[i][1] - pts[j][1]) < 6) n++;
    return { total: pts.length, n };
  });
  await expect(page.locator("svg a[href*='/stories/'] path").first()).toBeVisible();
  const whole = await overlapping();
  expect(whole.total).toBeGreaterThan(20);
  expect(whole.n).toBe(0);                                                                    // fully zoomed out
  await page.getByRole("combobox", { name: /Jump to/ }).selectOption("2013");
  expect((await overlapping()).n).toBe(0);                                                    // and in a year with many stories
});

test("timeline: repositories can be hidden, a dragged range zooms, and the choices survive", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto("timeline");
  const lanes = () => page.locator("svg[role=group] text[font-weight='bold']", { hasText: /^(zap|zest|browser)/ });   // the repository lanes only: "Stories" and "Core team" are also bold, and the team lane loads late
  await expect(lanes()).toHaveCount(6);                              // wait for the chart before counting
  const repoBox = (name: RegExp) => page.getByRole("checkbox", { name });   // the page updates the checkbox after the click (a transition), so wait for it
  await repoBox(/zap-hud/).click();
  await expect(repoBox(/zap-hud/)).not.toBeChecked();
  await expect(lanes()).toHaveCount(5);
  await expect(page).toHaveURL(/hide=zap-hud/);
  for (const r of ["zap-core-help", "zap-extensions", "zest", "browser-extension"]) { await repoBox(new RegExp(r)).click(); await expect(repoBox(new RegExp(r))).not.toBeChecked(); }
  await expect(page.getByRole("checkbox", { name: /zaproxy$/ })).toBeDisabled();          // the last one stays
  await page.reload();
  await expect(page.getByRole("checkbox", { name: /zap-hud/ })).not.toBeChecked();         // the URL keeps the choice
  for (const r of ["zap-hud", "zap-core-help", "zap-extensions", "zest", "browser-extension"]) { await repoBox(new RegExp(r)).click(); await expect(repoBox(new RegExp(r))).toBeChecked(); }
  const status = page.locator("span.text-slate-500", { hasText: " bars" });
  const span = async () => (await status.textContent())!.match(/(\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d)/)!.slice(1).map(d => Date.parse(d));
  const [a0, a1] = await span();
  const box = (await page.locator("svg[role=group] rect[style*='touch-action']").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + 100);                              // Shift+drag selects a range
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + 100, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect.poll(async () => { const [x, y] = await span(); return y - x; }).toBeLessThan((a1 - a0) * 0.3);
  await page.getByRole("button", { name: "Reset" }).click();
  await page.getByRole("button", { name: "Select range" }).click();                         // the toggle: plain drag selects
  await expect(page.getByRole("button", { name: "Select range" })).toHaveAttribute("aria-pressed", "true");
  const box2 = (await page.locator("svg[role=group] rect[style*='touch-action']").boundingBox())!;   // measured again: the page may have moved
  await page.mouse.move(box2.x + box2.width * 0.3, box2.y + 100);
  await page.mouse.down();
  await page.mouse.move(box2.x + box2.width * 0.5, box2.y + 100, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => { const [x, y] = await span(); return y - x; }).toBeLessThan((a1 - a0) * 0.3);
});

test("timeline: the History link of the lane a range was selected in comes first", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto("timeline");
  await page.getByRole("button", { name: "Select range" }).click();
  const box = (await page.locator("svg[role=group] rect[style*='touch-action']").boundingBox())!;
  const mine = page.locator("a[title*=\"where you made the selection\"]");
  await expect(mine).toHaveCount(0);                                        // nothing selected yet
  for (let y = 120; y < box.height && (await mine.count()) === 0; y += 40) {   // drag down the lanes until one starts inside a repository lane
    await page.mouse.move(box.x + box.width * 0.4, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + y, { steps: 3 });
    await page.mouse.up();
  }
  await expect(mine).toHaveCount(1);
  await expect(mine).toHaveClass(/font-semibold/);
  await expect(page.getByText(/Open this range in History:/).locator("a").first()).toHaveAttribute("title", /where you made the selection/);
  await page.getByRole("button", { name: "Reset" }).click();                  // Reset clears the range and the lane
  await expect(mine).toHaveCount(0);
});

test("full width is offered on wide screens for data pages only", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 900 });
  await page.goto("timeline");
  const main = page.locator("main");
  const normal = (await main.boundingBox())!.width;
  await page.getByRole("button", { name: "Full width" }).click();
  expect((await main.boundingBox())!.width).toBeGreaterThan(normal + 200);
  await page.reload();
  await expect(page.getByRole("button", { name: "Standard width" })).toBeVisible();          // remembered
  await page.goto("stories");
  await expect(page.getByRole("button", { name: /width/ })).toHaveCount(0);
  expect((await main.boundingBox())!.width).toBeLessThanOrEqual(normal);
  await page.setViewportSize({ width: 1512, height: 900 });
  await page.goto("graph");
  await expect(page.getByRole("button", { name: /width/ })).toBeVisible();                   // a 1512 px laptop screen
  await page.setViewportSize({ width: 1300, height: 900 });
  await expect(page.getByRole("button", { name: /width/ })).toBeHidden();                    // narrower than 1352 px
  await page.evaluate(() => localStorage.removeItem("atlas-wide"));
});

test("graph: the sweep shows who committed in a month, and plays and pauses", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  const minYear = (+(await page.getByLabel("Period").locator("option").nth(1).getAttribute("value"))!);          // the Period list starts at the first active year
  const month = page.getByRole("slider", { name: "Month" });
  await expect(month).toHaveAttribute("aria-valuetext", /^20(2[5-9]|[3-9]\d)-/);               // starts at the end (the latest month), which shows the graph as it is today
  await expect(page.getByLabel("Speed").locator("option", { hasText: "1.5x" })).toHaveCount(1);
  await month.evaluate((el: HTMLInputElement, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, String(v));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, (2024 - minYear) * 12 + 8);                                                              // 2024-09: 12 people once aliases are merged, so some are pooled as Other
  await expect(page.getByText(/^2024-09: .+ \(\d+\)/)).toBeVisible();                         // an author with module commit counts
  const summary = page.locator("p[aria-live]", { hasText: /^2024-09: / });
  await expect(summary).not.toContainText("zapbot:");                                         // bots are left out by default
  await page.getByRole("checkbox", { name: "Include bots" }).check();
  await expect(summary).toContainText("zapbot:");
  await page.getByRole("checkbox", { name: "Include bots" }).uncheck();
  await expect(summary).toContainText(/\d+ others? \(\d+ commits?\)/);                       // everyone beyond the top 8
  await page.getByRole("textbox", { name: "Name or username" }).fill("thc202");
  await expect(summary).toContainText("plus anyone matching the text above");
  await page.getByLabel("How to use the name text").selectOption("only");
  await expect(summary).toContainText("thc202:");
  await expect(summary).not.toContainText("kingthorin (Rick M):");                                      // only the matching person
  await expect(summary).not.toContainText(/\d+ others? \(/);                                  // and nobody pooled as Other
  await expect(summary).toContainText("but only people matching the text above are shown");
  await page.getByRole("textbox", { name: "Name or username" }).fill("thc202, kingthorin, nobody-by-this-name");   // several names, separated by commas
  await expect(summary).toContainText("thc202:");
  await expect(summary).toContainText("kingthorin (Rick M):");
  await expect(summary).not.toContainText("Simon Bennetts:");
  await page.getByLabel("How to use the name text").selectOption("always");
  await page.getByRole("textbox", { name: "Name or username" }).fill("");
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(month).toHaveAttribute("aria-valuetext", /^2024-1/, { timeout: 8000 });   // it advanced on its own
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  await page.setViewportSize({ width: 1800, height: 1000 });                                  // with full width there is room: the names move beside the graph
  await page.getByRole("button", { name: "Full width" }).click();
  await expect(page.getByRole("complementary", { name: /Contributors in 20/ })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem("atlas-wide"));
});

test("graph: pressing Record first on a wide screen is not cut short by the names column appearing", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await page.getByRole("button", { name: "Full width" }).click();
  const download = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByRole("button", { name: "Export WebM" }).click();                            // nothing else used yet
  const overlay = page.getByRole("alertdialog", { name: "Recording in progress" });
  await expect(overlay).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(overlay).toBeVisible();                                                       // still going
  await overlay.getByRole("button", { name: "Stop and save" }).click();
  const file = await download;
  const path = await file.path();
  expect((await import("fs")).statSync(path!).size).toBeGreaterThan(10_000);
  await page.evaluate(() => localStorage.removeItem("atlas-wide"));
});

test("graph: the sweep shows the time left and records a WebM clip", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1800, height: 1000 });                                  // wide: using the sweep adds the names column
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await page.getByRole("button", { name: "Full width" }).click();
  const month = page.getByRole("slider", { name: "Month" });
  const max = +(await month.getAttribute("max"))!;
  const left = page.getByTitle("Time left to play to the end at the chosen speed");
  await expect(left).toContainText(/^\d+:\d\d left$/);
  await page.getByLabel("Speed").selectOption("4");
  const quick = await left.textContent();
  await page.getByLabel("Speed").selectOption("0.5");
  expect(await left.textContent()).not.toBe(quick);                                          // slower, so longer to go
  await month.evaluate((el: HTMLInputElement, v: number) => {                                  // two months from the end
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, String(v));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, max - 1);
  await page.getByLabel("Speed").selectOption("4");
  const download = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByRole("button", { name: "Export WebM" }).click();
  const overlay = page.getByRole("alertdialog", { name: "Recording in progress" });
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("Changing controls or the window size");
  await expect(page.getByRole("button", { name: "Export WebM" })).toHaveCount(0);            // not while one is running
  const file = await download;                                                               // it ends by itself at the last month
  expect(file.suggestedFilename()).toMatch(/^zap-atlas-sweep-\d{4}-\d\d-to-\d{4}-\d\d\.webm$/);
  const path = await file.path();
  const bytes = (await import("fs")).readFileSync(path!);
  expect(bytes.length).toBeGreaterThan(10_000);
  expect(bytes.subarray(0, 4).toString("hex")).toBe("1a45dfa3");                              // a WebM (EBML) header
  await expect(page.getByText(/Saved zap-atlas-sweep-/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Download again" })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("link", { name: "Download again" })).toHaveCount(0);
  await expect(page.getByText(/Recording stopped/)).toHaveCount(0);                          // not cut short by the layout changing
  await page.evaluate(() => localStorage.removeItem("atlas-wide"));
});

test("graph: Cancel during an export discards the clip", async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 1000 });
  await page.goto("graph");
  await page.waitForSelector("canvas");
  let downloaded = false;
  page.on("download", () => { downloaded = true; });
  await page.getByRole("button", { name: "Export WebM" }).click();
  const overlay = page.getByRole("alertdialog", { name: "Recording in progress" });
  await expect(overlay).toBeVisible();
  await page.waitForTimeout(800);
  await overlay.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Recording cancelled; nothing was saved.")).toBeVisible();
  await page.waitForTimeout(500);
  expect(downloaded).toBe(false);
  await expect(page.getByRole("button", { name: "Export WebM" })).toBeVisible();
});

// The oracle scans every relationship shard of the repository, so it does not depend on the incoming/ copies
// that the page uses, and it follows whatever data the build was generated from.
function edgeCounts(repo: string, id: string): { out: number; inc: number } {
  const dir = path.join(process.cwd(), "dist", "data", "relationships", repo);
  let out = 0, inc = 0;
  for (const f of fs.readdirSync(dir)) {
    for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
      if (!line) continue;
      const r = JSON.parse(line);
      if (r.source === id) out++;
      if (r.target === id) inc++;
    }
  }
  return { out, inc };
}

test("symbol pages count edges the same across shards, including cross-shard incoming", async ({ page }) => {
  for (const id of [
    "symbol:zap-extensions:org.zaproxy.addon.automation.AutomationJob",
    "symbol:zaproxy:org.parosproxy.paros.Constant",
    "symbol:zap-extensions:org.zaproxy.zap.testutils.TestUtils",
  ]) {
    const { out, inc } = edgeCounts(id.split(":")[1], id);
    expect(out).toBeGreaterThan(0);
    expect(inc).toBeGreaterThan(0);
    await page.goto(`symbol/${encodeURIComponent(id)}`);
    await expect(page.getByRole("heading", { name: `Outgoing (${out})` })).toBeVisible();
    await expect(page.getByRole("heading", { name: `Incoming (${inc})` })).toBeVisible();
  }
});

test("repositories fold long module lists", async ({ page }) => {
  await page.goto("repositories");
  const ext = page.locator("div.rounded-xl", { hasText: "zap-extensions" }).first();
  const fold = ext.locator("details", { hasText: "Modules (" });
  await expect(fold).toHaveCount(1);
  await expect(fold.locator("li").first()).toBeHidden();
  await fold.locator("summary").click();
  await expect(fold.locator("li").first()).toBeVisible();
  await expect(ext.getByRole("table", { name: "Lines of code by language" })).toBeVisible(); // stats stay visible
});

test("module graph draws, selects a module and filters edge types", async ({ page }) => {
  await page.goto("graph");
  await expect(page.locator("canvas").first()).toBeVisible();
  const summary = page.getByText(/\d+ modules · \d+ linked pairs/);
  const before = await summary.textContent();
  await page.getByLabel("Select a module").selectOption({ label: "automation" });
  await expect(page.getByRole("heading", { name: "automation", level: 2 })).toBeVisible();
  await expect(page.getByText(/zap-extensions · \d+ linked/)).toBeVisible();
  await expect(page.locator("aside tbody tr").first()).toBeVisible();
  for (const t of ["CALLS", "IMPORTS", "EXTENDS", "IMPLEMENTS", "USES_API"]) await page.getByRole("checkbox", { name: t, exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "DEPENDS_ON", exact: true })).toBeChecked();
  await expect(summary).not.toHaveText(before!); // only add-on dependency pairs remain
});

test("module graph expands a module into its types and collapses it again", async ({ page }) => {
  await page.goto("graph");
  const summary = page.getByText(/\d+ modules.*linked pairs/);
  await expect(summary).toContainText(/\d+ modules ·/);
  const plain = (await summary.textContent())!;
  await page.getByLabel("Select a module").selectOption({ label: "automation" });
  await page.getByRole("button", { name: "Expand into types" }).click();
  await expect(summary).toContainText("+ 40 types");
  await expect(page.getByText("showing 40 of")).toBeVisible();
  await page.getByRole("button", { name: "Expand into types" }).click();                 // an expanded mode is a toggle: clicking it again collapses
  await expect(summary).toHaveText(plain);
});

test("module graph: evidence filter, size and colour modes, and the period", async ({ page }) => {
  await page.goto("graph");
  const summary = page.getByText(/\d+ modules.*linked pairs/);
  const all = (await summary.textContent())!;
  await page.getByRole("checkbox", { name: "resolved", exact: true }).click();     // leaves inferred and syntactic edges only
  await expect(summary).not.toHaveText(all);
  await page.getByRole("checkbox", { name: "resolved", exact: true }).click();
  await expect(summary).toHaveText(all);
  await page.getByLabel("Size by").selectOption("lines");
  await page.getByLabel("Colour by").selectOption("recency");
  await expect(page.getByText(/days since the last commit: 180\+/)).toBeVisible();
  const period = page.getByLabel("Period");
  await expect(period).toHaveValue("any");
  await period.selectOption("2014");
  await expect(page).toHaveURL(/from=2014-01&to=2014-12/);
  await expect(page.getByText(/\d+ modules with commits; the rest are faded/)).toBeVisible();
  await page.getByLabel("Select a module").selectOption({ label: "automation" });
  await expect(page.getByText(/\d+ commits · [\d,]+ lines changed · first \d{4}-/)).toBeVisible();
});

test("graph: the time slider is the as-of cursor, kept in the URL, limited to the period, and clears at the end", async ({ page }) => {
  await page.goto("graph?asof=2013-01");
  const slider = page.getByRole("slider", { name: "Month" });
  await expect(slider).toHaveAttribute("aria-valuetext", "2013-01");
  await slider.fill(String(+(await slider.getAttribute("min"))!));
  await expect(page).toHaveURL(/asof=\d{4}-\d{2}/);
  await slider.press("End");
  await expect(page).not.toHaveURL(/asof=/);
  await page.getByLabel("Period").selectOption("2020");
  await expect(slider).toHaveAttribute("aria-valuetext", "2020-12");               // the cursor stays inside the period, at its end
  await expect.poll(async () => +(await slider.getAttribute("max"))! - +(await slider.getAttribute("min"))!).toBe(11);
  await slider.fill(String(+(await slider.getAttribute("min"))!));
  await expect(page).toHaveURL(/asof=2020-01/);
  await page.getByLabel("Period").selectOption("2021");
  await expect(page).not.toHaveURL(/asof=/);                                         // choosing a new period starts the cursor at its end
  await page.getByLabel("Period").selectOption("custom");
  await expect(page.getByLabel("from")).toBeVisible();
  await page.getByLabel("Period").selectOption("any");
  await expect(page).not.toHaveURL(/from=|to=/);
  await noError(page);
});

test("module graph expands a module into directories and files, and a file opens in Source", async ({ page }) => {
  await page.goto("graph");
  const summary = page.getByText(/\d+ modules.*linked pairs/);
  await page.getByLabel("Select a module").selectOption({ label: "automation" });
  await page.getByRole("button", { name: "Expand into files", exact: true }).click();
  await expect(summary).toContainText(/\+ (4\d|5\d|60) files, \d+ directories/);   // 40 source files and up to 20 help pages
  await expect(page.getByText(/showing \d+ of \d+ files/)).toBeVisible();
  await page.getByRole("button", { name: "Expand into types" }).click();            // switching modes replaces the files
  await expect(summary).toContainText("+ 40 types");
  await expect(summary).not.toContainText("files");
  await page.getByRole("button", { name: "Expand into files", exact: true }).click();
  await page.getByRole("button", { name: "Expand into files", exact: true }).click();
  await expect(summary).not.toContainText("+ ");
});

test("module graph: tree, find, language and repository filters", async ({ page }) => {
  await page.goto("graph");
  const tree = page.getByRole("navigation", { name: "Modules, files, and types" });
  const automation = tree.getByRole("button", { name: "automation", exact: true });
  await tree.locator("summary", { hasText: "zap-extensions" }).click();           // large repositories start folded
  await expect(automation).toBeVisible();
  await automation.click();                                                       // selecting in the tree selects in the graph
  await expect(page.getByRole("heading", { name: "automation", level: 2 })).toBeVisible();
  await tree.getByRole("button", { name: "Expand into files: automation" }).click(); // the arrow expands it, and the files are listed
  await expect(tree.getByRole("button", { name: "Collapse automation" })).toBeVisible();
  expect(await tree.getByRole("button").count()).toBeGreaterThan(40);
  await tree.getByRole("button", { name: "Collapse automation" }).click();

  await page.getByLabel("Select a module").selectOption("");
  await page.getByLabel("Find").fill("spider");                                  // an exact label selects it
  await expect(page.getByRole("heading", { name: "spider", level: 2 })).toBeVisible();

  await page.locator("label", { hasText: /^Language/ }).locator("select").selectOption("JavaScript");                  // Java-only modules fade
  await expect(automation).toHaveClass(/text-slate-400/);
  await page.locator("label", { hasText: /^Language/ }).locator("select").selectOption("");
  await expect(automation).not.toHaveClass(/text-slate-400/);

  await page.getByRole("group", { name: "Repositories" }).getByRole("checkbox", { name: "zap-extensions" }).click();
  await expect(automation).toHaveClass(/text-slate-400/);
  await page.getByLabel("Colour by").selectOption("language");
  await expect(page.getByLabel("Language colours")).toContainText("Java");
});

test("module graph: the add-on dependency view keeps only dependency edges and drops unlinked modules", async ({ page }) => {
  await page.goto("code?view=addons");
  await page.getByRole("link", { name: "Show them as a network" }).click();       // the table links to the network
  await expect(page).toHaveURL(/graph\?view=deps/);
  const summary = page.getByText(/\d+ modules.*linked pairs/);
  await expect(page.getByRole("radio", { name: "Add-on dependencies", exact: true })).toBeChecked();
  const deps = (await summary.textContent())!;
  const count = (t: string) => Number(t.match(/(\d+) modules/)![1]);
  expect(count(deps)).toBeGreaterThan(20); expect(count(deps)).toBeLessThan(90);   // modules without a dependency edge are dropped
  await expect(page.getByRole("checkbox", { name: "DEPENDS_ON", exact: true })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "CALLS", exact: true })).not.toBeChecked();
  await expect(page.getByLabel("Size by")).toHaveValue("dependents");
  await page.getByRole("radio", { name: "All links", exact: true }).click();
  await expect(summary).not.toHaveText(deps);
  expect(count((await summary.textContent())!)).toBeGreaterThan(80);
});

test("module graph: focus mode locks a centre node, switches hops, and hides hubs", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await page.getByLabel("Select a module").selectOption({ label: "automation" });
  const focusGroup = page.getByRole("group", { name: "Focus mode" });
  await focusGroup.getByRole("button", { name: "Lock focus" }).click();
  await expect(focusGroup.getByRole("button", { name: "Focused: automation" })).toBeVisible();
  const inView = focusGroup.getByText(/^\d+ in view$/);
  const oneHop = Number((await inView.textContent())!.match(/^(\d+)/)![1]);
  await focusGroup.getByRole("radio", { name: "2 hops" }).click();
  const twoHops = Number((await inView.textContent())!.match(/^(\d+)/)![1]);
  expect(twoHops).toBeGreaterThanOrEqual(oneHop);
  await focusGroup.getByRole("checkbox", { name: "Hide hubs & syntactic" }).click();
  // the count updates after the click, so wait for it rather than reading it at once (this read was flaky on CI)
  await expect.poll(async () => Number((await inView.textContent())!.match(/^(\d+)/)![1])).toBeGreaterThan(twoHops);
  const firstNeighbour = page.locator("aside tbody tr button").first();
  const neighbourName = (await firstNeighbour.textContent())!;
  await firstNeighbour.click();
  await expect(page.getByRole("heading", { name: neighbourName, level: 2 })).toBeVisible();
  await expect(focusGroup.getByRole("button", { name: `Focus: ${neighbourName}` })).toBeVisible();
  await page.keyboard.press("f");
  await expect(focusGroup.getByRole("button", { name: "Lock focus" })).toBeVisible();
});

test("module graph: focus mode shows dependents and dependencies through all levels", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await page.getByLabel("Select a module").selectOption({ label: "automation" });
  const focusGroup = page.getByRole("group", { name: "Focus mode" });
  await focusGroup.getByRole("button", { name: "Lock focus" }).click();
  const inView = focusGroup.getByText(/^\d+ in view$/);
  const n = async () => Number((await inView.textContent())!.match(/^(\d+)/)![1]);
  await focusGroup.getByRole("checkbox", { name: "Dependents (all levels)" }).click();
  await expect(focusGroup.getByRole("radio", { name: "1 hop" })).toHaveCount(0);
  expect(await n()).toBeGreaterThanOrEqual(1);
  await focusGroup.getByRole("checkbox", { name: "Dependencies (all levels)" }).click();
  expect(await n()).toBeGreaterThanOrEqual(1);
  await focusGroup.getByRole("checkbox", { name: "Dependencies (all levels)" }).click();
  await expect(focusGroup.getByRole("radio", { name: "1 hop" })).toBeVisible();
});

test("timeline range opens the graph with a month window", async ({ page }) => {
  await page.goto("timeline");
  await page.getByRole("link", { name: "Open this range in the Graph" }).waitFor();
  await page.goto("graph?from=2024-01&to=2024-03");
  await page.waitForSelector("canvas");
  const period = page.getByRole("group", { name: "Time" });
  await expect(page.getByLabel("Period")).toHaveValue("custom");
  await expect(page.getByLabel("from")).toHaveValue("2024-01");
  await expect(period).toContainText(/\d+ modules with commits/);
  await page.getByLabel("Period").selectOption("any");
  await expect(period).not.toContainText("modules with commits");
});

test("graph: filters, size, colour and view are in the URL and survive a reload", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  const calls = page.getByRole("checkbox", { name: "CALLS", exact: true });
  await calls.click();
  await expect(calls).not.toBeChecked();
  await expect(page).toHaveURL(/edges=IMPORTS,EXTENDS/);
  await page.getByLabel("Colour by").selectOption("recency");
  await expect(page).toHaveURL(/colour=recency/);
  await page.reload();
  await page.waitForSelector("canvas");
  await expect(page.getByRole("checkbox", { name: "CALLS", exact: true })).not.toBeChecked();
  await expect(page.getByLabel("Colour by")).toHaveValue("recency");
  await page.getByRole("radio", { name: "Add-on dependencies" }).click();
  await expect(page).toHaveURL(/view=deps/);
  await expect(page).not.toHaveURL(/edges=/);                                     // the view's own defaults are not written
  await page.getByRole("radio", { name: "All links" }).click();
  await expect(page).not.toHaveURL(/view=/);
});

test("cross-links: the Timeline range and add-on pages lead to History and Code and docs", async ({ page }) => {
  await page.goto("timeline");
  await page.getByRole("link", { name: "zest", exact: true }).first().click();
  await expect(page).toHaveURL(/\/history\?repo=zest&from=\d{4}-\d\d&to=\d{4}-\d\d/);
  await page.goto("addon/addon:automation");
  await page.getByRole("link", { name: "Code against help changes" }).click();
  await expect(page).toHaveURL(/code\?view=docs&sel=module.*addOns.*automation/);
  await expect(page.getByRole("link", { name: "Automation Framework" }).first()).toBeVisible();
});

test("history: an author's name filters the list to that author", async ({ page }) => {
  await page.goto("history?repo=zaproxy&from=2020-01&to=2020-12");
  const first = page.locator("tbody tr").first().locator("td a").last();
  await first.waitFor();
  await first.click();
  await expect(page).toHaveURL(/author=/);
});

test("timeline: clicking a burst of commits opens the graph on its months", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto("timeline");
  await page.getByRole("link", { name: "Open this range in the Graph" }).waitFor();
  const box = (await page.locator("svg[role=group]").first().boundingBox())!;
  let at: { x: number; y: number } | null = null;
  for (let fy = 0.15; fy < 0.6 && !at; fy += 0.03) for (let fx = 0.2; fx < 0.95 && !at; fx += 0.05) {   // sweep the lanes until a bar's tooltip shows
    const p = { x: box.x + box.width * fx, y: box.y + box.height * fy };
    await page.mouse.move(p.x, p.y);
    if (await page.getByText(/click to see these months in the Graph/).isVisible()) at = p;
  }
  expect(at).not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect(page).toHaveURL(/\/graph\?from=\d{4}-\d\d&to=\d{4}-\d\d/);
  await expect(page.getByRole("group", { name: "Time" })).toContainText(/\d+ modules with commits/);
});

test("extension points: pick a core type and see the add-ons that extend it, grouped by status", async ({ page }) => {
  await page.goto("code?view=addons&addons=points");
  await page.getByLabel("Filter", { exact: true }).fill("ExtensionAdaptor");
  await page.getByLabel("Extension point", { exact: true }).selectOption("symbol:zaproxy:org.parosproxy.paros.extension.ExtensionAdaptor");
  await expect(page.getByRole("heading", { name: "ExtensionAdaptor", level: 2 })).toBeVisible();
  await page.goto("code?view=addons&addons=points&sel=module:zap-extensions:addOns/automation");               // a module: what it builds on
  await expect(page.getByRole("heading", { name: /^Builds on \(\d+\)$/ })).toBeVisible();
  await page.goto("code?view=addons&addons=points&type=symbol%3Azaproxy%3Aorg.parosproxy.paros.extension.ExtensionAdaptor");
  await expect(page.getByRole("heading", { name: /^Release add-ons \(\d+\)$/ })).toBeVisible();
  await expect(page).toHaveURL(/type=symbol/);
  await expect(page.getByRole("link", { name: "Automation Framework" }).first()).toBeVisible();   // an add-on that has an extension class
});

test("help links: hubs, dead ends and unlinked pages, narrowed by module", async ({ page }) => {
  await page.goto("code?view=addons&addons=help");
  await expect(page.getByRole("heading", { name: "Hubs: most linked to" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Dead ends \(\d+\)$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Orphans \(\d+\)$/ })).toBeVisible();
  await page.goto("code?view=addons&addons=help&sel=module:zap-extensions:addOns/automation");
  await expect(page.getByText(/pages and \d+ links for /)).toBeVisible();
});

test("file lineage: an earlier name finds the current file and its partners", async ({ page }) => {
  await page.goto("lineage?repo=zap-extensions&path=" + encodeURIComponent("addOns/ascanrulesBeta/src/main/java/org/zaproxy/zap/extension/ascanrulesBeta/CloudMetadataScanRule.java"));
  await expect(page.getByText("Found as an earlier name of this file.")).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Names \(\d+\)$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Changes with \(\d+\)$/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Who changed this" }).getByRole("listitem").first()).toContainText("commits");
  await page.goto("lineage?repo=zap-extensions");
  await page.getByLabel("Path").fill("CloudMetadataScanRule");
  await expect(page.getByRole("region", { name: "Matching files" })).toBeVisible();
});

test("explorer tables sort when a column header is clicked", async ({ page }) => {
  await page.goto("code?view=addons");
  const addon = page.getByRole("columnheader", { name: "Add-on" });
  await addon.getByRole("button").click();
  await expect(addon).toHaveAttribute("aria-sort", "ascending");
  await page.goto("code?view=table&sel=module:zap-extensions:addOns/automation");
  const kind = page.getByRole("columnheader", { name: "Kind" });
  await kind.getByRole("button").click();
  await expect(kind).toHaveAttribute("aria-sort", "ascending");
});

test("code and docs: add-ons ranked by code change against help change", async ({ page }) => {
  await page.goto("code?view=docs");
  await expect(page.getByText(/\d+ add-ons, \d{4}-\d{2} to \d{4}-\d{2}/)).toBeVisible();
  const code = page.getByRole("columnheader", { name: "Code", exact: true });
  await code.getByRole("button").click();                                              // first click: most first
  await expect(code).toHaveAttribute("aria-sort", "descending");
  await code.getByRole("button").click();
  await expect(code).toHaveAttribute("aria-sort", "ascending");
  await code.getByRole("button").click();                                              // third click: back to the page's own order
  await expect(code).not.toHaveAttribute("aria-sort", /.+/);
  await page.getByLabel("Period").selectOption("all");
  await page.getByLabel("Only add-ons with no help change").check();
  await expect(page.getByText(/no help change|No add-ons match/).first()).toBeVisible();
});

test("graph: selection and expansion are in the URL, so Back and Forward step through them", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await page.getByLabel("Select a module").selectOption({ label: "automation" });
  await expect(page).toHaveURL(/sel=module/);
  await page.getByRole("button", { name: /^Expand into types/ }).first().click();
  await expect(page).toHaveURL(/exp=module/);
  await expect(page.getByRole("button", { name: "Expand into types" })).toHaveAttribute("aria-pressed", "true");
  await page.goBack();                                                   // before the expansion
  await expect(page).not.toHaveURL(/exp=/);
  await expect(page.getByRole("button", { name: /^Expand into types/ }).first()).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("button", { name: "Expand into types" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();                                                   // a link restores it
  await expect(page.getByRole("button", { name: "Expand into types" })).toHaveAttribute("aria-pressed", "true");
});

test("graph: sweep adheres to the focused subgraph", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  const minYear = (+(await page.getByLabel("Period").locator("option").nth(1).getAttribute("value"))!);
  const month = page.getByRole("slider", { name: "Month" });
  await month.evaluate((el: HTMLInputElement, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, String(v));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, (2024 - minYear) * 12 + 5);                                                              // 2024-06
  const summary = page.locator("p[aria-live]", { hasText: /^2024-06: / });
  await expect(summary).toContainText(/\(\d+\)/);
  const fullSummary = (await summary.textContent())!;
  await page.getByLabel("Select a module").selectOption({ label: "automation" });
  await page.getByRole("group", { name: "Focus mode" }).getByRole("button", { name: "Lock focus" }).click();
  await expect(summary).not.toHaveText(fullSummary);
  await page.keyboard.press("f");
  await expect(summary).toHaveText(fullSummary);
});

test("graph: sweep month range adapts to the focused module", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  const month = page.getByRole("slider", { name: "Month" });
  const globalMin = +(await month.getAttribute("min"))!;
  await page.getByLabel("Select a module").selectOption({ label: "ascanrules" });
  await page.getByRole("group", { name: "Focus mode" }).getByRole("button", { name: "Lock focus" }).click();
  // The slider's minimum should jump to the first month ascanrules had a commit (somewhere in 2014)
  await expect.poll(async () => +(await month.getAttribute("min"))!, { timeout: 10000 }).toBeGreaterThan(globalMin);
  const focusedMin = +(await month.getAttribute("min"))!;
  await page.keyboard.press("f");
  // Unlocking restores the full range
  await expect.poll(async () => +(await month.getAttribute("min"))!, { timeout: 10000 }).toBeLessThan(focusedMin);
});

test("releases: the add-on lifecycle tab lists first and latest releases, and filters by phase", async ({ page }) => {
  await page.goto("releases?kind=lifecycle");
  await expect(page.getByRole("heading", { name: "Releases", exact: true })).toBeVisible();
  await expect(page.getByRole("table").getByRole("row").nth(1)).toBeVisible();
  const rows = () => page.getByRole("table").getByRole("row").count();
  await expect(page.getByRole("button", { name: /^Current \(/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /^Dormant \(/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /^Retired \(/ })).toHaveAttribute("aria-pressed", "false");
  const base = await rows();
  await page.getByRole("button", { name: /^Retired \(/ }).click();
  await expect(page).toHaveURL(/life=current%2Cdormant%2Cgone|life=current,dormant,gone/);
  await expect.poll(rows).toBeGreaterThan(base);
  await page.getByRole("button", { name: /^Current \(/ }).click();
  await page.getByRole("button", { name: /^Dormant \(/ }).click();
  await expect(page).toHaveURL(/life=gone/);
  await expect(page.getByText("importurls")).toBeVisible();
  await page.goto("releases?kind=lifecycle");
  await page.getByRole("link", { name: "Access Control Testing" }).click();
  await expect(page.getByText(/First release \d{4}-\d{2}-\d{2}, latest/)).toBeVisible();
  await noError(page);
});

test("graph: colour by recent commits, dependency depth and folder keeps a legend and the choice in the URL", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await page.getByLabel("Colour by").selectOption("churn");
  await expect(page).toHaveURL(/colour=churn/);
  await expect(page.getByText(/commits in the last 12 months/)).toBeVisible();
  await page.getByLabel("Colour by").selectOption("layer");
  await expect(page).toHaveURL(/colour=layer/);
  await expect(page.getByLabel("Dependency chain colours").getByText("no add-on dependencies")).toBeVisible();
  await page.getByLabel("Colour by").selectOption("needs");
  await expect(page).toHaveURL(/colour=needs/);
  await expect(page.getByText(/things it depends on \(core counts as one\): 0/)).toBeVisible();
  await page.getByLabel("Colour by").selectOption("needed");
  await expect(page).toHaveURL(/colour=needed/);
  await expect(page.getByText(/add-ons that depend on it: 0/)).toBeVisible();
  await page.getByLabel("Colour by").selectOption("kind");
  await expect(page).toHaveURL(/colour=kind/);
  await expect(page.getByLabel("Dependency kind colours").getByText("only optionally depended on")).toBeVisible();
  await page.getByLabel("Colour by").selectOption("folder");
  await expect(page.getByText(/Colours files and directories by their folder/)).toBeVisible();
  await page.reload();
  await page.waitForSelector("canvas");
  await expect(page.getByLabel("Colour by")).toHaveValue("folder");
  await noError(page);
});

test("symbol page for a type: members, hierarchy trees that open a level at a time, and the neighbourhood diagram", async ({ page }) => {
  await page.goto("symbol/symbol:zaproxy:org.parosproxy.paros.extension.ExtensionAdaptor");
  await expect(page.getByRole("region", { name: "Members" }).getByRole("heading", { name: /Members \(\d+\)/ })).toBeVisible();
  const up = page.getByRole("region", { name: "Supertypes" });
  await up.getByRole("button", { name: "Expand ExtensionAdaptor" }).click();
  await expect(up.getByRole("link", { name: "org.parosproxy.paros.extension.Extension" }).or(up.getByText("Extension", { exact: true })).first()).toBeVisible();
  await expect(up).toContainText("implements");                                           // the supertype is listed with how it is related
  const down = page.getByRole("region", { name: "Subtypes" });
  await down.getByRole("button", { name: "Expand ExtensionAdaptor" }).click();
  await expect(down.getByRole("link").nth(1)).toBeVisible();                              // a subtype, below the type itself
  await page.getByText("Inherited members").click();
  await expect(page.getByText(/No supertype in the dataset declares members|From /).first()).toBeVisible();
  const nb = page.getByRole("region", { name: "Neighbourhood" });
  await expect(nb.getByRole("link").first()).toBeVisible();
  await nb.getByRole("link").first().click();                                             // a neighbour opens its own page
  await expect(page).toHaveURL(/\/symbol\/symbol:/);
  await noError(page);
});

test("symbol page for a method: a call tree of callers and callees, one level at a time", async ({ page }) => {
  await page.goto("symbol/symbol:zaproxy:org.parosproxy.paros.extension.ExtensionAdaptor%23hook(ExtensionHook)");
  const tree = page.getByRole("region", { name: "Call tree" });
  await expect(tree.getByRole("heading", { name: "Call tree" })).toBeVisible();
  await tree.getByRole("radio", { name: /Callees/ }).click();
  await expect(tree.getByRole("radio", { name: /Callees/ })).toBeChecked();
  await tree.getByRole("button", { name: /^Expand / }).first().click();
  await expect(tree.getByRole("button", { name: /^Collapse / }).first()).toBeVisible();
  await noError(page);
  await expect(page.getByRole("region", { name: "Who changed this file" }).getByRole("listitem").first()).toContainText("commits");
});

test("file page: who changed it most, and the same for a package", async ({ page }) => {
  await page.goto("file?repo=zap-extensions&path=addOns/commonlib/src/main/java/org/zaproxy/addon/commonlib/ExtensionCommonlib.java");
  const who = page.getByRole("region", { name: "Who changed this" });
  await expect(who.getByRole("link").first()).toHaveAttribute("href", /\/history\?author=/);
  await expect(who).toContainText(/\d+ commits \(\d+%\)/);
  await page.goto("code?sel=pkg:zap-extensions:addOns/commonlib:org.zaproxy.addon.commonlib");
  await expect(page.getByRole("region", { name: "Who changed this package" }).getByRole("link").first()).toBeVisible();
});

test("code explorer: drill down the tree, neighbours at each level, breadcrumbs, and Back", async ({ page }) => {
  await page.goto("code");
  const tree = page.getByRole("navigation", { name: "Code tree" });
  await tree.getByRole("button", { name: "Expand zap-extensions" }).click();
  await tree.getByRole("button", { name: "commonlib", exact: true }).click();
  await expect(page).toHaveURL(/sel=module:zap-extensions:addOns\/commonlib/);
  await expect(page.getByRole("region", { name: "Depended on by" }).getByRole("heading")).toContainText(/\(\d+\)/);
  await page.getByRole("region", { name: "Contains" }).getByRole("button", { name: "org.zaproxy.addon.commonlib", exact: true }).click();
  await expect(page).toHaveURL(/sel=pkg:zap-extensions:addOns\/commonlib:org\.zaproxy\.addon\.commonlib/);
  await expect(page.getByRole("region", { name: "Who changed this package" })).toBeVisible();
  await page.getByRole("region", { name: "Contains" }).getByRole("button", { name: "ExtensionCommonlib.java" }).click();
  await expect(page.getByRole("region", { name: "Blast radius" })).toBeVisible();
  const crumbs = page.getByRole("navigation", { name: "Breadcrumbs" });
  await expect(crumbs.getByText("ExtensionCommonlib.java")).toHaveAttribute("aria-current", "page");
  await page.goBack();                                                                   // Back returns to the package
  await expect(page).toHaveURL(/sel=pkg:/);
  await crumbs.getByRole("button", { name: "zap-extensions" }).click();
  await expect(page).toHaveURL(/sel=repo:zap-extensions/);
  await page.getByRole("checkbox", { name: "Imports and references" }).click();          // a layer is kept in the address
  await expect(page).toHaveURL(/layers=calls,inherit,imports,typeflow/);
  await noError(page);
});

test("code explorer: a type's neighbours are types, from the code graph; other views and the last place", async ({ page }) => {
  await page.goto("code?sel=symbol:zaproxy:org.parosproxy.paros.extension.ExtensionAdaptor");
  const inc = page.getByRole("region", { name: "Depended on by" });
  await expect(inc.getByRole("heading")).toContainText(/\(\d+\)/);
  await expect(inc.getByRole("button").first()).not.toContainText("#");                 // rolled up to types, not members
  await expect(page.getByRole("region", { name: "Members" })).toBeVisible();
  await page.getByRole("tab", { name: "Table" }).click();
  await expect(page.getByRole("radio", { name: "Symbols" })).toBeChecked();
  await page.getByRole("tab", { name: "Findings" }).click();
  await expect(page.getByRole("heading", { name: "Hotspots" })).toBeVisible();
  await page.goto("code");                                                               // the explorer reopens where it was
  await expect(page).toHaveURL(/view=findings/);
});

test("code explorer: a file shows its blast radius and who changed it", async ({ page }) => {
  await page.goto("code?sel=file:zap-extensions:addOns/commonlib/src/main/java/org/zaproxy/addon/commonlib/ExtensionCommonlib.java");
  const blast = page.getByRole("region", { name: "Blast radius" });
  await expect(blast.getByRole("heading")).toContainText(/\(\d+\)/);
  await expect(blast.getByText("Bars are the number of files at each step.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Who changed this" })).toContainText(/\d+ commits/);
});

test("code explorer diagram: Levels opens a box, Focus centres the selection, colour modes have a legend", async ({ page }) => {
  await page.goto("code?sel=module:zap-extensions:addOns/commonlib");
  const canvas = page.getByRole("group", { name: /Levels diagram for commonlib/ });
  await expect(page.getByRole("radio", { name: "Levels" })).toBeChecked();             // a module has packages inside, so Levels is the default
  await expect(page.getByText("Packages are named after org.zaproxy.addon.commonlib.")).toBeVisible();
  await expect(canvas.locator("path[stroke-dasharray]").first()).toBeAttached();       // commonlib's packages have a cycle
  await canvas.getByRole("button", { name: /^gspm\s/ }).click();                         // a click opens the box
  await expect(page).toHaveURL(/sel=pkg:zap-extensions:addOns\/commonlib:org\.zaproxy\.addon\.commonlib\.gspm/);
  await page.goBack();
  await page.getByRole("radio", { name: "Focus" }).click();
  await expect(page).toHaveURL(/mode=focus/);
  const focus = page.getByRole("group", { name: /Focus diagram for commonlib/ });
  await expect(focus.getByRole("button", { name: /^zap\s*zaproxy/ }).first()).toBeVisible();     // what it depends on (and, through overridden methods, what depends on it)
  await expect(focus.getByRole("button", { name: /^ascanrules\s*zap-extensions/ }).first()).toBeVisible();     // what depends on it
  await page.getByRole("radio", { name: "Owner" }).click();
  await expect(page).toHaveURL(/colour=owner/);
  await expect(page.getByText(/Each box takes the person with the most commits/)).toBeVisible();
  await page.getByRole("radio", { name: "Churn" }).click();
  await expect(page.getByRole("group", { name: "Legend" })).toContainText(/most \(\d+\)/);
  await focus.getByRole("button", { name: /^zap\s*zaproxy/ }).first().click();                   // a click moves the centre
  await expect(page).toHaveURL(/sel=module:zaproxy:zap/);
});

test("code explorer diagram: a type opens to its members with the calls between them", async ({ page }) => {
  await page.goto("code?sel=symbol:zaproxy:org.parosproxy.paros.extension.ExtensionAdaptor");
  const canvas = page.getByRole("group", { name: /Levels diagram for ExtensionAdaptor/ });
  await expect(canvas.getByRole("button", { name: /^getUIName\(\)\s*method/ })).toBeVisible();
  await expect(page.getByText("All in one folder, so coloured by kind.")).toBeVisible();
  await page.getByText("draw all").click();
  await expect(page).toHaveURL(/all=1/);
  await expect(canvas.getByRole("button", { name: /^supportsDb\(String\)\s*method/ })).toBeVisible();
});

test("code explorer tracing: every named flow finds a path", async ({ page }) => {
  await page.goto("code");
  const menu = page.getByRole("button", { name: /^Named flow:/ });
  const list = page.locator(".cc-flow-menu");
  await menu.click();
  const groups = await list.locator(".cc-flow-group").allTextContents();
  expect(groups.length).toBeGreaterThanOrEqual(5);
  const flows: [string, string][] = [];
  for (const g of groups) {
    await list.locator(".cc-flow-group", { hasText: g.replace("›", "").trim() }).click();
    for (const t of await list.locator(".cc-flow-items button").allTextContents()) flows.push([g.replace("›", "").trim(), t]);
  }
  expect(flows.length).toBeGreaterThanOrEqual(17);
  for (const [g, title] of flows) {
    if (!(await list.count())) await menu.click();
    await list.locator(".cc-flow-group", { hasText: g }).click();
    await list.locator(".cc-flow-items").getByRole("button", { name: title, exact: true }).click();
    await expect(page.getByRole("status"), title).toContainText(/the (\d+ )?shortest paths?, \d+ steps?|through .*: \d+ steps?/);
    const want = FLOWS.find(f => f.title === title)?.alt?.length ?? 0;                      // every branch of the flow is drawn, none dropped
    if (want) await expect(page.getByRole("status"), title).toContainText(`with ${want} ${want === 1 ? "branch" : "branches"}`);
  }
});

test("code explorer tracing: a named flow, a typed path, and expanding a neighbour", async ({ page }) => {
  await page.goto("code");
  await page.getByRole("button", { name: /^Named flow:/ }).click();
  await page.getByRole("button", { name: /^Scanning/ }).click();
  await page.getByRole("button", { name: "An active scan rule runs, sends requests, and raises an alert", exact: true }).click();
  await expect(page).toHaveURL(/flow=ascan-request/);
  await expect(page).toHaveURL(/via=/);
  await expect(page.getByRole("region", { name: "About this path" })).toContainText("AbstractAppParamPlugin");
  await expect(page.getByRole("status")).toContainText(/through .*CrlfInjectionScanRule#scan.*: \d+ steps/);   // a walk through waypoints, end to end
  const path = page.getByRole("group", { name: /Path diagram for AbstractPlugin#run/ });
  await expect(path.getByRole("button", { name: /^TableAlert#write/ }).first()).toBeVisible();
  await expect(path.getByRole("button", { name: /^AbstractPlugin#sendMessageImpl/ }).first()).toBeVisible();
  await expect(path.getByRole("button", { name: /^HttpSender#sendAndReceive/ }).first()).toBeVisible();
  const sites = page.getByRole("list", { name: "Where each step happens" });
  expect(await sites.getByRole("listitem").count()).toBeGreaterThanOrEqual(10);
  await expect(sites.getByRole("listitem").first()).toContainText(/calls .*\(call at AbstractPlugin\.java:\d+\)/);
  await expect(sites.getByRole("link").first()).toHaveAttribute("href", /github\.com\/zaproxy\/zaproxy\/blob\/[0-9a-f]{40}\/.*AbstractPlugin\.java#L\d+/);
  await page.getByRole("button", { name: "Clear the path" }).click();
  await expect(page).not.toHaveURL(/to=|via=/);
  await page.goto("code?sel=symbol:zaproxy:org.parosproxy.paros.core.proxy.ProxyThread");
  await page.getByRole("searchbox", { name: "Path to:" }).fill("ProxyListener");
  await page.getByRole("list", { name: "Path targets" }).getByRole("button", { name: /^ProxyListener/ }).first().click();
  await expect(page.getByRole("status")).toContainText(/step/);
  await page.goto("code?sel=module:zap-extensions:addOns/commonlib&mode=focus");
  const focus = page.getByRole("group", { name: /Focus diagram for commonlib/ });
  const before = await focus.getByRole("button").count();
  await focus.getByRole("button", { name: "Show what depends on ascanrules", exact: true }).click();      // expand one neighbour a step further out
  await expect(page).toHaveURL(/exp=/);
  expect(await focus.getByRole("button").count()).toBeGreaterThan(before);
});

test("code explorer: the Type flow layer links types by what methods accept, return, and hold", async ({ page }) => {
  await page.goto("code?sel=symbol:zaproxy:org.parosproxy.paros.network.HttpMessage&layers=typeflow");
  await expect(page.getByRole("checkbox", { name: "Type flow" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Calls" })).not.toBeChecked();
  const inc = page.getByRole("region", { name: "Depended on by" });
  await expect(inc.getByRole("heading")).toContainText(/\(\d+\)/);
  await expect(inc.getByRole("button").first()).toContainText(/accepts \d+/);          // types whose methods take an HttpMessage
  await page.goto("code?sel=symbol:zaproxy:org.parosproxy.paros.network.HttpMessage&layers=");
  await expect(page.getByRole("region", { name: "Depended on by" }).getByText("None with these layers.")).toBeVisible();
});

test("code explorer: the Findings view lists cycles, central modules and modules mostly owned by one person", async ({ page }) => {
  await page.goto("code?view=findings");
  await expect(page.getByRole("heading", { name: "Dependency cycles between add-ons" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Most depended on" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Only optionally depended on" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Only optional dependencies" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mostly one person" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Files nothing refers to" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hotspots" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Files that depend on each other" })).toBeVisible();
  await expect(page.locator('section:has(> h2:text-is("Hotspots"))').getByRole("link").first()).toHaveAttribute("href", /\/code\?sel=file/);
  const loose = page.locator('section:has(> h2:text-is("Files nothing refers to"))').locator("summary").first();
  await expect(loose).toContainText(/\d+ of \d+ files/);
  await loose.click();                                                                    // a module opens to its files, each linking to the file page
  await expect(page.locator('section:has(> h2:text-is("Files nothing refers to"))').locator("details[open] a").first()).toHaveAttribute("href", /\/file\?repo=/);
  await expect(page.getByRole("list").filter({ has: page.getByRole("link", { name: /commonlib/ }) }).first()).toBeVisible();
  await page.getByRole("link", { name: /commonlib/ }).first().click();
  await expect(page).toHaveURL(/\/graph\?.*sel=/);
  await noError(page);
});

test("graph: selecting a node on the canvas keeps the Colour by choice", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await page.getByLabel("Colour by").selectOption("language");
  await expect(page).toHaveURL(/colour=language/);
  const box = (await page.locator("canvas").first().boundingBox())!;
  // The layout moves with the data, so hover until the pointer is over a node, then click once: Sigma reads quick
  // successive clicks as double clicks, which zoom and select nothing.
  const overNode = () => page.locator('[style*="cursor: pointer"] canvas').count().then(n => n > 0);
  let found = false;
  for (let y = 0.2; y < 0.8 && !found; y += 0.025)
    for (let x = 0.2; x < 0.8 && !found; x += 0.025) {
      await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
      await page.waitForTimeout(20);
      found = await overNode();
    }
  expect(found, "a node under the pointer").toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page).toHaveURL(/sel=/);
  await expect(page).toHaveURL(/colour=language/);
  await expect(page.getByLabel("Colour by")).toHaveValue("language");
});

test("optional dependencies: listed on the add-on page, a separate edge type in the Graph, and counted only when it is on", async ({ page }) => {
  await page.goto("addon/addon%3Aascanrules");
  await expect(page.getByRole("heading", { name: /^Optionally uses \(1\)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "custompayloads" }).first()).toBeVisible();
  await page.goto("graph");
  await page.waitForSelector("canvas");
  const opt = page.getByRole("checkbox", { name: "OPTIONAL_DEPENDS_ON", exact: true });
  await expect(opt).not.toBeChecked();                      // off in All links
  await page.getByRole("radio", { name: "Add-on dependencies" }).click();
  await expect(opt).toBeChecked();                       // on in the dependencies view
  await opt.click();
  await expect(opt).not.toBeChecked();
  await noError(page);
});

test("graph: a guided tour steps through views and the steps are in the URL", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await openTours(page); await page.getByRole("button", { name: "Optional dependencies" }).click();
  await expect(page).toHaveURL(/tour=optional/);
  await expect(page).toHaveURL(/colour=kind/);
  await expect(page.getByText(/step 1 of 3/)).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/step=1/);
  await expect(page).toHaveURL(/sel=module:zap-extensions:addOns\/ascanrules/);
  await expect(page.getByText(/step 2 of 3/)).toBeVisible();
  await page.reload();
  await page.waitForSelector("canvas");
  await expect(page.getByText(/step 2 of 3/)).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByText(/step 1 of 3/)).toBeVisible();
  await page.getByRole("button", { name: "End tour" }).click();
  await openTours(page); await expect(page.getByRole("button", { name: "How add-ons depend on each other" })).toBeVisible();
  await openTours(page); await page.getByRole("button", { name: "Optional dependencies" }).click();
  await expect(page.getByText(/step 1 of 3/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText(/step 1 of 3/)).toHaveCount(0);
  await expect(page).not.toHaveURL(/tour=/);
  await noError(page);
});

test("graph: ending a tour restores the page as it was before the tour", async ({ page }) => {
  await page.goto("graph?colour=churn&lang=Java");
  await page.waitForSelector("canvas");
  await openTours(page); await page.getByRole("button", { name: "Optional dependencies" }).click();
  await expect(page).toHaveURL(/colour=kind/);
  await expect(page).not.toHaveURL(/lang=Java/);
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/step=1/);                  // the tour has settled on its second step, so the key handler is in place
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/colour=churn/);
  await expect(page).toHaveURL(/lang=Java/);
  await expect(page).not.toHaveURL(/tour=|view=deps/);
  await noError(page);
});

test("graph: Esc closes the search pop-up first and leaves the tour running", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await openTours(page); await page.getByRole("button", { name: "Optional dependencies" }).click();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Search" })).toHaveCount(0);
  await expect(page.getByText(/step 1 of 3/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText(/step 1 of 3/)).toHaveCount(0);
});

test("graph: a trail of captured views, with notes and dates, is in the URL and can be walked through", async ({ page }) => {
  const common = "module:zap-extensions:addOns/commonlib", asc = "module:zap-extensions:addOns/ascanrules";
  await page.goto("graph?colour=churn&sel=" + encodeURIComponent(common));
  await page.waitForSelector("canvas");
  await page.getByRole("button", { name: "Add to trail" }).click();
  await page.getByLabel("Note for step 1").fill("The shared base");
  await expect(page.getByText("Your trail (1 of 10 steps)")).toBeVisible();
  const trail = new URL(page.url()).searchParams.get("trail")!;
  await expect(trail).toContain("colour=churn");
  await page.goto("graph?asof=2024-01&sel=" + encodeURIComponent(asc) + "&trail=" + encodeURIComponent(trail));
  await page.waitForSelector("canvas");
  await page.getByRole("button", { name: "Add to trail" }).click();
  await expect(page).toHaveURL(/trail=.*asof%3D2024-01/);
  await page.getByLabel("Note for step 2").fill("Uses it, with optional extras");
  await page.getByRole("button", { name: "Move step 2 up" }).click();
  await page.getByRole("button", { name: "Walk through" }).click();
  await expect(page.getByText(/Your trail · step 1 of 2/)).toBeVisible();
  await expect(page).toHaveURL(/asof=2024-01/);
  await expect(page.getByText("Uses it, with optional extras")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("The shared base")).toBeVisible();
  await expect(page).toHaveURL(/colour=churn/);
  await expect(page).not.toHaveURL(/asof=/);
  await page.getByRole("button", { name: "End tour" }).click();
  await expect(page.getByLabel("Note for step 2")).toHaveValue("The shared base");
  await page.getByRole("button", { name: "Remove step 2" }).click();
  await expect(page.getByText("Your trail (1 of 10 steps)")).toBeVisible();
  await page.getByRole("button", { name: "Clear trail" }).click();
  await expect(page.getByRole("region", { name: "Your trail" })).toHaveCount(0);
  await noError(page);
});

test("graph: Add this view to my trail appears only once the view has something to capture", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await expect(page.getByRole("button", { name: "Add this view to my trail" })).toHaveCount(0);
  await page.getByLabel("Colour by").selectOption("churn");
  await openTours(page);
  await expect(page.getByRole("button", { name: "Add this view to my trail" })).toBeVisible();
});

test("graph: a built-in tour can be copied into the trail and edited", async ({ page }) => {
  await page.goto("graph");
  await page.waitForSelector("canvas");
  await openTours(page); await page.getByRole("button", { name: "Optional dependencies" }).click();
  await page.getByRole("button", { name: "Edit a copy" }).click();
  await expect(page.getByText("Your trail (3 of 10 steps)")).toBeVisible();
  await expect(page).not.toHaveURL(/tour=/);
  await expect(page.getByLabel("Note for step 1")).toHaveValue(/Colour by how it is depended on/);
  await noError(page);
});

test("contributor mode: /kingthorin is a profile, links keep the name, and Exit leaves", async ({ page }) => {
  await page.goto("kingthorin");
  await expect(page.getByRole("heading", { level: 1, name: /kingthorin/ })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Showing only the work of" })).toBeVisible();
  await expect(page.getByText("Most changed modules")).toBeVisible();
  await page.getByRole("link", { name: "Graph", exact: true }).first().click();
  await expect(page).toHaveURL(/\/kingthorin\/graph/);
  await page.waitForSelector("canvas");
  await expect(page.getByText(/modules with commits by kingthorin/)).toBeVisible();
  await expect(page.getByLabel("Name or username")).toBeDisabled();
  await page.getByRole("link", { name: "Exit contributor mode" }).click();
  await expect(page).toHaveURL(/\/graph/);
  await expect(page).not.toHaveURL(/kingthorin/);
  await noError(page);
});

test("contributor mode: header links open pages on the person's active period", async ({ page }) => {
  await page.goto("kingthorin");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  for (const name of ["Graph", "Timeline", "History", "Releases"]) {
    await expect(nav.getByRole("link", { name })).toHaveAttribute("href", /\/kingthorin\/[a-z]+\?.*from=\d{4}-\d{2}/);
  }
  await expect(nav.getByRole("link", { name: "History" })).toHaveAttribute("href", /repo=/);
});

test("contributor mode: Stories lists only stories citing their commits, and the profile has a card", async ({ page }) => {
  await page.goto("kingthorin");
  await expect(page.getByText("Stories citing their commits")).toBeVisible();
  await expect(page.locator("a[href*='/kingthorin/stories/']").first()).toBeVisible();
  await page.goto("kingthorin/stories");
  await expect(page.getByText(/Contributor mode: Only stories that cite commits by kingthorin/)).toBeVisible();
  const cards = page.locator("a[href*='/stories/']");
  await expect(cards.first()).toBeVisible();
  const scoped = await cards.count();
  await page.goto("stories");
  await expect(cards.nth(scoped)).toBeVisible();                                // the unscoped list has more cards
});

test("timeline: core team members with commits link to contributor mode", async ({ page }) => {
  await page.goto("timeline");
  await page.getByText("Table: core team from the credits page").click();
  const table = page.getByRole("table", { name: "Core team members and the periods they were listed" });
  const link = table.getByRole("link", { name: "Simon Bennetts" });
  await expect(link).toBeVisible();
  await expect(table.getByRole("link", { name: "Axel Neumann" })).toBeVisible();   // credited under another name in git: a curated alias links them
  await expect(table.getByRole("link", { name: "Kevin Wall" })).toHaveCount(0);    // aliased, but no commits yet under any of their names
  await expect(table.getByRole("link", { name: "Raul Siles" })).toHaveCount(0);    // credited, but no commits under that name
  await link.click();
  await expect(page.getByRole("status")).toContainText("Showing only the work of");
});

test("timeline: #core_team and #<repository> anchors scroll to that part of the chart", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  for (const id of ["core_team", "zaproxy", "stories"]) {
    await page.goto(`timeline#${id}`);
    await expect(page.locator(`svg [id="${id}"]`)).toBeAttached();
    await expect.poll(async () => page.locator(`svg [id="${id}"]`).evaluate(el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; })).toBe(true);
  }
});

test("contributor mode: History lists only their commits; an unknown name is not found", async ({ page }) => {
  await page.goto("kingthorin/history");
  await expect(page.getByRole("combobox").first()).toBeVisible();
  await expect(page.getByLabel(/author/i)).toHaveCount(0);
  await page.goto("no-such-person-xyz");
  await expect(page.getByText(/not found/i).first()).toBeVisible();
});

test("overview: the contributor mode box opens a person's profile and rejects an unknown name", async ({ page }) => {
  await page.goto("");
  await page.getByLabel("Contributor mode").fill("no-such-person-xyz");
  await page.getByRole("button", { name: "View their work" }).click();
  await expect(page.getByRole("alert")).toContainText("No contributor found");
  await page.getByLabel("Contributor mode").fill("kingthorin");
  await page.getByRole("button", { name: "View their work" }).click();
  await expect(page).toHaveURL(/\/kingthorin$/);
  await expect(page.getByText("Most changed modules")).toBeVisible();
});

test("profile chart: tooltip, click opens a six-month Timeline, Shift+drag selects a range", async ({ page }) => {
  await page.goto("kingthorin");
  const chart = page.getByRole("img", { name: /Module changes per month/ });
  await chart.scrollIntoViewIfNeeded();
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await expect(page.getByText(/by everyone/)).toBeVisible();
  await page.keyboard.down("Shift");
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);        // outside the selection: clears it, stays here
  await expect(page).toHaveURL(/\/kingthorin$/);
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);        // now a plain click: six months
  await expect(page).toHaveURL(/\/kingthorin\/timeline\?from=\d{4}-\d{2}&to=\d{4}-\d{2}/);
  await expect(page.getByRole("heading", { name: /Timeline/i }).first()).toBeVisible();
});

test("code explorer: the panel buttons hide and show the tree and details columns", async ({ page }) => {
  await page.goto("code?sel=module:zap-extensions:addOns/commonlib");
  await expect(page.getByRole("navigation", { name: "Code tree" })).toBeVisible();
  await page.getByRole("button", { name: "Hide code tree" }).click();
  await expect(page.getByRole("navigation", { name: "Code tree" })).toHaveCount(0);
  await expect(page).toHaveURL(/tree=0/);
  await page.getByRole("button", { name: "Hide details" }).click();
  await expect(page.getByRole("complementary", { name: "Details" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show code tree" }).click();
  await expect(page.getByRole("navigation", { name: "Code tree" })).toBeVisible();
});


test("code explorer tracing: a path can follow a call to the method that overrides it", async ({ page }) => {
  await page.goto("code");
  await page.getByRole("button", { name: /^Named flow:/ }).click();
  await page.getByRole("button", { name: /^Scanning/ }).click();
  await page.getByRole("button", { name: "An active scan rule runs, sends requests, and raises an alert", exact: true }).click();
  const sites = page.getByRole("list", { name: "Where each step happens" });
  await expect(sites.getByRole("listitem").nth(0)).toContainText("AbstractPlugin#run() calls Plugin#scan()");
  await expect(sites.getByRole("listitem").nth(1)).toContainText(/^Plugin#scan\(\) is overridden by \w+#scan\(\)/);   // the first of the shortest paths; another rule that overrides scan() can come first
});

test("code explorer tracing: a flow with waypoints and branches draws every part", async ({ page }) => {
  await page.goto("code");
  await page.getByRole("button", { name: /^Named flow:/ }).click();
  await page.getByRole("button", { name: /^Authentication/ }).click();
  await page.getByRole("button", { name: "Browser Based Authentication logs a user in", exact: true }).click();
  await expect(page).toHaveURL(/alt=/);
  await expect(page.getByRole("status")).toContainText(/with 2 branches/);
  const path = page.getByRole("group", { name: /Path diagram for User#authenticate/ });
  for (const m of [/^BrowserBasedAuthenticationMethod#authenticateImpl/, /^AuthUtils#fillPassword/, /^ExtensionSelenium#getWebDriver/, /^AuthenticationHelper#notifyOutputAuthSuccessful/])
    await expect(path.getByRole("button", { name: m })).toBeVisible();
});

test("code explorer tracing: a box with no path onward is only marked, the diagram stays", async ({ page }) => {
  await page.goto("code");
  await page.getByRole("button", { name: /^Named flow:/ }).click();
  await page.getByRole("button", { name: /^Scanning/ }).click();
  await page.getByRole("button", { name: "Passive scanning runs the scan rules", exact: true }).click();
  const path = page.getByRole("group", { name: /Path diagram for ExtensionPassiveScan2/ });
  const end = path.getByRole("button", { name: /^PluginPassiveScanner/ });
  await end.click();
  await expect(page).toHaveURL(/to=/);
  await expect(path).toBeVisible();
  await expect(end).toBeVisible();
});

test("an add-on page grades its structure and shows the inputs and rules", async ({ page }) => {
  await page.goto("addon/addon:ascanrules");
  const grade = page.getByRole("region", { name: "Structure grade" });
  await expect(grade.getByTestId("grade")).toHaveText(/^[A-E]$/);
  for (const label of ["Circular dependencies", "Coupling", "Possibly dead code (candidates)"]) await expect(grade.getByRole("term").filter({ hasText: label })).toBeVisible();
  await expect(grade.getByText(/\d+ of \d+ files/).first()).toBeVisible();
  await grade.getByText("How this is graded").click();
  await expect(grade.getByRole("row")).toHaveCount(4);
  await expect(grade.getByText(/Small add-ons: under 5 files/)).toBeVisible();
  await grade.getByText(/Files nothing refers to \(\d+\)|Files in a cycle \(\d+\)/).first().click();
  await expect(grade.locator("details[open] ul.font-mono a").first()).toHaveAttribute("href", /code\?sel=file:zap-extensions:/);
});

test("a small add-on gets numbers but no grade, also in contributor mode", async ({ page }) => {
  await page.goto("kingthorin/addon/addon:beanshell");
  const grade = page.getByRole("region", { name: "Structure grade" });
  await expect(grade.getByText(/No grade: with \d+ files? \(fewer than 5\)/)).toBeVisible();
  await expect(grade.getByTestId("grade")).toHaveCount(0);
  await expect(grade.getByText("Contributor mode:")).toBeVisible();
});

/** The explorer keeps the pull request box behind a button, so the diagram stays in view. */
const overlay = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /^Overlay/ }).click();

test("code explorer: a pull request marks the files, types and members it changes, found by text not line number", async ({ page }) => {
  const file = "addOns/commonlib/src/main/java/org/zaproxy/addon/commonlib/ExtensionCommonlib.java";
  // A stand-in for the analysed file: the line "changed here" sits where getDescription() is.
  const symbols: { file: string; signature: string; start_line: number }[] = (await (await page.request.get("data/symbols/zap-extensions/addOns__commonlib__src__main.jsonl")).text())
    .trim().split("\n").map(l => JSON.parse(l)).filter(s => s.file.endsWith(file));
  const method = symbols.find(s => s.signature.includes("getDescription"))!;
  const source = Array.from({ length: method.start_line + 40 }, (_, i) => (i + 1 === method.start_line ? "changed here" : `line ${i + 1}`)).join("\n");
  await page.route("https://raw.githubusercontent.com/**", r => r.fulfill({ contentType: "text/plain", body: source }));
  await page.route("https://api.github.com/repos/**", r => r.request().url().includes("/files")
    ? r.fulfill({ json: [{ filename: file, status: "modified", changes: 2, patch: "@@ -3,1 +3,1 @@\n-changed here\n+changed now" }] })
    : r.fulfill({ json: { title: "A test change", state: "open", user: { login: "someone" }, head: { sha: "abc" }, html_url: "https://github.com/zaproxy/zap-extensions/pull/1" } }));
  await page.goto(`code?sel=file:zap-extensions:${file}&pr=zaproxy/zap-extensions/1`);
  await overlay(page);
  await expect(page.getByRole("region", { name: "What the pull request touches" })).toContainText(/1 file, and [1-9]\d* types and members/);
  const tagged = page.locator(".code-canvas .cc-node").filter({ has: page.locator(".cc-pr") });
  await expect(tagged).toContainText("ExtensionCommonlib");
  await tagged.click();                                                        // the class opens to its members
  await expect(tagged.filter({ hasText: "getDescription" })).toHaveCount(1);
  await expect(tagged).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Code tree" }).locator(".pr-tag").first()).toBeVisible();
});

test("code explorer: a pull request on a repository Atlas does not analyse shows its own files and only the ZAP modules its changes use", async ({ page }) => {
  const dir = "src/main/java/org/zaproxy/zap/extension/neonmarker";
  const panel = `${dir}/NeonmarkerPanel.java`, dao = `${dir}/NeonmarkerDao.java`;
  const panelSource = "import org.zaproxy.zap.extension.spider.SpiderParam;\nimport org.parosproxy.paros.model.Model;\nclass NeonmarkerPanel { Model model; SpiderParam p; NeonmarkerDao dao; }";
  const daoSource = "import org.zaproxy.zap.extension.spider.SpiderParam;\nclass NeonmarkerDao { SpiderParam p; NeonmarkerPanel owner; }";   // the last is on no changed line
  await page.route("https://raw.githubusercontent.com/**", r => r.fulfill({ contentType: "text/plain", body: r.request().url().endsWith("Panel.java") ? panelSource : daoSource }));
  await page.route("https://api.github.com/repos/**", r => r.request().url().includes("/files")
    ? r.fulfill({ json: [
      { filename: panel, status: "modified", changes: 1, patch: "@@ -3,1 +3,1 @@\n-class NeonmarkerPanel {}\n+class NeonmarkerPanel { Model model; NeonmarkerDao dao; }" },
      { filename: dao, status: "added", changes: 2, patch: "@@ -0,0 +1,2 @@\n+import java.util.List;\n+class NeonmarkerDao {}" },
      { filename: "CHANGELOG.md", status: "modified", changes: 1, patch: "@@ -1 +1 @@\n-a\n+b" }] })
    : r.request().url().includes("/git/trees") ? r.fulfill({ json: { tree: [] } })
    : r.fulfill({ json: { title: "Persist rules", state: "open", user: { login: "someone" }, head: { sha: "abc" }, html_url: "https://github.com/kingthorin/neonmarker/pull/74" } }));
  await page.goto("code?pr=kingthorin/neonmarker/74");
  await overlay(page);
  const region = page.getByRole("region", { name: "What the pull request touches" });
  // With nothing selected it opens on the package its Java files share, every box drawn.
  const boxes = page.locator(".code-canvas .cc-node");
  await expect(page).toHaveURL(/sel=pkg:neonmarker:neonmarker:org\.zaproxy\.zap\.extension\.neonmarker.*all=1|all=1.*sel=pkg:neonmarker/);
  await expect(boxes.filter({ hasText: "NeonmarkerDao.java" })).toHaveCount(1);
  await expect(boxes.filter({ hasText: "NeonmarkerPanel.java" })).toHaveCount(1);
  // SpiderParam is imported but no changed line names it, so only Model's module is listed.
  await expect(region.getByRole("list", { name: "ZAP modules used" }).getByRole("button")).toHaveText(["zap"]);
  await region.getByRole("button", { name: "neonmarker", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Code tree" }).getByRole("button", { name: /^neonmarker\s*PR/ }).first()).toBeVisible();
  await page.goto(`code?sel=file:neonmarker:${panel}&pr=kingthorin/neonmarker/74`);
  await overlay(page);
  await expect(page.getByRole("list", { name: "ZAP types used" }).getByRole("button")).toHaveText(["Model"]);
  const out = page.getByRole("region", { name: "Depends on" });
  await expect(out).toContainText("Model.java");
  await expect(out).toContainText("NeonmarkerDao.java");
  await expect(out).not.toContainText("SpiderParam");
  await expect(page.getByRole("region", { name: "Depended on by" })).toContainText("NeonmarkerDao.java");
});

test("code explorer: a pull request entered on a page opens its temporary repository, listing packages when there are several", async ({ page }) => {
  await page.route("https://raw.githubusercontent.com/**", r => r.fulfill({ contentType: "text/plain", body: "class A {}" }));
  await page.route("https://api.github.com/repos/**", r => r.request().url().includes("/files")
    ? r.fulfill({ json: ["app/core/A.java", "app/ui/B.java"].map(p => ({ filename: `src/main/java/${p}`, status: "added", changes: 1, patch: "@@ -0,0 +1 @@\n+class X {}" })) })
    : r.request().url().includes("/git/trees") ? r.fulfill({ json: { tree: [] } })
    : r.fulfill({ json: { title: "Two packages", state: "open", user: { login: "someone" }, head: { sha: "abc" }, html_url: "https://github.com/someone/thing/pull/2" } }));
  await page.goto("code?sel=repo:zest");
  await overlay(page);
  await page.getByLabel("Address").fill("someone/thing#2");
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(page).toHaveURL(/sel=module:thing:thing/);
  const panel = page.getByRole("group", { name: "Pull request or repository" });
  await panel.getByRole("region", { name: "What the pull request touches" }).click();
  await expect(panel).toBeVisible();                                            // a press inside keeps it open
  await page.getByRole("heading", { level: 1 }).click();                        // one anywhere else closes it
  await expect(panel).toBeHidden();
  const boxes = page.locator(".code-canvas .cc-node");
  await expect(boxes).toHaveCount(2);
  await boxes.filter({ hasText: "ui" }).click();
  await expect(page).toHaveURL(/sel=pkg:thing:thing:app\.ui/);
});

test("contributor mode: a pull request says whether it is this person's, and lists the files they know in someone else's", async ({ page }) => {
  const people: { display: string; names: string[] }[] = (await (await page.request.get("data/contributor_aliases.json")).json()).people;
  const names = new Set(people.filter(p => [p.display, ...p.names].includes("kingthorin")).flatMap(p => [p.display, ...p.names]).concat("kingthorin"));
  const authors: Record<string, [string, number][]> = (await (await page.request.get("data/file_authors.json")).json())["zap-extensions"];
  const file = Object.keys(authors).find(p => p.endsWith(".java") && authors[p].some(([who]) => names.has(who)))!;
  let writer = { login: "kingthorin", name: "kingthorin" };
  await page.route("https://raw.githubusercontent.com/**", r => r.fulfill({ contentType: "text/plain", body: "" }));
  await page.route("https://api.github.com/repos/**", r => {
    const url = r.request().url();
    if (url.includes("/commits")) return r.fulfill({ json: [{ author: { login: writer.login }, commit: { author: { name: writer.name, date: "2026-01-01T00:00:00Z" } } }] });
    if (url.includes("/files")) return r.fulfill({ json: [{ filename: file, status: "modified", changes: 1, patch: "@@ -1 +1 @@\n-a\n+b" }] });
    const n = url.split("/").pop();
    return r.fulfill({ json: { title: "A change", state: "open", user: { login: writer.login }, head: { sha: `abc${n}` }, html_url: url } });
  });
  const region = page.getByRole("region", { name: "What the pull request touches" });
  await page.goto("kingthorin/code?pr=zaproxy/zap-extensions/1");
  await overlay(page);
  await expect(region).toContainText(/This is kingthorin[^.]*'s pull request\./);
  writer = { login: "someone", name: "Some One" };
  await page.goto("kingthorin/code?pr=zaproxy/zap-extensions/2");
  await overlay(page);
  await expect(region).toContainText(/Written by Some One, not kingthorin/);
  await expect(region.getByRole("list", { name: /^Files kingthorin.* knows$/ }).getByRole("link")).toHaveText([file.split("/").pop()!]);
});

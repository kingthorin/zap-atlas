# ZAP Atlas plan and status

The original brief is the agent handoff (milestones M0 to M6 and a definition of
done). This file tracks where the project stands against it, where it deliberately
differs, and what is planned next. Update it with each change that moves an item.

## Deviations from the handoff

| Handoff | What we did | Why |
|---|---|---|
| Publish a generated site to a `gh-pages` branch | Deploy a GitHub Pages artifact | `files.jsonl` exceeded GitHub's 100 MB file limit; Pages artifacts have no per-file limit. Decided with the maintainer. |
| Data chunked by repository, module and time | Commits and file changes by repo and year; symbols and relationships by module (modules over 3 MB split by directory); small chunks flat | Done: largest data file is about 3 MB. |
| Three source repositories | Six: `zap-hud`, `zest` and `browser-extension` are added | The HUD lives in its own repository. It is a single-project Gradle repo, so its `src` directory is its one module. `zest` is the same shape with a Groovy `build.gradle`, so it also has one `src` module (Java is parsed; its tags are Zest releases). `browser-extension` is TypeScript, which the generator does not parse: it has history, languages and releases (`v0.3.0` Browser Extension, `rec-v0.3.0` Browser Recorder) but no modules or code graph. |
| Stories are curated | Curated JSON, status `draft` or `reviewed`; drafts are labelled | Only maintainer-reviewed stories should read as authoritative. |

## Milestones

| | Status | Notes |
|---|---|---|
| M0 Reconnaissance | Done | Layout, history volume, Gradle and help locations are reflected in the generator and README. |
| M1 Static foundation | Done | Schema, CLI, validator, frontend shell, Pages deployment, CI with tests and browser smoke tests. |
| M2 Git history | Done | Full DAG, refs, tags, file changes, renames, year shards, timeline-ready data. |
| M3 Code intelligence | Mostly done | Types, members, annotations, imports, inheritance, calls resolved by declared type and arity (including supertypes and static imports), `USES_API`. Chained calls are followed through declared return types (done: CALLS edges up from 95,946 to 111,957 on the same sources, receivers that could not be typed down from 62,791 to 13,392). Open: overload resolution beyond arity, generics, `var`, lambda parameters, wildcard imports, Javadoc `@deprecated`. |
| M4 Ecosystem | Mostly done | Modules, add-ons, dependencies, help pages, help link graph, per-page history, languages. Open: JavaHelp navigation (`toc.xml`, `index.xml`, `map.jhm`), core API links. |
| M5 Historical analysis | Not started | Symbol events, snapshots, `MODIFIED_BY`, `INTRODUCED_BY`, `PART_OF`, automated milestone suggestions. Current structure only today. |
| M6 Polish | Mostly done | Search, stories, README, smoke tests, Apache 2.0 licence, per-module shards and a first accessibility pass (axe in both themes, phone width) are done. Open: keyboard-only and screen reader testing. Licence headers in source files: unnecessary at this time. |

## Definition of done: open items

- Entities `Revision`, `Package` and `Milestone`; file entities for every tracked file, not only changed ones.
- Repository landscape (repo, module, package, file hierarchy with size and activity).
- Source explorer file page with file history.
- Architecture graph with drill-down: done as the Graph page (modules, expandable into types, files and directories) and the Source page's module links.
- Validation: done in `atlas/integrity.py` (manifest hashes and sizes, unlisted files, schema version and required fields, pinned 40-character SHAs and revision references, relative paths, shard indexes against shard files, story text artefacts). Open: stricter per-field types, and checking quoted text against CHANGELOGs and source files (only commit subjects can be checked from the dataset, and that is a warning).
- `atlas inspect` is done (`--entity <id>`, `--dataset`, `--limit`: the row, its edges by type and evidence, the shard it came from, add-on dependencies and releases, module languages and links, and citing stories; a bare name means an add-on). `atlas history --repository <name>` is done too: commits by year, releases, busiest months and top contributors, with `--year`, `--since` and `--path` (file history).
- Accessibility audit: first pass done. axe (WCAG 2.1 A and AA) passes on 15 pages in both themes, and no page scrolls sideways at 390 px (both run in `e2e/audit.spec.ts`). Not covered: a keyboard-only walkthrough, screen reader testing, and a contrast check of the graph canvas labels in dark mode (they now have an outline in the page colour, but it has not been measured).
- Licence file and attribution notices for the Atlas repository: done. `LICENSE` is Apache 2.0, and the README says the logo artwork and the upstream-derived data keep their own licences. No copyright holder or per-file headers yet.
- Performance: symbols and relationships are sharded per module (done); the module graph is `module_graph.json` (about 40 KB). Remaining: the shard index for zap-extensions is 5 MB raw (0.5 MB gzipped).
- Least privilege: the analyze job no longer overrides to `contents: write` (done, CI passed without it).

## Interactive resources (built)

1. **Zoomable timeline** (done: `timeline.json` monthly commits and active authors per repo, weekly bars from the year shards when zoomed in, hover tooltips, core and HUD release lines, story markers, a strip of add-on releases under each lane that opens the Releases page for that repository and period, table alternative; line counts are in: Lines added and Lines deleted per month or week, from each commit's totals; a Focus selector shows one module's own monthly activity (commits, authors, lines) with only that add-on's releases, on current paths so moved files keep their history, with no weekly detail; a Core team lane built from the history of the help credits page (each person is listed from the first version of the page that names them until the first later one that does not; names only, rows with email addresses are skipped, aliases are merged), and story diamonds coloured by group, which marks the student projects and are packed into rows by screen position so none sits on another; repository checkboxes (kept in the URL as `?hide=`); and a Select range toggle (or Shift+drag) that zooms to the dragged range. The Focus selector also offers directories (to depth 4, at least 50 commits) and languages, monthly only and without the add-on release strip (`timeline_sections.json`). The Hall of Fame list itself is not in the data, only the projects that have stories). Original design: four repositories stacked. A small precomputed
   monthly aggregate (commits, lines added and removed, active contributors) per repo
   and module or add-on; zooming below a month loads the per-year commit shards.
   Sub-section selector (repo, add-on, language, path prefix). Overlays: release tags,
   story milestones, Hall of Fame projects, core-team changes. Stories can link to a
   range or module.
2. **Weighted graph explorer (GitNexus-style)** (done: module-level graph from `module_graph.json` with Sigma.js, Graphology and ForceAtlas2, edge-type filters, neighbour table and module picker; module expansion into its 40 most connected types, a year slider, recency colouring, size by commits or lines changed, and an evidence filter are done; a module can also be expanded into its 40 most connected files with their directories; activity follows renames, so moved files and modules keep their earlier history; a tree beside the graph lists the modules and the files, directories or types of expanded ones and works by keyboard; a language filter (modules where the language is at least 20% of their lines), colour by main language, a repository filter and a find box are done; help pages are shown as files of a module expanded into files, linked by REFERENCES (the 20 most linked, added to the 40 source files; other non-Java files have no relationships and are not shown); open: a sunburst view). A force-directed knowledge graph of
   all four repositories together, rendered with WebGL (Sigma.js and Graphology, both
   MIT; GitNexus itself is PolyForm Noncommercial, so we take the idea, not its code).
   - Nodes: repositories, modules and add-ons, directories, files, types, and
     optionally methods. Size by lines, commits (churn) or relationship count; colour
     by repository or language, with a recency mode.
   - Edges: the relationships we already have (`CALLS`, `IMPORTS`, `EXTENDS`,
     `IMPLEMENTS`, `USES_API`, `DEPENDS_ON`, `REFERENCES`, `DOCUMENTS`), styled by type
     and by evidence level (resolved, inferred, syntactic), filterable.
   - Scale: 511,000 entities will not fit on screen, so start at module level (about 130
     modules, edges aggregated from calls, imports, `USES_API` and `DEPENDS_ON`) and
     expand a module into its files and types on click; aggregate small clusters and
     keep a level-of-detail cap per view.
   - Interaction: click to inspect and open the symbol, module or help page; neighbour
     highlight; search; filter by repo, language, relationship type and evidence; a
     file tree beside it; a year slider that fades nodes by first and last activity.
   - Accessibility: a keyboard-navigable list and a table of the selected node's
     neighbours alongside the canvas.
   - Data: a per-module aggregate edge file and per-module node files, so a view loads
     only what it shows (this also motivates per-module shards).
   A hierarchical sunburst stays an optional second view of the same data. The Graph page also has the sweep through time (below).
3. **Add-on dependency network**: done as the Graph page's "Add-on dependencies" view (only `DEPENDS_ON` edges, drawn as arrows from an add-on to what it depends on, modules with no dependency edge dropped, size by how many add-ons depend on a module); the Source page's dependency table links to it. The **core-team swimlane** is done, on the timeline.

Built with D3 modules for scales, zoom, brush and hierarchy, rendered as SVG by React
(canvas past about 5,000 shapes).

## Ideas agreed with the maintainer (all four done)

1. **Timeline: repository checkboxes.** Show or hide each repository's lane; at least one stays visible; the choice is in the URL as `?hide=`.
2. **Timeline: select a range to zoom.** Shift+drag selects a range, and the Select range toggle next to the zoom buttons makes a plain drag select instead of pan (it works by touch). A translucent band shows the range; releasing zooms to it.
3. **Full-width mode.** A bold button with an icon above the page content (not in the header, so the navigation does not jump), shown from 1352 px wide on Graph, Timeline, Source, Releases and History; remembered in the browser. Stories and help pages stay narrow for reading.
- **Contributor mode** (done: `/<name>`, for example `/kingthorin`, scopes the whole site to one person. The router's base path includes the name, so every link keeps it, and a banner has Exit contributor mode. Names resolve through the alias list, then any git author name; page names are reserved. The Overview becomes a profile (changes by month, by repository, most changed modules, latest commits, ZAP release windows they are a top contributor to). Graph fades modules they never changed and the sweep shows only them (its name box is fixed); History lists only their commits; Timeline shows their module changes per repository and month (lines are not known per person, so they read 0). Stories lists only stories that cite their commits (each story row has `authors`, git author name to cited commits, merge commits left out, written by the generator). Releases, Search and Source are unscoped. The header links and the profile links open Graph, Timeline, History (on their most-changed repository) and Releases on the person's active period, so the site reads as one experience until Exit. The profile also has a card of the stories citing their commits. A curated person has a profile only when one of their names has commits. The profile chart has the person's changes against everyone's (two scales), year markers, tooltips, click for a six-month Timeline view and Shift+drag to pick a range (the Timeline takes `from` and `to`); Overview has a Contributor mode box. On the Timeline, core team members who have a profile link to it (lane and table); the rest are plain text, because their git author names are email addresses, which the generator redacts on purpose (`[email redacted]`), so they cannot be matched. The Timeline also has anchors `#core_team`, `#stories` and `#<repository>`. Stories default to newest first. Release windows now count only commits a person wrote (merge commits left out) and carry `by`. No new data: it uses `author_modules` and the commit shards.)
4. **Graph: sweep through time.** A Play/Pause control, a month slider (from the first contribution) and speed (0.5x to 4x) under the graph, using `author_modules/<year>.json` (0.6 MB in all). Each month the top 8 people by commits, anyone matching "Always show", and everyone else pooled as "Other" fly in, wait on a ring outside the graph (it zooms out a little on first use to make room), fire pulses inwards at the modules they touched, and leave. A hit module shows its name, and each dot carries its person's name. Pausing keeps the frame. Bots are off unless "Include bots" is ticked. When the card is 820 px wide or more (needs full-width mode) a names column appears beside the graph. The reduced-motion setting turns the animation off and leaves the text summary. A Name mapping box under the controls merges names and sets how a person is shown (one rule per line, `kingthorin, Rick M = kingthorin (Rick M)`, kept in the browser's local storage; the shared list is `contributors/aliases.json`, copied to the dataset as `contributor_aliases.json`, and the box adds to it). The Timeline links to the Graph with a month window, and the sweep plays only inside it.

## Options (not agreed, not started)

Ideas from a Gemini list (written from the project description; it could not open the site), reduced to what is not already built. Order is not priority. "Needs" says what data or work each depends on.

**Graph and code**
- **Focus mode** (done): lock a centre node (`Lock focus` / `Focus` or `F`), expand 1 or 2 hops on demand, and toggle `Hide hubs & syntactic` to hide high-degree utility nodes and syntactic-only edges while inspecting neighbours.
- **Extension-point map** (done): the Extension points tab on the Source page (`source?tab=points`, `&type=` for a type). Types that other modules extend or implement come from `extension_points.json` (resolved links between different modules only). With a module selected the tab lists what it offers and what it builds on; for a chosen type, the add-ons that extend it are grouped by status (release, beta, alpha, none, not an add-on). Test helpers are hidden unless ticked. `/extension-points` redirects there.
- **Sortable tables** (done): every table on the Source page (Symbols, Relationships, Module links, Add-on dependencies, Code and docs) sorts when a column header is clicked: first click largest or A to Z, second reverses, third restores the page's own order. The Add-on dependencies sort dropdown is gone; its headers do the same.
- **Back and Forward** (done): Source and Releases choices are history entries (a Releases pick is `?rel=<tag>`, so it is shareable and Back returns to the timeline strip); the Graph keeps its selected node, pinned focus node and expanded modules in the URL (`?sel=`, `?focus=`, `?exp=`). The other Graph settings are in the URL too (`edges`, `evidence`, `hide`, `size`, `colour`, `lang`, `year`, `find`, `hops`, `hubs`, `reach`, `bots`, `view`), with defaults left out; changing one replaces the entry instead of adding one.
- **Readable URLs** (done): links and the address bar keep `:`, `/` and `,` unescaped in path ids and query values (`idPath`, `qv` and `prettyUrl` in `lib/routes.ts`); the old escaped forms still open.
- **Blast radius** (done): in Focus mode on a module, `Dependents (all levels)` and `Dependencies (all levels)` follow `DEPENDS_ON` one way through every level and fade the rest; the 1 and 2 hop buttons are hidden while one is on.
- **Help-page graph** (done as a list, not a drawing): the Help links tab on the Source page (`source?tab=help`, narrowed by the selected module) lists hubs (most linked to), dead ends, orphans (in neither the table of contents nor the index, and linked from no page) and pages only reachable by links, from `help_links.json` (each page-to-page `REFERENCES` link once, plus the pages `toc.xml` and `index.xml` lead to, resolved through `map.jhm`). Cross-add-on links are not shown because there are none: every resolved help link stays inside its own module (add-on help pages link to their own pages only). Open: links from add-on help into core help, if the resolver learns the merged help paths; a drawn graph. The core help's JavaHelp navigation (toc, index, map) is now read, but not the hierarchy.

**Timeline and history**
- **Spike to graph** (done): clicking a bar on the Timeline opens the Graph with `?from=YYYY-MM&to=YYYY-MM` for the bar's months, and modules with no commits in them are faded (the window banner has Include bots and Clear window). The window covers every repository, not only the lane that was clicked; a repository filter in the URL is open. The bars have no keyboard route; the toolbar's "Open this range in the Graph" link covers that.
- **Core to add-on migration view (stacked areas, languages streamgraph):** impractical with the current data, so not planned. Cumulative lines added minus deleted gives implausible sizes (core Java 1.67 million net lines by 2026, 780 thousand by 2012), because the dataset holds every branch and merge and so counts the same change more than once; all add-ons together reach 7.2 million lines with translations and resources included. Commit counts show activity, not size. A trustworthy chart would need much more curated details, for example yearly counts of files that exist (from first add to delete, following renames) per hand-picked area. The per-file "moved out of core" list stands in for it.
- **Add-on lifecycle** (done, reduced): an "Add-on lifecycle" tab on Releases (`kind=lifecycle`) and a Lifecycle row on each add-on page. Built from release tags only: first and latest release, release count, and a bar from first to latest. Phases: current, dormant (current, no release for two years), retired (a tag with no add-on of that name now and no release for a year); Current and Dormant show by default and any combination can be chosen (`life=`). The per-platform webdriver tags count with `webdrivers`; translated help add-ons are left out. Add-on tags begin in 2019. Alpha, beta and release changes over time are not shown, because the dataset has the status only for the current revision; that needs status read from the manifest at each release (M5).
- **Graph: colour modes and selection** (done): "Colour by" also offers recent commits (last 12 months), longest add-on dependency chain, add-ons it depends on, add-ons depending on it, how it is depended on (hard only, both, only optional, none; ignores the optional chip), and folder (once a module is expanded into files); "last activity" is now days since the last commit (0 to 180). Hover labels have a second line with the value behind the colour. Core counts as an implicit dependency of every add-on in the chain and counts. A selected module (core excepted) labels all its neighbours and moves the muted nodes under the links; clicking the selected node again deselects it; the sweep fires only for the selected node and its neighbours. The choice survives a click on the canvas.
- **Optional dependencies** (done): the Gradle parser reads dependencies registered inside an extension's own `dependencies` block as optional (`OPTIONAL_DEPENDS_ON`, `AddOn.optional_dependencies`); the top-level block gives hard ones. 129 hard and 57 optional links among 102 add-ons. The Graph has an `OPTIONAL_DEPENDS_ON` chip (off in All links, on in Add-on dependencies); counts and the chain follow it. Optional-only links are dashed (with a dashed arrow), and the Linked to table marks them "optional". Add-on pages list "Optionally uses" and "Optionally used by"; the Source dependency table shows them in italics. Open: runtime-optional use that the manifest does not declare (for example a guarded check for `oast`).
- **Graph: guided tours** (done): a "Guided tours" row on the Graph (How add-ons depend on each other, Optional dependencies, Where the work is happening). Each step clears the view settings, applies its own through the address, and shows a sentence on what to look at, with Back, Next and End tour (Esc, which puts the address back as it was before the tour); `tour=` and `step=` are in the URL, so a link or reload returns to the step. Tours are defined in `TOURS` in `code-graph.tsx`.
- **Diagnosis tab** (done): on the Source page (`source?tab=diagnosis`): dependency cycles between add-ons, most depended on (with "+N optional"), most connected modules, and modules mostly changed by one person in the last three years (bots excluded); lists of add-ons only optionally depended on and add-ons with only optional dependencies.
- **File lineage** (done): the Lineage page (`/lineage?repo=&path=`, linked from each file on a commit page) shows a file's earlier names and the files that most often change with it. Data is `lineage/<repo>.json` (about 4 MB in all, one file per repository, loaded only for the repository shown), keyed by current path: only files with a rename or regular partners, commits of more than 30 files ignored, pairs seen at least 3 times, 10 partners per file, translations and binaries left out. An earlier name finds the current file. Linked from each file in the Source page's Symbols tab and from a symbol's page. Open: classes and help pages as subjects, a combined timeline of the file's commits. The Source page opens on Symbols, with the 12 busiest modules to start from.
- **Code and docs drift** (done): the Code and docs tab on the Source page (`source?tab=drift`) lists add-ons by code commits against help-page commits in a period (last 12 or 24 months, 5 years, or all time), most code change per help change first, with a note for add-ons that have no help change or no help pages. From `code_docs.json` (per module and month: commits changing Java or Kotlin code outside tests, commits changing English help pages, and commits changing both; renames followed). Counts are commits, not size. Open: code size instead of commit counts, a check against `CHANGELOG.md`.
- **Added and removed connections over time:** the Graph's year slider fades by first and last activity only. Showing links as they appear and disappear needs the M5 historical analysis (symbol events and snapshots).

**Stories**
- **Scrollytelling:** a story reader with a sticky side panel that follows the chapter (the commit, the module, the help page). Medium to large.
- **Evidence drawer** (done): a citation to a commit, release, help page, add-on, module or repository opens a panel beside the story with the verified details (for a commit: SHA, GitHub permalink, author, parents, branches, tags and changed files), a link to the full page and Copy for GitHub. Escape closes it.
- **Shareable trails** (done, as one thing with the tours): a trail is a list of up to 10 steps, each a captured view (selection, focus, colour, size, view, filters, year, as-of month, expanded modules, month window) plus a note, in the address as `trail=` (only `% | ; & =` escaped, so links stay readable). "Add this view to my trail" and "Add to trail" in the detail panel capture what is on screen; the Your trail panel edits notes, order and views, and has Walk through, Copy link and Clear trail. A walk-through uses the same bar and Back, Next, End tour, Esc as the built-in tours, and ending it restores the page from before. A built-in tour has "Edit a copy", which turns it into a trail. Types and files work as steps because a step carries `sel` and `exp` together. Not done: a step that points at a type outside a module's top 40 falls back to nothing selected.

**Tools**
- **Search prefixes** (done): `t:` types, `a:` add-ons, `c:` commits, `h:` help pages, `m:` modules, `s:` stories, `r:` releases; Cmd or Ctrl + K goes to the search box. A pop-up palette opens over the current page, with results as you type, arrow keys, Enter, Ctrl or Cmd + Enter for the full results page, and Escape.
- **Search: "See all results" row** (done): the pop-up ends with a row, "See all results for <text>", reached by the arrow keys or the mouse, that opens the Search page. Ctrl or Cmd + Enter still does the same.
- **Copy for GitHub** (done): a button on the symbol, commit and add-on pages that copies a Markdown block with a link pinned to the analysed commit.
- **Export as video** (done as WebM only): a Record WebM button on the sweep plays from the chosen month to the end and saves a clip of the graph area. The tab must stay visible and the window must not be resized (it stops if it is, and the width toggle is disabled meanwhile). Real time only. MP4 and animated WebP were left out (MP4 works only in some browsers; WebP needs an encoder library and frame-by-frame rendering).
- **SQL console:** DuckDB-Wasm over the shards, loaded only when opened. Heavy download and the shards are large; low priority.

### Repositories and History (done)

Repository cards show a 5-year commit sparkline, last active month, the three busiest modules and a count of add-ons with code changes and no help change in two years. History (`/history?repo=&from=YYYY-MM&to=YYYY-MM&author=`, opening on zap-extensions and its newest year) has an all-years monthly bar chart with a range brush (drag the band to move it, its edges or the arrow keys to resize it; a month label shows while dragging), core release lines and a strip of add-on release blocks that open the Releases page for that month. One calendar runs across the chosen years and wraps to the screen width, with a blank column between years; a day filters the list. The commit table can show the newest 100 or everything, with Top and Bottom buttons. The Author column uses the alias list, and an author filter (a type-ahead with a match list, several authors allowed) limits the table and the calendar.

Links into History: release cards (the window's commits, and each top contributor's commits in that window), the release page, each repository card, a commit's author (their commits that year), each author name in the History table (that author in the same window), and the Timeline's range (one link per visible repository, with the repository of the last range selection first and in bold; Reset clears it). The add-on page links to its row on the Code and docs tab. Stories to History was tried and dropped: a story has one date and no clear repository. A git name in `author=` stands for the person it belongs to through the alias list.

### Future ideas for History (not started)

- **Rename and move ticker** (done): a "Moves and renames" list on History for the repo, range, and add-on filter, newest first, each row linking to Lineage and the commit. Files moved together in one commit between the same two folders are grouped ("12 files moved from A to B"). Data is `renames/<repo>/<year>.json` (`[day, old path, new path, short commit]`; 1.7 MB in all, 488 KB at most a year, so nothing is trimmed; translations and binaries left out). The author and bots filters do not apply.
- **Core-to-add-on migration view** (done): a "Moved out of core" list on History (repo zaproxy, for the range, one row per add-on) and on each add-on page, with a Lineage link for both ends of each file. Data is `migrations.json` (add-on id to `[core path, day it left core, add-on path, day it appeared]`; 177 files in 22 add-ons, 34 KB). It is inferred: a Java file deleted from core, paired with a same-named file that appeared in an add-on from 5 years before to 12 months after, nearest in time first (core often kept its copy for years after the add-on took over, as with Spider). Files renamed during the move are not found; the page says so.
- **Time scrubber**: one slider drives the module list, the activity ranking and the Graph to show the state at that date. Graph part done, as one time model: a Period (`from=`, `to=`: any time, a year, or a custom month range) fades modules with no commits in it (bots left out unless ticked), and a cursor (`asof=YYYY-MM`, empty for the end of the period) fades modules whose first commit is later than the month. The cursor is the sweep's month slider, so Play moves it and the graph grows as it plays; it stays inside the period, and choosing a new period puts it back at the end. The old Year slider is gone (a year is a period). It uses today's links, so it shows which modules existed, not the connections they had then. The module list and activity ranking are not done.
- **Hot-file churn board** (done): a "Most changed files" list on History (the 15 files with the most commits in the range, narrowed by the add-on filter, each linking to its Lineage page). Data is `file_churn/<repo>/<year>.json` (current path to month to commits; 5.7 MB in all, at most 1 MB a year, loaded only for the years in view; translations and binaries left out, renamed files counted under their current name). The author and bots filters do not apply, because the index has no per-commit split; the list says so.
- **"On this day"** (done): a section on History, open by default, with Month and Day pickers for a calendar date (today, or `otd=MM-DD`), newest year first. The pickers always show; an empty day says "Nothing recorded for this day." Home shows a card for today only when there are entries. It lists curated events with a source (`events/events.json`, copied to `events.json`; an event without a real date, title, or https source is dropped) and stories with a full start date. Releases and commits are not used. 28 entries so far; the "Ant to Gradle" story is dated 8 Feb 2019 (first Gradle build). Two events, both for 6 September: the Bugtraq announcement of ZAP 1.0.0 in 2010 and the "ZAP is Ten Years Old" blog post in 2020. More need a dated, linkable source; the zaproxy-users group lists only its newest threads without years, so it was not mined.
- **Era bands** (tried, dropped): shaded periods behind the History bars, from a curated `eras/eras.json` (name, months, repositories, and a source). It was built with one era, Ant to Gradle (2019-02 to 2019-05), and removed again: that range is too small to read on the bars, and no other eras came to mind at the time. Worth revisiting if a set of longer, well-sourced periods turns up (the Timeline has no such bars, so it would start on History).

### History: filter by add-on (done)

History also has an Include bots box beside the author input. It is on by default (the Graph's is off); unticking it leaves out zapbot, dependabot and GitHub Actions commits from the table, the calendar and the author and add-on choices, and puts `bots=0` in the URL. "Show what changed in the graph" passes `bots=1` when it is ticked.

An Add-on filter on History (zap-extensions only) limits the table, the calendar and the bars to commits that touched one add-on, and sits in the URL as `addon=<id>` (it replaces the history entry). The generator writes `commit_modules/<year>.json` (short commit id to the add-ons it touched, on current paths; 0.35 MB in all, 44 KB at most per year). A commit touching several add-ons counts under each. The bars use `timeline_modules.json` for the add-on's module. Commits that touch no add-on (core build files, for example) appear only under "Full repo content".

### Ideas from CodeFlow (not started)

From a look at [CodeFlow](https://github.com/braedonsaunders/codeflow) (MIT, a browser tool that maps one repository's file dependencies on the fly). It does a different job from our Graph, so these are ideas to borrow, not code to reuse.

- **Health score per add-on:** one grade from dead code, circular dependencies and coupling, on the add-on page. The data exists.
- **Dead-code and circular-dependency lists:** find cycles in the module graph and unreferenced types from resolved edges (a Source tab).
- **PR impact:** paste a ZAP pull request URL and show the modules and add-ons it touches, through the existing path-to-module mapping.
- **File ownership:** who changes a file most, from authors and lineage, on the Lineage and symbol pages.
- **README card:** a self-updating SVG per add-on for outside use. Not core to the site.

### File-level views (not started)

Atlas has modules and symbols but no file as an object you can open. CodeFlow's drill-down into files and their relationships suggested three steps, smallest first. Source is never copied, so a "file card" shows types and members with signatures, relationships and a GitHub link pinned to the analysed commit, not code.

1. **File page** (`/file?repo=&path=`): the file's types and members, the files it depends on and the files that depend on it (import and call edges grouped by the file each symbol sits in), with links to Lineage and GitHub. Roughly the size of the Lineage page, and the base for the others.
2. **Files as a Graph level:** expand a module into files, then a file into its types; selecting a file highlights its in and out neighbours. Measure the file-edge count first.
3. **Neighbour cards:** the selected file in the centre with its connected files around it as signature cards grouped by directory (CodeFlow's Code view). Build after step 1.

No new generated data should be needed: file edges come from grouping existing symbol edges by file.

### Integrated graph views (not started)

The Graph is a place you go to, not a surface the rest of the site reaches into. These make it a hub.

1. **Detail drawer in the Graph (done for modules and add-ons; files and types keep the neighbours table):** a "Details" section under the neighbours table of a selected module shows links to the add-on and module pages, drift and History (filtered to the add-on), the newest releases, the five latest commits (add-ons in zap-extensions only, from `commit_modules/`) and help pages. Original idea: select a node and a side panel shows what its add-on, module or file page would (releases, recent commits, help pages, drift, lineage), with links out, so you rarely have to leave the graph.
2. **Graph to and from everything, with context:** "Show in graph" on module and add-on pages opens the Graph with that node selected. From a History or Timeline range, "Show what changed" opens the Graph with the modules touched in that window highlighted (the Spike to graph idea above). Done for Timeline bars, the Timeline range link, "Show in graph" on module and add-on pages, and "Show what changed in the graph" on History (it passes the range, the add-on filter as `sel=`, and the author filter as `who=` with `whomode=only`, the sweep's "Only show" box, which is now in the URL).
3. **Shared selection:** one current subject (add-on, module or time window) that the Graph, Timeline, History and Source all honour, so changing the date on one moves the others. This is the History time scrubber applied across pages.
4. **Graph-driven filters on lists:** pick several nodes in the Graph and open Releases, History or Code and docs filtered to them.

### Other view types (not started)

- **Matrix (dependency structure matrix)** (done, a third tab on the Graph, `tab=matrix`): the 92 modules of `module_graph.json` as a grid where a row depends on a column; the shade is the reference count (log scale). Link types are checkboxes (default: add-on dependencies and optional ones; `mtypes=`), modules with no links of those types are hidden unless `mall=1`, and the order is layers (dependencies first, from the condensed dependency graph, so a layered design fills one side of the diagonal), name, or most links (`msort=`). Modules that depend on each other in a loop (strongly connected components of two or more) are orange, and a Dependency cycles list names them. Hover for a tooltip, click a mark for the pair's details (`mcell=`: open either module, show it in the Code graph); a table of every link pair is under the chart. Row and column names link to the module page. No new data. Colours come from `.mx-*` classes in `index.css`, because Tailwind's `dark:` variants follow the OS setting, not the site's `.dark` class.
- **Treemap or sunburst:** modules sized by lines or commits and coloured by status or drift (the Graph's optional sunburst).
- **Chord or arc diagram:** add-on to add-on dependencies, or repository to repository coupling, as a compact overview.
- **Layered ("onion") view:** core, libraries, then add-ons by dependency depth, the architecture as maintainers describe it.
- **Streamgraph or stacked areas:** the core to add-on migration idea and languages over time; impractical with the current data (see the migration view note above).
- **Sankey:** where a release's commits went (contributors to modules), or how code moved between modules in renames.
- **Small multiples:** the same graph or heatmap at several dates side by side, as an alternative to sweeping a slider.

### Graph as a container, and a Database view (in progress)

The Graph page becomes a container with swappable views (`pages/graph/`: `index.tsx` is the switcher, `views.ts` the registry, `code-graph.tsx` the existing Sigma graph, unchanged). The switcher is hidden while only one view is registered; the container's URL key is `tab=` and the first view is the default. Each view owns its renderer, controls and URL keys; the code graph keeps `sel`, `focus`, `exp`, `from`, `to` and `view`. Views load lazily, so new renderers do not add to the first download.

Order of work:
1. **Extract** the existing graph into a view with no visible change (done; the Graph e2e tests are the safety net, and only CI runs them).
2. **Database view** (phase 1, core, built; `?tab=db&table=`; `atlas/dbschema.py` writes `db_schema.json`, 10 tables and 8 edges, all inferred because core declares no foreign keys; the MySQL `.schema` dump is skipped because it also holds add-on tables), as the first non-Sigma view (an SVG entity-relationship diagram). Phase 1 core (`zapdb.script`, the `ParosTable*` classes, `mysql.schema`, about a dozen tables); phase 2 zap-extensions (built: one schema per add-on, 10 add-ons and 27 tables; Flyway `db/migration/*.sql` in authhelper, client, oast, params and scripts, including later `ALTER TABLE ... ADD COLUMN`, and Java DDL in websocket, sse, soap and openapi; a Schema selector on the view; links from add-on tables to core tables are drawn as dotted stubs, and a stub opens the core table; plugnhack builds its table names from `static final String` constants, which the Java DDL reader now substitutes, so its two tables are found); phase 3 (built: an "All (core and add-ons)" choice in the Schema selector, core on the left and each add-on as a labelled cluster, 36 tables; only 3 links cross from add-ons to core, so it is mostly an overview; names repeat across add-ons (ALERT is in core and in oast), so tables there are named by their database, `core.ALERT` and `oast.ALERT`, in the boxes, headings and URL (`table=oast.ALERT`; an older bare name or id still opens core's table). `STRUCTURE.PARENTID` is inferred as a link to its own table and drawn as a loop). Tables as nodes with columns and keys; edges labelled declared or inferred (many core links are only column-name matches such as `HISTORYID`); each table linked to the Java class that owns it and its record classes. A new generator pass parses the DDL; Java string DDL is harder than SQL files. A note that it is derived from source, not a live database. Later: schema as of a release.
3. **Detail drawer** (see Integrated graph views) once two views exist to share it.
4. Open: how a selection maps between views (a DB table to its owning Java class in the code graph).

### Pull requests and other repositories in the browser (idea, not started)

See where a change that is not in the dataset fits: paste a pull request URL (for example a `neonmarker` PR) and the site shows which modules, files, add-ons and database tables it touches, drawn on the existing Graph and Database views.

- **Fetch in the browser, not at build time.** The site is static, so a page (or a service worker) calls the GitHub API for the PR's changed files and, optionally, the head commit's tree. Unauthenticated calls are rate limited (60 an hour); an optional personal token kept in `localStorage` raises that. Nothing is sent to a server of ours.
- **Map files onto what is already known.** A changed path is matched to a module, file node and Lineage entry by repository and path (the same keys the Source and Graph pages use). Renames come from the API's `previous_filename`. Paths in a repository the dataset does not hold (a fork, a new repository) are listed as unmatched, not dropped.
- **Show it as an overlay.** On the code graph, highlight the touched modules and files and their neighbours (what the change could affect, from the existing edges). On the Database view, highlight tables whose defining files or owner class are touched, and show a diff of added or removed columns when the PR changes a migration (reuse `atlas/dbschema.py`'s parser, ported to TypeScript, or run on the PR's `.sql` and Java text).
- **Cache in IndexedDB.** Store each PR's response by repository, number and head SHA so a reload is instant and offline, with an expiry and a "refresh" button. A service worker is only worth adding for offline reuse and request de-duplication; a plain `fetch` plus IndexedDB covers the first version.
- **Open questions.** Parsing Java in the browser is far heavier than file-path matching (the generator uses tree-sitter), so the first version maps paths only, and symbol-level impact would need a WASM parser. Private repositories need a token with read scope. A deep link such as `/graph?pr=kingthorin/neonmarker/74` would make an overlay shareable.

### Considered and ruled out

- **Graph pathfinding** (shortest or typed path between two nodes). The maintainer doubted it fits ZAP, and the data agrees: `zap (core)` is linked to almost every module, so most shortest paths are just "A, core, B" and say nothing. The add-on dependency graph is small enough to read directly; "blast radius" above covers the useful part.
- **Evidence in the line style** (solid, dashed and dotted by resolved, inferred and syntactic, or shading by the share of resolved edges). Not practical at the default zoom: a link between two modules combines many calls and imports, so nearly every link mixes evidence and comes out the same tone. It would only show something when a module is expanded into types, where each link is one edge, and Sigma has no dashed edges without a custom WebGL program. The evidence filter already does the job.

## Page improvements (from review)

- **Repositories:** done. A repository with more than 5 modules folds its module list behind "Modules (N)"; the stats and language bars stay visible.
- **Overview:** done. Below the three counts: an Explore row of six tiles with live numbers (Timeline, Graph, Releases, Stories, History, Source; Search has no tile because Ctrl or Cmd + K and the header link cover it), an Activity chart (commits per month across all repositories, links to the Timeline), a Latest panel (latest ZAP release with its commit window and top contributors, latest add-on release, newest commit from the latest year's shards) and the four newest reviewed stories (Latest stories). They load after the counts. Ideas not done: search box with example prefixes, ecosystem-at-a-glance counts, start-here paths, graph teaser, a tidier repository list.
- **Stories:** done. One flat list with a group tag on each card (no group headings), a group filter, and a sort by date or title, ascending or descending. A Status row (All, Reviewed, Draft, with counts that follow the group filter) combines with the group and sort and is kept in the URL (`?status=draft`), so a review queue can be bookmarked. A story opened from a filtered or sorted list links back to that list and shows Next draft (Next story when the status is not draft) in the same order, also from the unfiltered list; a direct link shows neither.
- **Source and Architecture:** merged into one Source page (done): module and directory tree on the left, tabs for module links (from `module_graph.json`), symbols, relationships and add-on dependencies. Each module loads only its own shards. Open: file-level pages with history (the drawn graph is the Graph page).

## Stories: the plan and what is left

- Per-project stories for every Student Hall of Fame entry (2012 to 2023), each with
  its arc: first commit, enhancements, moves, current state.
- Feature stories: Spider, Passive Scan, Params, Encoder, Network, Exim, Reports,
  dark mode and themes, Docker images, the Automation Framework, authentication
  (Auth Helper, browser-based and client-script authentication, TOTP, OAuth, assisted auth).

- **Release and tag milestones** (done: `milestones.jsonl`, the Releases page, history markers, add-on release lists and story references). The Releases page: a strip with one keyboard-reachable tick per ZAP release spaced by date (hover or focus for version and date, click or Enter scrolls to the card); lists grouped by year with sticky headings and a per-year count (add-on lists still page 100 rows at a time); ZAP releases as cards with the version, date, days since the previous release, commits in the window, top three contributors (published names, bots left out) from `core_release_windows.json`, and links to the release notes (34 of 35 have them; the card says so when missing), the commit and the source at the tag. The HUD, Zest, browser extension and zap-extensions release lists show the same commit window and top three contributors under each release (and a Window row on the release page); add-on releases do not, because a window per add-on needs commits mapped to modules. A line above the tabs names the latest ZAP and add-on releases. The Add-on releases tab has a Most released strip (the top 12 add-ons by tag; a chip filters with `?add=`) and a year-by-month heatmap (a cell filters to that month with `from` and `to`). Commits in the window are commits dated after the previous release's tag date up to this one's, across all branches in the dataset. Link releases and tags (zaproxy `v2.x`, weekly tags,
  zap-extensions per-add-on release tags, zap-core-help) to the history explorer, the
  stories and the timeline: a `Milestone` entity per release with its date, tag, commit
  and release-notes page, shown as markers on the timeline and the history view, and
  citable from story chapters (replacing hand-written release dates). Tags are already
  in the dataset (`tags.jsonl`); milestones need the release-note pages and a rule for
  which tags count as releases (skip weekly and RC tags by default).

## Stories added from the maintainer's list

Three draft history stories, written from the dataset and public records (GitHub API, the registry's RDAP record, the Internet Archive):
`zapbot` (account created 2015-06-04; what it commits since 2015-11-10), `zap-logo` (the logo notes, the November 2017 icons, the 2024 ZAP by Checkmarx banner)
and `zap-website` (domain registered 2015-11-04, the Hugo site, January 2020). They are `draft` until a maintainer reviews them.

## Incremental runs

`atlas analyze` skips unchanged work: the whole run when the upstream commits, generator code and stories match the output
dataset, and per repository when only some moved (`sources/.atlas-cache`, one entry per repository, keyed by commit and
generator code). CI restores that cache with `actions/cache`. Measured locally with only zap-extensions moved: 70 seconds
against 84 for a full run, output identical for all 673 files; a run that writes the dataset also removes files left by earlier runs (they used to make `validate` fail with duplicate ids after a shard layout changed); the saving in CI is mostly the clones of the three quiet repositories.

## Next

1. Stories: 29 of 47 are marked `reviewed` (20 projects, 6 history, 3 features). 18 remain draft: 12 features, 4 projects and 2 history. Review is done by the maintainer; stories are never regenerated, but a story whose cited entity disappears upstream fails the build.
2. M3 remainder: chained calls are done in Python (no compiler needed). What is left is small by measurement: lambda parameters and inherited fields (6,800 calls), `var` (700), and overloads by argument type. A compiler-backed pass is no longer worth its cost.
3. ~~Release and tag milestones~~ (done: `milestones.jsonl`, Releases page, history markers, add-on release lists, story references).
4. ~~Timeline~~, ~~graph explorer~~ and the four agreed ideas (all done).
5. ~~Per-module shards~~, ~~workflow `ref` and `repo_refs` inputs~~ (now passed to `atlas analyze --ref/--repo-refs`; `checkout_sources.py` removed; CI passed with empty inputs and with `repo_refs` set to zap-hud v0.19.0),  ~~licence~~, ~~validator integrity checks~~, ~~zap-hud as a fourth repository~~, ~~accessibility first pass~~, ~~least-privilege CI~~ (all done).
6. Open, roughly in order of value:
   - Graph: the plan is done apart from the optional sunburst view (and non-Java files other than help pages).
   - Keyboard-only and screen reader accessibility testing, including the graph canvas.
   - M5 historical analysis and the optional M3 compiler-backed pass.
   - The options listed above, starting with the small ones.

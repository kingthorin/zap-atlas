"""Activity per module and per file, for the graph: first and last commit, commits and lines changed.

File changes are credited to a file's *current* path: changes are walked from the newest commit to the
oldest, and a rename ``old -> new`` makes the older history of ``old`` belong to whatever ``new`` became.
A path that is added again later starts a new history. Both outputs use that current path, so a module
keeps the history of files that were moved into it.

* module_activity.json: module id -> {"first", "last", "commits", "lines"} (lines = added + deleted). A file belongs to
  the module with the longest path that is a prefix of its current path (the same rule as the shards).
* file_activity.json: repository -> path -> [first, last, commits, lines] for the files that currently declare symbols and
  for help pages.
* file_authors.json: repository -> path -> [[author, commits], ...] (most commits first, at most 6; names that are redacted email
  addresses are left out) for the same files as file_activity.json, on current paths, for "who changed this" on the file and package pages.
* timeline_sections.json: "path:<repo>:<directory>" and "lang:<repo>:<language>" -> month -> the same row, on current paths,
  for the timeline's focus selector (directories to depth 4 with at least 50 commits).
* author_modules/<year>.json: "YYYY-MM" -> [[author, module id, commits], ...], on current paths, for the graph's sweep
  through time. Authors are the published names; names that are redacted email addresses are left out.
* commit_modules/<year>.json: first 10 characters of a commit's id -> the add-ons (ids without the "addon:" prefix) it touched,
  on current paths, for zap-extensions only. A commit touching several add-ons is listed under each; commits touching none are left out.
  History uses it for its add-on filter.
* file_churn/<repository>/<year>.json: current path -> month ("01" to "12") -> commits that changed the file, for the History
  page's most-changed-files list. A commit counts once per file. Translations and binaries are left out (the lineage rule).
* renames/<repository>/<year>.json: [day, old path, new path, short commit] for every rename or move, for the History
  page's moves-and-renames list.
* migrations.json: add-on id -> [core path, day it left core, add-on path, day it appeared], inferred by pairing a Java file
  deleted from zaproxy with a same-named file that appeared in an add-on from 5 years before to 12 months after.
* timeline_modules.json: module id -> "YYYY-MM" -> [commits, distinct authors, lines added, lines deleted], the same shape
  as timeline.json but for one module, for the timeline's focus selector.
"""
from __future__ import annotations

from atlas import jsonfmt

import json
from collections import defaultdict
from pathlib import Path

ACTIVITY = "module_activity.json"
FILE_ACTIVITY = "file_activity.json"
FILE_AUTHORS = "file_authors.json"
TOP_AUTHORS = 6
MODULE_TIMELINE = "timeline_modules.json"
SECTION_TIMELINE = "timeline_sections.json"
AUTHOR_DIR = "author_modules"
COMMIT_DIR = "commit_modules"
CHURN_DIR = "file_churn"
RENAME_DIR = "renames"
MIGRATIONS = "migrations.json"
CORE_REPO = "zaproxy"
ADDON_REPO = "zap-extensions"
SECTION_DEPTH, SECTION_MIN_COMMITS = 4, 50    # directories up to this depth with at least this many commits


def credited_changes(commits: list[dict], file_changes: list[dict]):
    """Yield (repository, current path, commit id, day, lines added, lines deleted) for every change, following renames."""
    date_of = {c["id"]: c["committer_date"] for c in commits}
    by_commit: dict[str, list[dict]] = defaultdict(list)
    for fc in file_changes:
        if fc.get("commit") in date_of and fc.get("path"):
            by_commit[fc["commit"]].append(fc)
    current: dict[tuple[str, str], str] = {}      # (repository, an older name) -> the file's current path
    for commit in sorted(by_commit, key=lambda c: date_of[c], reverse=True):
        rows = by_commit[commit]
        for fc in rows:
            repo, path = fc["repository"], fc["path"]
            canon = current.get((repo, path), path)
            yield repo, canon, commit, date_of[commit][:10], fc.get("additions") or 0, fc.get("deletions") or 0
        for fc in rows:
            repo = fc["repository"]
            if fc["change_type"] == "R" and fc.get("old_path"):
                current[(repo, fc["old_path"])] = current.get((repo, fc["path"]), fc["path"])
            elif fc["change_type"] == "A":
                current.pop((repo, fc["path"]), None)     # earlier history of this name is another file


def _module_of(paths: dict[str, str], path: str) -> str | None:
    """The module with the longest path that is a prefix of ``path``."""
    parts = path.split("/")
    return next((paths["/".join(parts[:i])] for i in range(len(parts), 0, -1) if "/".join(parts[:i]) in paths), None)


def build_module_timeline(modules: list[dict], commits: list[dict], file_changes: list[dict]) -> dict[str, dict[str, list[int]]]:
    """Per module and month: [commits, distinct authors, lines added, lines deleted], on current paths."""
    by_repo: dict[str, dict[str, str]] = {}
    for m in modules:
        by_repo.setdefault(m["repository"], {})[m["path"]] = m["id"]
    author_of = {c["id"]: c.get("author_name", "") for c in commits}
    seen: dict[tuple[str, str], tuple[set[str], set[str]]] = {}
    out: dict[str, dict[str, list[int]]] = {}
    for repo, path, commit, day, added, deleted in credited_changes(commits, file_changes):
        mid = _module_of(by_repo.get(repo, {}), path)
        if mid is None:
            continue
        month = day[:7]
        row = out.setdefault(mid, {}).setdefault(month, [0, 0, 0, 0])
        ids, names = seen.setdefault((mid, month), (set(), set()))
        if commit not in ids:
            ids.add(commit)
            names.add(author_of.get(commit, ""))
            row[0] += 1
            row[1] = len(names)
        row[2] += added
        row[3] += deleted
    return {mid: dict(sorted(months.items())) for mid, months in sorted(out.items())}


def build_section_timeline(commits: list[dict], file_changes: list[dict]) -> dict[str, dict[str, list[int]]]:
    """Per directory prefix and per language, per month: [commits, distinct authors, lines added, lines deleted]."""
    from atlas.languages import _language
    author_of = {c["id"]: c.get("author_name", "") for c in commits}
    seen: dict[tuple[str, str], tuple[set[str], set[str]]] = {}
    out: dict[str, dict[str, list[int]]] = {}
    for repo, path, commit, day, added, deleted in credited_changes(commits, file_changes):
        parts = path.split("/")[:-1]
        keys = [f"path:{repo}:{'/'.join(parts[:i])}" for i in range(1, min(len(parts), SECTION_DEPTH) + 1)]
        keys.append(f"lang:{repo}:{_language(path)}")
        month = day[:7]
        for key in keys:
            row = out.setdefault(key, {}).setdefault(month, [0, 0, 0, 0])
            ids, names = seen.setdefault((key, month), (set(), set()))
            if commit not in ids:
                ids.add(commit)
                names.add(author_of.get(commit, ""))
                row[0] += 1
                row[1] = len(names)
            row[2] += added
            row[3] += deleted
    kept = {k: v for k, v in out.items() if k.startswith("lang:") or sum(r[0] for r in v.values()) >= SECTION_MIN_COMMITS}
    return {k: dict(sorted(v.items())) for k, v in sorted(kept.items())}


def build_author_modules(modules: list[dict], commits: list[dict], file_changes: list[dict]) -> dict[str, dict[str, list[list]]]:
    """year -> month -> [[author, module id, commits]]: who committed to which module, per month."""
    by_repo: dict[str, dict[str, str]] = {}
    for m in modules:
        by_repo.setdefault(m["repository"], {})[m["path"]] = m["id"]
    author_of = {c["id"]: c.get("author_name", "") for c in commits}
    seen: set[tuple[str, str, str]] = set()
    counts: dict[tuple[str, str, str], int] = defaultdict(int)
    for repo, path, commit, day, _added, _deleted in credited_changes(commits, file_changes):
        mid = _module_of(by_repo.get(repo, {}), path)
        author = author_of.get(commit, "")
        if mid is None or not author or "redacted" in author:
            continue
        if (commit, author, mid) not in seen:
            seen.add((commit, author, mid))
            counts[(day[:7], author, mid)] += 1
    out: dict[str, dict[str, list[list]]] = {}
    for (month, author, mid), n in sorted(counts.items()):
        out.setdefault(month[:4], {}).setdefault(month, []).append([author, mid, n])
    return out


def build_file_authors(commits: list[dict], file_changes: list[dict], current_files: dict[str, set[str]]) -> dict[str, dict[str, list[list]]]:
    """repository -> path -> [[author, commits]] for the current files, most commits first (a commit counts once per file and author)."""
    author_of = {c["id"]: c.get("author_name", "") for c in commits}
    seen: set[tuple[str, str, str]] = set()
    counts: dict[tuple[str, str], dict[str, int]] = {}
    for repo, path, commit, _day, _added, _deleted in credited_changes(commits, file_changes):
        author = author_of.get(commit, "")
        if not author or "redacted" in author or path not in current_files.get(repo, ()) or (repo, path, commit) in seen:
            continue
        seen.add((repo, path, commit))
        row = counts.setdefault((repo, path), {})
        row[author] = row.get(author, 0) + 1
    out: dict[str, dict[str, list[list]]] = {}
    for (repo, path), row in sorted(counts.items()):
        out.setdefault(repo, {})[path] = [[a, n] for a, n in sorted(row.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_AUTHORS]]
    return out


def build_commit_addons(modules: list[dict], addons: list[dict], commits: list[dict], file_changes: list[dict]) -> dict[str, dict[str, list[str]]]:
    """year -> short commit id -> sorted add-on ids that the commit touched (zap-extensions only)."""
    path_of = {m["id"]: m["path"] for m in modules if m["repository"] == ADDON_REPO}
    paths = {path_of[a["module"]]: a["id"].removeprefix("addon:") for a in addons if a.get("module") in path_of}
    year_of = {c["id"]: c["committer_date"][:4] for c in commits}
    touched: dict[str, set[str]] = defaultdict(set)
    for repo, path, commit, _day, _added, _deleted in credited_changes(commits, file_changes):
        addon = _module_of(paths, path) if repo == ADDON_REPO else None
        if addon:
            touched[commit].add(addon)
    out: dict[str, dict[str, list[str]]] = {}
    for commit, names in touched.items():
        out.setdefault(year_of[commit], {})[commit.rsplit(":", 1)[-1][:10]] = sorted(names)
    return {y: dict(sorted(v.items())) for y, v in sorted(out.items())}


def build_file_churn(commits: list[dict], file_changes: list[dict]) -> dict[str, dict[str, dict[str, dict[str, int]]]]:
    """repository -> year -> current path -> month -> commits that changed the file."""
    from atlas.lineage import _SKIP
    seen: set[tuple[str, str, str]] = set()
    out: dict[str, dict[str, dict[str, dict[str, int]]]] = {}
    for repo, path, commit, day, _added, _deleted in credited_changes(commits, file_changes):
        if _SKIP.search(path) or (repo, path, commit) in seen:
            continue
        seen.add((repo, path, commit))
        months = out.setdefault(repo, {}).setdefault(day[:4], {}).setdefault(path, {})
        months[day[5:7]] = months.get(day[5:7], 0) + 1
    return out


def build_renames(commits: list[dict], file_changes: list[dict]) -> dict[str, dict[str, list[list[str]]]]:
    """repository -> year -> [day, old path, new path, short sha] for every rename or move, oldest first."""
    from atlas.lineage import _SKIP
    date_of = {c["id"]: c["committer_date"] for c in commits}
    seen: set[tuple[str, str, str]] = set()
    out: dict[str, dict[str, list[list[str]]]] = {}
    for fc in file_changes:
        old, path, commit = fc.get("old_path"), fc.get("path"), fc.get("commit")
        if fc.get("change_type") != "R" or not old or not path or old == path or commit not in date_of:
            continue
        if _SKIP.search(path) or (fc["repository"], old, commit) in seen:
            continue
        seen.add((fc["repository"], old, commit))
        day = date_of[commit][:10]
        out.setdefault(fc["repository"], {}).setdefault(day[:4], []).append([day, old, path, commit.rsplit(":", 1)[-1][:10]])
    for years in out.values():
        for rows in years.values():
            rows.sort()
    return out


def _month_index(day: str) -> int:
    return int(day[:4]) * 12 + int(day[5:7]) - 1


def build_migrations(modules: list[dict], addons: list[dict], commits: list[dict], file_changes: list[dict]) -> dict[str, list[list[str]]]:
    """add-on id -> [core path, day it left core, add-on path, day it appeared] for Java files that look moved out of core.

    A file deleted from the core repository is paired with a same-named file added to an add-on within a year after the deletion
    (or up to 5 years before it, because core often kept its copy long after the add-on took over; an add-on file's day is its first change under its current path), the nearest in time first and the longest shared folder tail second. One add-on file per core file.
    """
    from atlas.lineage import _SKIP
    date_of = {c["id"]: c["committer_date"][:10] for c in commits}
    paths = {m["path"]: a["id"] for a in addons for m in modules if m["id"] == a.get("module")}
    gone: dict[str, str] = {}
    added: dict[str, str] = {}
    for fc in file_changes:
        day, path = date_of.get(fc.get("commit")), fc.get("path") or ""
        if day and fc["repository"] == CORE_REPO and fc.get("change_type") == "D" and path.endswith(".java") \
                and path.startswith(("zap/", "src/org/")) and not _SKIP.search(path):
            gone[path] = max(day, gone.get(path, ""))
    for repo, path, _commit, day, _a, _d in credited_changes(commits, file_changes):     # current paths, so a file counts from before the 2019 reorganisation
        if repo == ADDON_REPO and path.startswith("addOns/") and path.endswith(".java") and not _SKIP.search(path) and _module_of(paths, path):
            added[path] = min(day, added.get(path, day))
    by_name: dict[str, list[str]] = defaultdict(list)
    for path in added:
        by_name[path.rsplit("/", 1)[-1]].append(path)

    def shared(a: str, b: str) -> int:
        n = 0
        for x, y in zip(reversed(a.split("/")[:-1]), reversed(b.split("/")[:-1])):
            if x != y:
                break
            n += 1
        return n

    out: dict[str, list[list[str]]] = {}
    for core, day in sorted(gone.items()):
        near = [p for p in by_name.get(core.rsplit("/", 1)[-1], ()) if -60 <= _month_index(added[p]) - _month_index(day) <= 12]
        if not near:
            continue
        best = min(near, key=lambda p: (abs(_month_index(added[p]) - _month_index(day)), -shared(core, p), p))
        out.setdefault(_module_of(paths, best), []).append([core, day, best, added[best]])
    return dict(sorted(out.items()))


def _add(stats: dict, key, day: str, lines: int, commit: str, touched: dict) -> None:
    s = stats.setdefault(key, {"first": day, "last": day, "commits": 0, "lines": 0})
    s["first"], s["last"] = min(s["first"], day), max(s["last"], day)
    s["lines"] += lines
    touched.setdefault(key, set()).add(commit)


def build_activity(modules: list[dict], commits: list[dict], file_changes: list[dict],
                   current_files: dict[str, set[str]] | None = None) -> tuple[dict[str, dict], dict[str, dict[str, list]]]:
    """(module activity, file activity). ``current_files``: repository -> paths whose activity is wanted per file."""
    by_repo: dict[str, dict[str, str]] = {}
    for m in modules:
        by_repo.setdefault(m["repository"], {})[m["path"]] = m["id"]
    mod_stats: dict[str, dict] = {}
    file_stats: dict[tuple[str, str], dict] = {}
    mod_touched: dict[str, set[str]] = {}
    file_touched: dict[tuple[str, str], set[str]] = {}
    for repo, path, commit, day, added, deleted in credited_changes(commits, file_changes):
        lines = added + deleted
        mid = _module_of(by_repo.get(repo, {}), path)
        if mid is not None:
            _add(mod_stats, mid, day, lines, commit, mod_touched)
        if current_files and path in current_files.get(repo, ()):
            _add(file_stats, (repo, path), day, lines, commit, file_touched)
    for mid, ids in mod_touched.items():
        mod_stats[mid]["commits"] = len(ids)
    files: dict[str, dict[str, list]] = {}
    for (repo, path), s in sorted(file_stats.items()):
        files.setdefault(repo, {})[path] = [s["first"], s["last"], len(file_touched[(repo, path)]), s["lines"]]
    return dict(sorted(mod_stats.items())), files


def write_activity(output_dir: Path, modules: list[dict], commits: list[dict], file_changes: list[dict], symbols: list[dict] | None = None,
                   docs: list[dict] | None = None, addons: list[dict] | None = None) -> list[str]:
    current: dict[str, set[str]] = defaultdict(set)
    for s in symbols or []:
        current[s["repository"]].add(s["file"].split(":", 3)[3])
    for d in docs or []:                           # help pages are files of the graph too
        current[d["repository"]].add(d["path"])
    mods, files = build_activity(modules, commits, file_changes, current)
    (output_dir / ACTIVITY).write_text(jsonfmt.dumps(mods), encoding="utf-8")
    (output_dir / FILE_ACTIVITY).write_text(jsonfmt.dumps(files), encoding="utf-8")
    (output_dir / FILE_AUTHORS).write_text(json.dumps(build_file_authors(commits, file_changes, current), separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    (output_dir / MODULE_TIMELINE).write_text(jsonfmt.dumps(build_module_timeline(modules, commits, file_changes)), encoding="utf-8")
    (output_dir / SECTION_TIMELINE).write_text(jsonfmt.dumps(build_section_timeline(commits, file_changes)), encoding="utf-8")
    (output_dir / AUTHOR_DIR).mkdir(exist_ok=True)
    years = build_author_modules(modules, commits, file_changes)
    names = []
    for year, months in years.items():
        (output_dir / AUTHOR_DIR / f"{year}.json").write_text(json.dumps(months, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
        names.append(f"{AUTHOR_DIR}/{year}.json")
    (output_dir / COMMIT_DIR).mkdir(exist_ok=True)
    for year, rows in build_commit_addons(modules, addons or [], commits, file_changes).items():
        (output_dir / COMMIT_DIR / f"{year}.json").write_text(json.dumps(rows, separators=(",", ":")), encoding="utf-8")
        names.append(f"{COMMIT_DIR}/{year}.json")
    for repo, years in build_file_churn(commits, file_changes).items():
        (output_dir / CHURN_DIR / repo).mkdir(parents=True, exist_ok=True)
        for year, rows in years.items():
            (output_dir / CHURN_DIR / repo / f"{year}.json").write_text(json.dumps(rows, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
            names.append(f"{CHURN_DIR}/{repo}/{year}.json")
    for repo, years in build_renames(commits, file_changes).items():
        (output_dir / RENAME_DIR / repo).mkdir(parents=True, exist_ok=True)
        for year, rows in years.items():
            (output_dir / RENAME_DIR / repo / f"{year}.json").write_text(json.dumps(rows, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
            names.append(f"{RENAME_DIR}/{repo}/{year}.json")
    (output_dir / MIGRATIONS).write_text(json.dumps(build_migrations(modules, addons or [], commits, file_changes), separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return [ACTIVITY, FILE_ACTIVITY, FILE_AUTHORS, MODULE_TIMELINE, SECTION_TIMELINE, MIGRATIONS, *names]


def rebuild_from_shards(dataset: Path) -> list[str]:
    """Recompute both files from the commit, file and symbol shards of an existing dataset."""
    def rows(pattern: str) -> list[dict]:
        return [json.loads(l) for p in sorted(dataset.glob(pattern)) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    return write_activity(dataset, rows("modules.jsonl"), rows("commits/*/*.jsonl"), rows("files/*/*.jsonl"), rows("symbols/*/*.jsonl"), rows("docs.jsonl"), rows("addons.jsonl"))

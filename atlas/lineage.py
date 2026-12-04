"""File lineage: a file's earlier names and the files that tend to change with it, for the Source page's file lineage view.

``lineage/<repository>.json`` is ``{current path: row}`` (one file per repository, compact, so a page loads only the repository it shows) with ``row = {"names": [[earlier name, first day, last day], ...] (newest first),
"deleted": day | absent, "commits": n, "first": day, "last": day, "with": [[path, commits together], ...]}``.
Paths are the file's *current* path, as in ``activity.py`` (a rename ``old -> new`` makes the older history of ``old`` belong to ``new``).
Only files with a rename, or with partners, are kept; limits keep it small:

* a commit that changes more than ``MAX_FILES_PER_COMMIT`` files (bulk renames, formatting, licence sweeps) does not count towards "changes with";
* a pair counts once it has changed together in at least ``MIN_TOGETHER`` commits;
* at most ``MAX_PARTNERS`` partners per file, most often first;
* translations and binary files are left out.
"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from itertools import combinations
from pathlib import Path

LINEAGE_DIR = "lineage"
_SKIP = re.compile(r"help_[a-z]{2,3}_[A-Z]{2}|Messages_[A-Za-z_]+\.properties|/i18n/|\.(png|jpg|gif|jar|svg|ico)$")   # translations and binaries: bulk renames, no story
MAX_FILES_PER_COMMIT, MIN_TOGETHER, MAX_PARTNERS, MIN_COMMITS = 30, 3, 10, 2


def build_lineage(commits: list[dict], file_changes: list[dict]) -> dict[str, dict[str, dict]]:
    date_of = {c["id"]: c["committer_date"][:10] for c in commits}
    by_commit: dict[str, list[dict]] = defaultdict(list)
    for fc in file_changes:
        if fc.get("commit") in date_of and fc.get("path"):
            by_commit[fc["commit"]].append(fc)
    current: dict[tuple[str, str], str] = {}
    names: dict[tuple[str, str], dict[str, list[str]]] = defaultdict(dict)    # (repo, current path) -> name -> [first day, last day]
    stats: dict[tuple[str, str], list] = {}                                    # (repo, current path) -> [commits, first, last, deleted]
    together: dict[tuple[str, str, str], int] = defaultdict(int)               # (repo, path a, path b) with a < b
    for commit in sorted(by_commit, key=lambda c: date_of[c], reverse=True):
        rows, day = by_commit[commit], date_of[commit]
        canon_paths: dict[str, set[str]] = defaultdict(set)
        for fc in rows:
            repo, path = fc["repository"], fc["path"]
            canon = current.get((repo, path), path)
            canon_paths[repo].add(canon)
            key = (repo, canon)
            s = stats.setdefault(key, [0, day, day, None])
            s[0] += 1
            s[1] = day                                                         # walking backwards: the last value seen is the first day
            if fc["change_type"] == "D" and s[3] is None:
                s[3] = day
            n = names[key].setdefault(path, [day, day])
            n[0] = day
        for repo, paths in canon_paths.items():
            if 1 < len(paths) <= MAX_FILES_PER_COMMIT:
                for a, b in combinations(sorted(paths), 2):
                    together[(repo, a, b)] += 1
        for fc in rows:
            repo = fc["repository"]
            if fc["change_type"] == "R" and fc.get("old_path"):
                current[(repo, fc["old_path"])] = current.get((repo, fc["path"]), fc["path"])
            elif fc["change_type"] == "A":
                current.pop((repo, fc["path"]), None)
    partners: dict[tuple[str, str], list[list]] = defaultdict(list)
    for (repo, a, b), n in together.items():
        if n >= MIN_TOGETHER:
            partners[(repo, a)].append([b, n])
            partners[(repo, b)].append([a, n])
    out: dict[str, dict[str, dict]] = {}
    for key, (count, first, last, deleted) in stats.items():
        repo, path = key
        older = sorted(([n, *span] for n, span in names[key].items() if n != path), key=lambda r: r[2], reverse=True)
        close = sorted(partners.get(key, []), key=lambda p: (-p[1], p[0]))[:MAX_PARTNERS]
        if count < MIN_COMMITS or not (older or close) or _SKIP.search(path):
            continue
        row: dict = {"commits": count, "first": first, "last": last}
        if older:
            row["names"] = older
        if deleted:
            row["deleted"] = deleted
        if close:
            row["with"] = close
        out.setdefault(repo, {})[path] = row
    return {repo: dict(sorted(rows.items())) for repo, rows in sorted(out.items())}


def write_lineage(output_dir: Path, commits: list[dict], file_changes: list[dict]) -> list[str]:
    folder = output_dir / LINEAGE_DIR
    folder.mkdir(exist_ok=True)
    for old in folder.glob("*.json"):
        old.unlink()
    names = []
    for repo, rows in build_lineage(commits, file_changes).items():
        (folder / f"{repo}.json").write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        names.append(f"{LINEAGE_DIR}/{repo}.json")
    return names


def rebuild_from_shards(dataset: Path) -> list[str]:
    def rows(pattern: str) -> list[dict]:
        return [json.loads(l) for p in sorted(dataset.glob(pattern)) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    return write_lineage(dataset, rows("commits/*/*.jsonl"), rows("files/*/*.jsonl"))

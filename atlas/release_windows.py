"""Commits and top contributors between consecutive releases of a repository, for the Releases page.

core_release_windows.json (the name predates the other repositories) maps the id of a core, HUD, Zest, browser-extension or zap-extensions release to {"n": commits dated after the previous release's
date up to and including this release's date, "top": [[author name, commits], ...] (at most 3), "by": {author name: commits}}.
The first release covers everything before it. "top" and "by" count commits the person wrote: merge commits belong to whoever clicked merge, so they are
left out, and so are bots and "(no author)". Published author names only, never emails.
"""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

from atlas import jsonfmt

CORE_WINDOWS = "core_release_windows.json"
SKIP = ("(no author)", "[email redacted]")      # not a person: the git author name was an email address


def _bot(name: str) -> bool:
    n = name.lower()
    return n in SKIP or n.endswith("[bot]") or n.endswith("-bot") or n in ("dependabot", "zapbot")


def build_core_windows(milestones: list[dict], commits: list[dict]) -> dict[str, dict]:
    """Windows for every repository-level release series (core, HUD, Zest, the browser extension, zap-extensions); add-on releases are not windowed."""
    series: dict[tuple[str, str], list[dict]] = {}
    for m in milestones:
        if m["kind"] != "addon-release":
            series.setdefault((m.get("repository") or "zaproxy", m["kind"]), []).append(m)
    by_repo: dict[str, list[tuple[str, str, bool]]] = {}
    for c in commits:
        by_repo.setdefault(c["repository"], []).append((c["committer_date"], c["author_name"], len(c.get("parents") or []) > 1))
    out: dict[str, dict] = {}
    for (repo, _kind), releases in series.items():
        dated = sorted(by_repo.get(repo, []))
        i = 0
        for m in sorted(releases, key=lambda m: m["date"]):
            names: Counter = Counter()
            n = 0
            while i < len(dated) and dated[i][0] <= m["date"]:
                n += 1
                if not dated[i][2] and not _bot(dated[i][1]):
                    names[dated[i][1]] += 1
                i += 1
            ranked = sorted(names.items(), key=lambda kv: (-kv[1], kv[0]))
            out[m["id"]] = {"n": n, "top": [[k, v] for k, v in ranked[:3]], "by": dict(ranked)}
    return out


def write_core_windows(output_dir: Path, milestones: list[dict], commits: list[dict]) -> str:
    (output_dir / CORE_WINDOWS).write_text(jsonfmt.dumps(build_core_windows(milestones, commits), ensure_ascii=False), encoding="utf-8")
    return CORE_WINDOWS


def rebuild_from_shards(dataset: Path) -> str:
    def rows(pattern: str) -> list[dict]:
        return [json.loads(l) for p in sorted(dataset.glob(pattern)) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    return write_core_windows(dataset, rows("milestones.jsonl"), rows("commits/*/*.jsonl"))

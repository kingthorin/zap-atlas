"""Code and docs: per module and month, the commits that changed its code, its help pages, and both at once.

``code_docs.json`` is ``{module id: {"YYYY-MM": [code commits, help commits, commits with both]}}`` on current paths (renames followed, as in
``activity.py``). A change is *code* when it is a Java or Kotlin file under ``src/main`` (not tests, not the help), and *help* when it is an English
help page (an ``.html`` file under ``src/main/javahelp``, not a locale folder). Everything else (build files, changelogs, translations, images, tests)
counts as neither. A commit that changes both counts in each of the first two numbers and once in the third. The Source page's Code and docs
tab ranks add-ons by code change that no help change followed.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from atlas import jsonfmt
from atlas.activity import _module_of, credited_changes

CODE_DOCS = "code_docs.json"
_LOCALE = re.compile(r"/help_[a-z]{2,3}_[A-Z]{2}/")


def kind_of(path: str) -> str:
    """``"code"``, ``"help"`` or ``""`` for a file path."""
    if "/src/main/javahelp/" in path:
        return "help" if path.endswith(".html") and not _LOCALE.search(path) else ""
    if "/src/main/" in path and path.endswith((".java", ".kt")):
        return "code"
    return ""


def build_code_docs(modules: list[dict], commits: list[dict], file_changes: list[dict]) -> dict[str, dict[str, list[int]]]:
    by_repo: dict[str, dict[str, str]] = {}
    for m in modules:
        by_repo.setdefault(m["repository"], {})[m["path"]] = m["id"]
    kinds: dict[tuple[str, str, str], set[str]] = {}          # (module, month, commit) -> {"code", "help"}
    for repo, path, commit, day, _added, _deleted in credited_changes(commits, file_changes):
        kind = kind_of(path)
        mid = _module_of(by_repo.get(repo, {}), path) if kind else None
        if mid:
            kinds.setdefault((mid, day[:7], commit), set()).add(kind)
    out: dict[str, dict[str, list[int]]] = {}
    for (mid, month, _commit), ks in kinds.items():
        row = out.setdefault(mid, {}).setdefault(month, [0, 0, 0])
        row[0] += "code" in ks
        row[1] += "help" in ks
        row[2] += len(ks) == 2
    return {mid: dict(sorted(months.items())) for mid, months in sorted(out.items())}


def write_code_docs(output_dir: Path, modules: list[dict], commits: list[dict], file_changes: list[dict]) -> str:
    (output_dir / CODE_DOCS).write_text(jsonfmt.dumps(build_code_docs(modules, commits, file_changes), ensure_ascii=False), encoding="utf-8")
    return CODE_DOCS


def rebuild_from_shards(dataset: Path) -> str:
    def rows(pattern: str) -> list[dict]:
        return [json.loads(l) for p in sorted(dataset.glob(pattern)) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    return write_code_docs(dataset, rows("modules.jsonl"), rows("commits/*/*.jsonl"), rows("files/*/*.jsonl"))

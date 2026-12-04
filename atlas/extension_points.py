"""Extension points: the types that other modules extend or implement, and who does.

``extension_points.json`` has one entry per type that at least one other module extends or implements (resolved edges only):
``{"points": [{"id", "name", "kind", "module", "users": [[source symbol id, source module id, "EXTENDS" | "IMPLEMENTS"], ...]}]}``,
most used first. The Extension points page groups the users by add-on and its status. Names only: no email addresses.
"""
from __future__ import annotations

import json
from pathlib import Path

from atlas import jsonfmt
from atlas.activity import _module_of

EXTENSION_POINTS = "extension_points.json"
TYPE_KINDS = {"class", "interface", "enum", "record", "annotation_type"}


def build_extension_points(modules: list[dict], symbols: list[dict], relationships: list[dict]) -> dict:
    by_repo: dict[str, dict[str, str]] = {}
    for m in modules:
        by_repo.setdefault(m["repository"], {})[m["path"]] = m["id"]
    types = {s["id"]: s for s in symbols if s["kind"] in TYPE_KINDS}
    points: dict[str, dict] = {}
    for r in relationships:
        if r["type"] not in ("EXTENDS", "IMPLEMENTS") or r.get("evidence_type") != "resolved" or not r.get("source_file"):
            continue
        t = types.get(r["target"])
        if not t:
            continue
        target_module = _module_of(by_repo.get(t["repository"], {}), t["file"].split(":", 3)[3])
        source_module = _module_of(by_repo.get(r["repository"], {}), r["source_file"])
        if not target_module or not source_module or source_module == target_module:
            continue
        p = points.setdefault(t["id"], {"id": t["id"], "name": t["qualified_name"].rsplit(".", 1)[-1], "qualified_name": t["qualified_name"],
                                        "kind": t["kind"], "module": target_module, "users": []})
        p["users"].append([r["source"], source_module, r["type"]])
    out = sorted(points.values(), key=lambda p: (-len(p["users"]), p["id"]))
    for p in out:
        p["users"].sort()
    return {"points": out}


def write_extension_points(output_dir: Path, modules: list[dict], symbols: list[dict], relationships: list[dict]) -> str:
    (output_dir / EXTENSION_POINTS).write_text(jsonfmt.dumps(build_extension_points(modules, symbols, relationships), ensure_ascii=False), encoding="utf-8")
    return EXTENSION_POINTS


def rebuild_from_shards(dataset: Path) -> str:
    def rows(pattern: str) -> list[dict]:
        return [json.loads(l) for p in sorted(dataset.glob(pattern)) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    return write_extension_points(dataset, rows("modules.jsonl"), rows("symbols/*/*.jsonl"), rows("relationships/*/*.jsonl"))

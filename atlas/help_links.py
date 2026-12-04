"""Help links: which help page links to which, for the Source page's Help links tab.

``help_links.json`` is ``{"links": [[source doc id, target doc id], ...], "toc": [doc ids], "index": [doc ids]}``: each ``REFERENCES`` edge between
two help pages, once, sorted, and the pages the help's table of contents and index lead to (see ``help_nav``).
The pages (title, module) are in ``docs.jsonl``. This is small on purpose: the relationship shards of a repository are far too big to load for a page.
"""
from __future__ import annotations

import json
from pathlib import Path

from atlas import jsonfmt

HELP_LINKS = "help_links.json"


def build_help_links(relationships: list[dict], nav: dict[str, set[str]] | None = None) -> dict:
    links = {(r["source"], r["target"]) for r in relationships
             if r["type"] == "REFERENCES" and r["source"].startswith("doc:") and r["target"].startswith("doc:") and r["source"] != r["target"]}
    out: dict = {"links": sorted([list(l) for l in links])}
    if nav is not None:
        out["toc"] = sorted(nav.get("toc", ()))
        out["index"] = sorted(nav.get("index", ()))
    return out


def write_help_links(output_dir: Path, relationships: list[dict], nav: dict[str, set[str]] | None = None) -> str:
    (output_dir / HELP_LINKS).write_text(jsonfmt.dumps(build_help_links(relationships, nav), ensure_ascii=False), encoding="utf-8")
    return HELP_LINKS


def rebuild_from_shards(dataset: Path) -> str:
    """Rebuild from the shards; the table of contents and index come from the source checkouts, so they are kept from the existing file."""
    old = json.loads((dataset / HELP_LINKS).read_text(encoding="utf-8")) if (dataset / HELP_LINKS).is_file() else {}
    nav = {"toc": set(old.get("toc", ())), "index": set(old.get("index", ()))} if "toc" in old else None
    rels = [json.loads(l) for p in sorted(dataset.glob("relationships/*/*.jsonl")) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    return write_help_links(dataset, rels, nav)

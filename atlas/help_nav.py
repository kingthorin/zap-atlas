"""JavaHelp navigation: which help pages the table of contents (``toc.xml``) and the index (``index.xml``) lead to.

A ``toc.xml`` item names a ``target``; the ``map.jhm`` next to it (the core help's lives in ``commonFiles``) turns the target into a page.
Add-on help is merged into the core's at build time, so a page in an add-on's toc is reachable from the running ZAP's help.
"""
from __future__ import annotations

import posixpath
import re
from pathlib import Path

from atlas.schema import doc_id

_LOCALE_DIR = re.compile(r"^help_[a-z]{2,3}_[A-Z]{2}$")
_MAP_ID = re.compile(r'<mapID\s+target="([^"]+)"\s+url="([^"]+)"')
_TOC_TARGET = re.compile(r'<tocitem\b[^>]*\btarget="([^"]+)"')
_INDEX_TARGET = re.compile(r'<indexitem\b[^>]*\btarget="([^"]+)"')


def _read(path: Path) -> str:
    try:
        return path.read_text(errors="replace")
    except OSError:
        return ""


def discover_help_nav(repo_name: str, repo_path: Path, javahelp_dir: Path) -> dict[str, set[str]]:
    """``{"toc": {doc ids}, "index": {doc ids}}`` for the English help under ``javahelp_dir``."""
    out: dict[str, set[str]] = {"toc": set(), "index": set()}
    if not javahelp_dir.is_dir():
        return out
    shared_map = repo_path / "commonFiles" / "src" / "main" / "resources" / "map.jhm"
    for toc in javahelp_dir.rglob("toc.xml"):
        if any(_LOCALE_DIR.match(p) for p in toc.relative_to(javahelp_dir).parts):
            continue
        help_dir = toc.parent
        map_file = help_dir / "map.jhm"
        urls = dict(_MAP_ID.findall(_read(map_file if map_file.is_file() else shared_map)))
        for kind, pattern, file in (("toc", _TOC_TARGET, toc), ("index", _INDEX_TARGET, help_dir / "index.xml")):
            for target in pattern.findall(_read(file)):
                url = urls.get(target)
                if url and url.split("#")[0].endswith(".html"):
                    rel = posixpath.normpath(posixpath.join(help_dir.relative_to(repo_path).as_posix(), url.split("#")[0]))
                    out[kind].add(doc_id(repo_name, rel))
    return out

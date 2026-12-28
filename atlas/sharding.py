"""Per-module shards for symbols and relationships.

Layout, for each repository ``<repo>``::

    symbols/<repo>/<shard>.jsonl         symbols declared in that shard's files
    relationships/<repo>/<shard>.jsonl   edges whose source lives in that shard
    incoming/<repo>/<shard>.jsonl        edges from another shard whose target symbol is in this one
    shards/<repo>.json                   shard list, row counts, and symbol id -> shard

A shard is a module path. A module whose rows exceed LIMIT bytes is split by directory, and a
directory below MIN bytes stays in its parent's shard. Shard names replace "/" with "__".
Files that belong to no module go to ``_root``, and edges with no file or symbol source (release
links) go to ``_meta``. ``module_graph.json`` aggregates edges between modules for the graph view: [source, target, type, count, evidence].
"""
from __future__ import annotations

from atlas import jsonfmt
from atlas.schema import TYPE_FLOW_TYPES

import json
from collections import Counter
from pathlib import Path

LIMIT = 3_000_000
MIN = 256_000
ROOT, META = "_root", "_meta"
KINDS = ("symbols", "relationships", "incoming")
MODULE_GRAPH = "module_graph.json"
FILE_GRAPH = "file_graph.json"
CODE_GRAPH = "code_graph.json"
# Links kept in the code graph: the ones a developer follows between symbols (structure and module-level links are elsewhere).
CODE_EDGE_TYPES = ("CALLS", "USES_API", "EXTENDS", "IMPLEMENTS", "IMPORTS", "REFERENCES", "ACCEPTS", "RETURNS", "FIELD_OF", "DISPATCHES_TO")
SKIP_EDGE_TYPES = {"CONTAINS", "PART_OF"}


def shard_name(key: str) -> str:
    return key.replace("/", "__")


def _prefixes(path: str):
    segs = path.split("/")
    for i in range(len(segs), 0, -1):
        yield "/".join(segs[:i])


def file_path(file_id: str) -> str:
    """Path from a file id ``file:<repo>:<sha>:<path>``."""
    return file_id.split(":", 3)[3]


class RepoShards:
    def __init__(self, module_paths: list[str], weights: dict[str, int]) -> None:
        self.modules = set(module_paths)
        self.keys = set(self.modules)
        by_module: dict[str, dict[str, int]] = {}
        for path, w in weights.items():
            m = self.module_of(path)
            if m != ROOT:
                by_module.setdefault(m, {})[path] = w
        for m, items in by_module.items():
            if sum(items.values()) > LIMIT:
                self._split(m, items)

    def _split(self, prefix: str, items: dict[str, int]) -> None:
        children: dict[str, dict[str, int]] = {}
        for path, w in items.items():
            rel = path[len(prefix) + 1:]
            if "/" in rel:
                children.setdefault(f"{prefix}/{rel.split('/')[0]}", {})[path] = w
        for child, sub in children.items():
            total = sum(sub.values())
            if total >= MIN:
                self.keys.add(child)
                if total > LIMIT:
                    self._split(child, sub)

    def module_of(self, path: str) -> str:
        for p in _prefixes(path):
            if p in self.modules:
                return p
        return ROOT

    def key_of(self, path: str) -> str:
        for p in _prefixes(path):
            if p in self.keys:
                return p
        return ROOT


def _rows_bytes(row: dict) -> int:
    return len(json.dumps(row, ensure_ascii=False))


def _write(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")


def write_module_shards(output_dir: Path, repos: list[str], modules: list[dict], addons: list[dict],
                        symbols: list[dict], rels: list[dict]) -> list[str]:
    """Write the shard files, their indexes and module_graph.json; return the chunk names written."""
    names: list[str] = []
    sym_module: dict[str, str] = {}     # symbol id -> module id, across repositories
    for repo in repos:
        mods = [m["path"] for m in modules if m["repository"] == repo]
        repo_syms = [s for s in symbols if s["repository"] == repo]
        repo_rels = [r for r in rels if r["repository"] == repo]
        weights: dict[str, int] = {}
        for s in repo_syms:
            p = file_path(s["file"])
            weights[p] = weights.get(p, 0) + _rows_bytes(s)
        for r in repo_rels:
            if r.get("source_file"):
                weights[r["source_file"]] = weights.get(r["source_file"], 0) + _rows_bytes(r)
        plan = RepoShards(mods, weights)
        sym_key = {s["id"]: plan.key_of(file_path(s["file"])) for s in repo_syms}
        for s in repo_syms:
            m = plan.module_of(file_path(s["file"]))
            if m != ROOT:
                sym_module[s["id"]] = f"module:{repo}:{m}"
        buckets: dict[str, dict[str, list[dict]]] = {k: {} for k in KINDS}
        for s in repo_syms:
            buckets["symbols"].setdefault(sym_key[s["id"]], []).append(s)
        for r in repo_rels:
            if r["source"] in sym_key:
                owner = sym_key[r["source"]]
            elif r.get("source_file"):
                owner = plan.key_of(r["source_file"])
            else:
                owner = META
            buckets["relationships"].setdefault(owner, []).append(r)
            target = sym_key.get(r["target"])
            if target is not None and target != owner:
                buckets["incoming"].setdefault(target, []).append(r)
        keys = sorted(set().union(*[set(b) for b in buckets.values()]))
        for kind in KINDS:
            for key, rows in buckets[kind].items():
                name = f"{kind}/{repo}/{shard_name(key)}.jsonl"
                _write(output_dir / name, rows)
                names.append(name)
        index = {"keys": keys, "n": [[len(buckets[k].get(key, [])) for k in KINDS] for key in keys],
                 "s": {sid.split(":", 2)[2]: keys.index(k) for sid, k in sym_key.items()}}
        name = f"shards/{repo}.json"
        (output_dir / name).parent.mkdir(parents=True, exist_ok=True)
        (output_dir / name).write_text(jsonfmt.dumps(index, ensure_ascii=False), encoding="utf-8")
        names.append(name)
    names.append(_write_module_graph(output_dir, modules, addons, sym_module, rels))
    names.append(_write_file_graph(output_dir, repos, symbols, sym_module, rels))
    names.append(_write_code_graph(output_dir, repos, symbols, rels))
    from atlas.parquet_export import write_parquet
    names += write_parquet(output_dir, symbols, rels)
    return names


def _write_code_graph(output_dir: Path, repos: list[str], symbols: list[dict], rels: list[dict]) -> str:
    """Every symbol as a number, and the links between symbols as flat integer arrays, for tracing in the browser.

    Symbols are sorted by (repository, file path, start line, id), and ``file`` indexes the files of file_graph.json (the same
    (repository, path) order). ``parent`` is the type a member belongs to, or -1. ``edges`` is flat: source, target, type index,
    evidence index, count, for each distinct (source, target, type, evidence). ``site`` has one number for each edge, in the same
    order: the line of the first place the source uses the target (0 when unknown); for a call that is a line of the source's file.
    Links to anything not declared here (libraries, the JDK) are left out, as are links of a symbol to itself.
    """
    rows = sorted(symbols, key=lambda s: (s["repository"], file_path(s["file"]), s.get("start_line") or 0, s["id"]))
    at = {s["id"]: i for i, s in enumerate(rows)}
    files = sorted({(s["repository"], file_path(s["file"])) for s in symbols})
    fat = {f: i for i, f in enumerate(files)}
    kinds = sorted({s.get("kind", "") for s in rows})
    evidence = sorted({r.get("evidence_type") or "resolved" for r in rels if r["type"] in CODE_EDGE_TYPES})
    edges: Counter = Counter()
    first_line: dict[tuple, int] = {}
    for r in rels:
        if r["type"] not in CODE_EDGE_TYPES:
            continue
        a, b = at.get(r["source"]), at.get(r["target"])
        if a is not None and b is not None and a != b:
            k = (a, b, CODE_EDGE_TYPES.index(r["type"]), evidence.index(r.get("evidence_type") or "resolved"))
            edges[k] += 1
            line = r.get("source_line") or 0
            if line and (not first_line.get(k) or line < first_line[k]):
                first_line[k] = line
    flat: list[int] = []
    site: list[int] = []
    for k, n in sorted(edges.items()):
        flat += [*k, n]
        site.append(first_line.get(k, 0))
    doc = {"repos": repos, "kinds": kinds, "types": list(CODE_EDGE_TYPES), "evidence": evidence,
           "names": [s.get("qualified_name") or s["id"].split(":", 2)[2] for s in rows],
           "repo": [repos.index(s["repository"]) for s in rows],
           "kind": [kinds.index(s.get("kind", "")) for s in rows],
           "file": [fat[(s["repository"], file_path(s["file"]))] for s in rows],
           "line": [s.get("start_line") or 0 for s in rows],
           "parent": [at.get(s["id"].split("#")[0], -1) if "#" in s["id"] else -1 for s in rows],
           "edges": flat, "site": site}
    (output_dir / CODE_GRAPH).write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return CODE_GRAPH


def _write_file_graph(output_dir: Path, repos: list[str], symbols: list[dict], sym_module: dict[str, str], rels: list[dict]) -> str:
    """The module graph one level down: every source file with symbols, and the links between files (grouped by the file that
    declares each end). Files are [repository index, path, symbols, module index or -1]; edges [source, target, type, count, evidence].
    A target that no file declares (a library or JDK type) has no edge."""
    file_of = {s["id"]: (s["repository"], file_path(s["file"])) for s in symbols}
    counts: Counter = Counter()
    mods: dict[tuple[str, str], str] = {}
    for s in symbols:
        key = file_of[s["id"]]
        counts[key] += 1
        if s["id"] in sym_module:
            mods[key] = sym_module[s["id"]]
    files = sorted(counts)
    module_ids = sorted(set(mods.values()))
    at = {f: i for i, f in enumerate(files)}
    mat = {m: i for i, m in enumerate(module_ids)}
    edges: Counter = Counter()
    for r in rels:
        if r["type"] in SKIP_EDGE_TYPES:
            continue
        a, b = file_of.get(r["source"]), file_of.get(r["target"])
        if a and b and a != b:
            edges[(at[a], at[b], r["type"], r.get("evidence_type") or "resolved")] += 1
    doc = {"repos": repos, "modules": module_ids,
           "files": [[repos.index(repo), path, counts[(repo, path)], mat.get(mods.get((repo, path), ""), -1)] for repo, path in files],
           "edges": [[s, t, ty, n, ev] for (s, t, ty, ev), n in sorted(edges.items())]}
    (output_dir / FILE_GRAPH).write_text(jsonfmt.dumps(doc), encoding="utf-8")
    return FILE_GRAPH


def _write_module_graph(output_dir: Path, modules: list[dict], addons: list[dict],
                        sym_module: dict[str, str], rels: list[dict]) -> str:
    addon_module = {a["id"]: a["module"] for a in addons if a.get("module")}
    known = {m["id"] for m in modules}

    def module_of(entity: str) -> str | None:
        if entity in sym_module:
            return sym_module[entity]
        if entity in known:
            return entity
        return addon_module.get(entity)

    counts: Counter = Counter()
    for r in rels:
        if r["type"] in SKIP_EDGE_TYPES or r["type"] in TYPE_FLOW_TYPES:     # type flow stays in the code explorer; the module graph is unchanged
            continue
        s, t = module_of(r["source"]), module_of(r["target"])
        if s and t and s != t:
            counts[(s, t, r["type"], r.get("evidence_type") or "resolved")] += 1
    nodes = sorted({n for s, t, _, _ in counts for n in (s, t)})
    at = {n: i for i, n in enumerate(nodes)}
    edges = [[at[s], at[t], ty, n, ev] for (s, t, ty, ev), n in sorted(counts.items())]
    (output_dir / MODULE_GRAPH).write_text(
        jsonfmt.dumps({"nodes": nodes, "edges": edges}), encoding="utf-8")
    return MODULE_GRAPH


def _read(dataset: Path, kind: str, repo: str) -> list[dict]:
    """Rows of one kind and repository, from either the old single file or the shard directory."""
    paths = [dataset / kind / f"{repo}.jsonl"] if (dataset / kind / f"{repo}.jsonl").is_file() \
        else sorted((dataset / kind / repo).glob("*.jsonl"))
    return [json.loads(l) for p in paths for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]


def _jsonl(dataset: Path, name: str) -> list[dict]:
    p = dataset / name
    return [json.loads(l) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()] if p.is_file() else []


def reshard(dataset: Path) -> list[str]:
    """Rewrite symbols and relationships of an existing dataset into module shards."""
    import hashlib
    import shutil
    repos = [r["name"] for r in _jsonl(dataset, "repos.jsonl")]
    symbols = [s for r in repos for s in _read(dataset, "symbols", r)]
    rels = [x for r in repos for x in _read(dataset, "relationships", r)]
    for kind in KINDS + ("shards",):
        shutil.rmtree(dataset / kind, ignore_errors=True)
    for kind in ("symbols", "relationships"):
        for r in repos:
            (dataset / kind / f"{r}.jsonl").unlink(missing_ok=True)
    names = write_module_shards(dataset, repos, _jsonl(dataset, "modules.jsonl"), _jsonl(dataset, "addons.jsonl"), symbols, rels)
    mpath = dataset / "manifest.json"
    manifest = json.loads(mpath.read_text(encoding="utf-8"))
    stale = lambda n: n.split("/")[0] in KINDS + ("shards", "parquet") or n in (MODULE_GRAPH, FILE_GRAPH, CODE_GRAPH)
    manifest["chunks"] = [c for c in manifest["chunks"] if not stale(c)] + names
    manifest["inventory"] = [i for i in manifest["inventory"] if not stale(i["name"])] + [
        {"name": n, "items": 0, "size_bytes": (dataset / n).stat().st_size,
         "sha256": hashlib.sha256((dataset / n).read_bytes()).hexdigest()} for n in names]
    mpath.write_text(jsonfmt.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    return names

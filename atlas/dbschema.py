"""The database tables a repository defines, and how they relate.

Tables are read from the source, not from a running database: ``.script`` and ``.sql`` files (HSQLDB scripts, Flyway migrations) and the
``CREATE TABLE`` strings in Java classes (adjacent string pieces joined). Each table has its columns (type, key, nullability, default), the
files that define it and the class that reads and writes it. Edges are *declared* when a ``REFERENCES`` or ``FOREIGN KEY`` says so, and
*inferred* when a column is named like another table's key (``SOURCEHISTORYID`` and ``HISTORYID``). ZAP's core schema declares almost nothing,
so most of its edges are inferred, and the page says which are which.

``db_schema.json`` is ``{"schemas": [{"id", "repository", "title", "tables": [...], "edges": [...]}]}``.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from atlas import jsonfmt

DB_SCHEMA = "db_schema.json"
# Repositories read, and the title of the schema each holds. The add-ons' tables (zap-extensions) are a later phase.
DB_REPOS = {"zaproxy": "ZAP core"}

_CREATE = re.compile(r"create\s+(?:cached\s+|memory\s+|text\s+)?table\s+(?:if\s+not\s+exists\s+)?([\w.\"`]+)\s*\(", re.I)
_JAVA_STR = re.compile(r'"((?:[^"\\]|\\.)*)"')
_KEYWORDS = {"not", "null", "default", "primary", "generated", "references", "unique", "check", "constraint", "auto_increment", "identity"}
_SKIP_DIRS = {"build", "bin", "node_modules", ".git", "test", "generated"}


def _join_literals(text: str) -> list[str]:
    """Java string literals joined where one follows the other with a ``+``; each run is one SQL text."""
    out, cur, end = [], [], -1
    for m in _JAVA_STR.finditer(text):
        if cur and re.fullmatch(r"\s*\+\s*", text[end:m.start()]):
            cur.append(m.group(1))
        else:
            if cur:
                out.append("".join(cur))
            cur = [m.group(1)]
        end = m.end()
    if cur:
        out.append("".join(cur))
    return [s.encode().decode("unicode_escape", errors="ignore") if "\\" in s else s for s in out]


def _split_top(body: str) -> list[str]:
    """Split on commas outside parentheses and quotes."""
    parts, depth, cur, quote = [], 0, [], ""
    for ch in body:
        if quote:
            cur.append(ch)
            quote = "" if ch == quote else quote
        elif ch in "'\"`":
            quote = ch
            cur.append(ch)
        elif ch == "(":
            depth += 1
            cur.append(ch)
        elif ch == ")":
            depth -= 1
            cur.append(ch)
        elif ch == "," and depth == 0:
            parts.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    if "".join(cur).strip():
        parts.append("".join(cur).strip())
    return parts


def _name(raw: str) -> str:
    return raw.strip('"`[]').split(".")[-1].strip('"`').upper()


def _body(sql: str, start: int) -> str:
    """The text between the parenthesis that opens at ``start - 1`` and its match."""
    depth, i = 1, start
    while i < len(sql) and depth:
        depth += (sql[i] == "(") - (sql[i] == ")")
        i += 1
    return sql[start:i - 1]


def parse_create(sql: str) -> list[dict]:
    """Every ``CREATE TABLE`` in ``sql``: ``{name, columns: [{name, type, pk, nullable, identity, default}], references: [...]}``."""
    tables = []
    for m in _CREATE.finditer(sql):
        cols, refs, pk_cols = [], [], []
        for item in _split_top(_body(sql, m.end())):
            head = item.split(None, 1)[0].lower() if item.split() else ""
            if head in ("primary", "foreign", "constraint", "unique", "key", "index", "check"):
                fk = re.search(r"foreign\s+key\s*\(([^)]*)\)\s*references\s+([\w.\"`]+)\s*\(([^)]*)\)", item, re.I)
                if fk:
                    refs.append({"columns": [_name(c) for c in fk.group(1).split(",")], "table": _name(fk.group(2)),
                                 "to": [_name(c) for c in fk.group(3).split(",")]})
                pk = re.search(r"primary\s+key\s*\(([^)]*)\)", item, re.I)
                if pk:
                    pk_cols += [_name(c) for c in pk.group(1).split(",")]
                continue
            words = item.split()
            name = _name(words[0])
            rest = item[len(words[0]):].strip()
            tm = re.match(r"([A-Za-z_]+(?:\s*\([^)]*\))?)", rest)
            ctype = re.sub(r"\s+", "", tm.group(1)).upper() if tm else ""
            default = re.search(r"default\s+(.+?)(?=\s+(?:not\s+null|null|primary|generated|references|unique)\b|$)", rest, re.I)
            ref = re.search(r"references\s+([\w.\"`]+)\s*\(([^)]*)\)", rest, re.I)
            pk = bool(re.search(r"primary\s+key", rest, re.I))
            cols.append({"name": name, "type": ctype, "pk": pk, "nullable": not (pk or re.search(r"not\s+null", rest, re.I)),
                         "identity": bool(re.search(r"generated\s+.*identity|auto_increment|\bidentity\b|autoincrement", rest, re.I)),
                         "default": default.group(1).strip() if default else None})
            if ref:
                refs.append({"columns": [name], "table": _name(ref.group(1)), "to": [_name(c) for c in ref.group(2).split(",")]})
        for c in cols:
            if c["name"] in pk_cols:
                c["pk"], c["nullable"] = True, False
        tables.append({"name": _name(m.group(1)), "columns": cols, "references": refs})
    return tables


def _candidates(repo_path: Path) -> list[Path]:
    out = []
    for p in repo_path.rglob("*"):
        if not p.is_file() or any(part in _SKIP_DIRS for part in p.relative_to(repo_path).parts[:-1]):
            continue
        if p.suffix in (".script", ".sql") or p.suffix == ".java":     # not .schema: that is a MySQL dump that also holds add-on tables
            out.append(p)
    return sorted(out)


def build_schema(repo_name: str, files: dict[str, str], title: str) -> dict:
    """``files`` maps a repository-relative path to its text."""
    found: dict[str, dict] = {}
    for path, text in sorted(files.items()):
        statements = _join_literals(text) if path.endswith(".java") else [text]
        for sql in statements:
            for t in parse_create(sql):
                cur = found.get(t["name"])
                if cur is None:
                    found[t["name"]] = {**t, "files": [path]}
                else:
                    if path not in cur["files"]:
                        cur["files"].append(path)
                    if len(t["columns"]) > len(cur["columns"]):
                        cur["columns"], cur["references"] = t["columns"], t["references"]
    java = {p: text for p, text in files.items() if p.endswith(".java")}
    for name, t in found.items():
        users = [p for p, text in java.items() if re.search(rf"\b(?:from|into|update|table|join)\s+{name}\b", text, re.I)]
        stem = name.replace("_", "").lower()      # ParosTableScan for SCAN, ParosTableAlertTag for ALERT_TAG
        named = next((p for want in (f"parostable{stem}", f"table{stem}") for p in java if Path(p).stem.lower() == want), None)   # the implementation first, then the interface
        t["owner"] = named or next((p for p in users if "/db/" in p and Path(p).name.startswith(("Paros", "Table"))), users[0] if users else None)
    # Edges: declared first, then inferred from column names like another table's key.
    edges: dict[tuple[str, str], dict] = {}
    keys = {n: [c["name"] for c in t["columns"] if c["pk"] or c["identity"]] for n, t in found.items()}
    for n, t in found.items():
        for r in t["references"]:
            if r["table"] in found and r["table"] != n:
                e = edges.setdefault((n, r["table"]), {"from": n, "to": r["table"], "kind": "declared", "columns": []})
                e["kind"] = "declared"
                e["columns"] += [[a, b] for a, b in zip(r["columns"], r["to"])]
    for n, t in found.items():
        own = set(keys[n])
        for c in t["columns"]:
            if c["name"] in own:
                continue
            for other, ks in keys.items():
                if other == n:
                    continue
                for k in ks:
                    flat = c["name"].replace("_", "")
                    if len(k) <= 2 or not (flat == k.replace("_", "") or flat.endswith(k.replace("_", ""))):
                        continue
                    e = edges.setdefault((n, other), {"from": n, "to": other, "kind": "inferred", "columns": []})
                    if e["kind"] == "inferred" and [c["name"], k] not in e["columns"]:
                        e["columns"].append([c["name"], k])
    tables = [{"id": f"table:{repo_name}:{n}", "name": n, "files": t["files"], "owner": t["owner"],
               "columns": t["columns"]} for n, t in sorted(found.items())]
    ids = {t["name"]: t["id"] for t in tables}
    return {"id": repo_name, "repository": repo_name, "title": title, "tables": tables,
            "edges": [{**e, "from": ids[e["from"]], "to": ids[e["to"]]} for e in sorted(edges.values(), key=lambda e: (e["from"], e["to"]))]}


def discover_db_schema(repo_name: str, repo_path: Path) -> dict | None:
    if repo_name not in DB_REPOS:
        return None
    files = {}
    for p in _candidates(repo_path):
        try:
            text = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        if re.search(r"create\s+(?:cached\s+|memory\s+|text\s+)?table|create\s+cached", text, re.I) or (p.suffix == ".java" and "/db/" in p.as_posix()):
            files[p.relative_to(repo_path).as_posix()] = text
    schema = build_schema(repo_name, files, DB_REPOS[repo_name])
    return schema if schema["tables"] else None


def write_db_schema(output_dir: Path, schemas: list[dict]) -> str:
    (output_dir / DB_SCHEMA).write_text(jsonfmt.dumps({"schemas": sorted(schemas, key=lambda s: s["id"])}, ensure_ascii=False), encoding="utf-8")
    return DB_SCHEMA


def rebuild_from_shards(dataset: Path) -> str:
    """Nothing to recompute from shards: keep the file the last full run wrote."""
    return DB_SCHEMA if (dataset / DB_SCHEMA).exists() else ""

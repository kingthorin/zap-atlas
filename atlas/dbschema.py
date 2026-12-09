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
# Repositories read. ZAP core is one schema; zap-extensions holds one schema per add-on (``addOns/<name>``), each created by that add-on.
CORE_REPO = "zaproxy"
DB_REPOS = {CORE_REPO: "ZAP core", "zap-extensions": ""}

_CREATE = re.compile(r"create\s+(?:cached\s+|memory\s+|text\s+)?table\s+(?:if\s+not\s+exists\s+)?([\w.\"`]+)\s*\(", re.I)
_JAVA_STR = re.compile(r'"((?:[^"\\]|\\.)*)"')
_KEYWORDS = {"not", "null", "default", "primary", "generated", "references", "unique", "check", "constraint", "auto_increment", "identity"}
_SKIP_DIRS = {"build", "bin", "node_modules", ".git", "test", "generated"}


def _natural(path: str) -> list:
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", path)]       # V2 before V10


_ALTER_ADD = re.compile(r"alter\s+table\s+([\w.\"`]+)\s+add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(.+?)(?:;|$)", re.I | re.S)


def parse_alters(sql: str) -> list[tuple[str, dict]]:
    """``ALTER TABLE t ADD COLUMN c ...`` as (table, column) pairs; other alterations are ignored."""
    out = []
    for m in _ALTER_ADD.finditer(sql):
        item = re.sub(r"\s+(before|after)\s+.*$", "", m.group(2).strip(), flags=re.I | re.S)
        if re.match(r"(constraint|primary|foreign|unique|index|key)\b", item, re.I):
            continue
        t = parse_create(f"CREATE TABLE x ({item})")
        if t and t[0]["columns"]:
            out.append((_name(m.group(1)), t[0]["columns"][0]))
    return out


_CONSTANT = re.compile(r'\bstatic\s+final\s+String\s+(\w+)\s*=\s*"([^"\\]*)"\s*;')


def _join_literals(text: str) -> list[str]:
    """Java string literals joined where one follows the other with a ``+``; each run is one SQL text.
    A ``static final String`` constant between two literals (``"CREATE TABLE " + TABLE + " ("``) is replaced by its value."""
    for name, value in _CONSTANT.findall(text):
        text = re.sub(rf'"\s*\+\s*{name}\s*\+\s*"', lambda _m, v=value: v, text)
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
    return raw.strip().strip('"`[]').split(".")[-1].strip().strip('"`').upper()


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


def _infer(src: dict, dst: dict, edges: dict, same: bool) -> None:
    """Inferred edges from the columns of ``src`` tables to the key columns of ``dst`` tables (name -> {"id", "keys"})."""
    for n, t in src.items():
        own = {c["name"] for c in t["columns"] if c["pk"] or c["identity"]}      # a table's own key does not point at another table's
        for c in t["columns"]:
            if c["name"] in own:
                continue
            if same and c["name"].replace("_", "") == "PARENTID":                # STRUCTURE.PARENTID -> STRUCTURE.STRUCTUREID: a tree in one table
                key = next((k for k in sorted(own) if k.replace("_", "") in (n.replace("_", "") + "ID", "ID")), None)
                if key:
                    e = edges.setdefault((t["id"], t["id"]), {"from": t["id"], "to": t["id"], "kind": "inferred", "columns": []})
                    if [c["name"], key] not in e["columns"]:
                        e["columns"].append([c["name"], key])
                continue
            flat = c["name"].replace("_", "")
            for other, d in dst.items():
                if other == n:                         # a table of the same name (an add-on keeping its own ALERT) is not a link to core's
                    continue
                stem = flat[:-2] if flat.endswith("ID") else ""
                if len(stem) > 2 and "ID" in d["keys"] and other.replace("_", "").endswith(stem):    # STEPID -> AUTHHELPER_DIAGNOSTIC_STEP.ID
                    e = edges.setdefault((t["id"], d["id"]), {"from": t["id"], "to": d["id"], "kind": "inferred", "columns": []})
                    if e["kind"] == "inferred" and [c["name"], "ID"] not in e["columns"]:
                        e["columns"].append([c["name"], "ID"])
                for k in d["keys"]:
                    kf = k.replace("_", "")
                    if len(kf) <= 2 or not (flat == kf or flat.endswith(kf)):
                        continue
                    e = edges.setdefault((t["id"], d["id"]), {"from": t["id"], "to": d["id"], "kind": "inferred", "columns": []})
                    if e["kind"] == "inferred" and [c["name"], k] not in e["columns"]:
                        e["columns"].append([c["name"], k])


def build_schema(schema_id: str, repo_name: str, files: dict[str, str], title: str, module: str | None = None) -> dict:
    """``files`` maps a repository-relative path to its text."""
    found: dict[str, dict] = {}
    for path in sorted(files, key=_natural):
        text = files[path]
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
            for table, col in parse_alters(sql):
                cur = found.get(table)
                if cur and all(c["name"] != col["name"] for c in cur["columns"]):
                    cur["columns"].append(col)
                    if path not in cur["files"]:
                        cur["files"].append(path)
        if path.endswith(".sql"):                  # a migration that drops a table (a stub it created only to copy from) leaves it out
            for m in re.finditer(r'drop\s+table\s+(?:if\s+exists\s+)?["`]?(\w+)["`]?', text, re.I):
                found.pop(m.group(1).upper(), None)
            for m in re.finditer(r'alter\s+table\s+["`]?(\w+)["`]?\s+drop\s+column\s+(?:if\s+exists\s+)?["`]?(\w+)["`]?', text, re.I):
                cur = found.get(m.group(1).upper())
                if cur:
                    cur["columns"] = [c for c in cur["columns"] if c["name"] != m.group(2).upper()]
    java = {p: text for p, text in files.items() if p.endswith(".java")}
    for name, t in found.items():
        t["id"] = f"table:{schema_id}:{name}"
        users = [p for p, text in java.items() if re.search(rf"\b(?:from|into|update|table|join)\s+{name}\b", text, re.I)]
        stem = name.replace("_", "").lower()      # ParosTableScan for SCAN, ParosTableAlertTag for ALERT_TAG
        named = next((p for want in (f"parostable{stem}", f"table{stem}") for p in java if Path(p).stem.lower() == want), None)   # the implementation first, then the interface
        t["owner"] = named or next((p for p in users if "/db/" in p and Path(p).name.startswith(("Paros", "Table"))), users[0] if users else None)
    edges: dict[tuple[str, str], dict] = {}
    for n, t in found.items():                      # declared
        for r in t["references"]:
            if r["table"] in found and r["table"] != n:
                e = edges.setdefault((t["id"], found[r["table"]]["id"]), {"from": t["id"], "to": found[r["table"]]["id"], "kind": "declared", "columns": []})
                e["kind"] = "declared"
                e["columns"] += [[a, b] for a, b in zip(r["columns"], r["to"])]
    keys = {n: {"id": t["id"], "keys": [c["name"] for c in t["columns"] if c["pk"] or c["identity"]]} for n, t in found.items()}
    _infer(found, keys, edges, True)
    tables = [{"id": t["id"], "name": n, "files": t["files"], "owner": t["owner"], "columns": t["columns"],
               "references": [r for r in t["references"] if r["table"] not in found]} for n, t in sorted(found.items())]
    return {"id": schema_id, "repository": repo_name, "title": title, **({"module": module} if module else {}), "tables": tables,
            "edges": sorted(edges.values(), key=lambda e: (e["from"], e["to"]))}


def link_schemas(schemas: list[dict]) -> list[dict]:
    """Edges from an add-on's tables to core tables: declared when a ``REFERENCES`` names one, inferred from key-like column names.
    A core table named in an add-on's edge is not copied; the page draws a stub from the core schema."""
    core = next((s for s in schemas if s["id"] == CORE_REPO), None)
    if not core:
        return schemas
    by_name = {t["name"]: t for t in core["tables"]}
    dst = {t["name"]: {"id": t["id"], "keys": [c["name"] for c in t["columns"] if c["pk"] or c["identity"]]} for t in core["tables"]}
    for s in schemas:
        if s is core:
            continue
        edges = {(e["from"], e["to"]): e for e in s["edges"]}
        for t in s["tables"]:
            for r in t["references"]:
                hit = by_name.get(r["table"])
                if hit:
                    e = edges.setdefault((t["id"], hit["id"]), {"from": t["id"], "to": hit["id"], "kind": "declared", "columns": []})
                    e["kind"] = "declared"
                    e["columns"] += [[a, b] for a, b in zip(r["columns"], r["to"])]
        own = {t["name"]: {**t} for t in s["tables"]}
        _infer(own, dst, edges, False)
        s["edges"] = sorted(edges.values(), key=lambda e: (e["from"], e["to"]))
    return schemas


def _find_owners(schema: dict, repo_path: Path, addon_dir: str) -> None:
    """For tables no scanned class names (Flyway add-ons), the add-on class that mentions the table in a SQL statement or query."""
    missing = [t for t in schema["tables"] if not t["owner"]]
    if not missing:
        return
    java = {}
    for p in sorted((repo_path / addon_dir / "src" / "main").rglob("*.java")):
        try:
            java[p.relative_to(repo_path).as_posix()] = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            pass
    for t in missing:
        pat = re.compile(rf"[\"'`\s]{t['name']}[\"'`\s)]", re.I)
        hits = [p for p, text in java.items() if pat.search(text)]
        if hits:
            t["owner"] = min(hits, key=lambda p: (not Path(p).stem.lower().endswith(("dao", "table", "db", "database", "store", "repository")), len(p)))


def _addon_dir(path: str) -> str:
    return "/".join(path.split("/")[:2])


def discover_db_schemas(repo_name: str, repo_path: Path) -> list[dict]:
    if repo_name not in DB_REPOS:
        return []
    files = {}
    for p in _candidates(repo_path):
        try:
            text = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        rel = p.relative_to(repo_path).as_posix()
        if repo_name != CORE_REPO and not rel.startswith("addOns/"):
            continue
        if re.search(r"create\s+(?:cached\s+|memory\s+|text\s+)?table|alter\s+table", text, re.I) or (p.suffix == ".java" and "/db/" in p.as_posix()):
            files[rel] = text
    if repo_name == CORE_REPO:
        s = build_schema(repo_name, repo_name, files, DB_REPOS[repo_name])
        return [s] if s["tables"] else []
    out = []
    for d in sorted({_addon_dir(p) for p in files}):
        group = {p: t for p, t in files.items() if _addon_dir(p) == d}
        s = build_schema(f"{repo_name}:{d.split('/')[-1]}", repo_name, group, d.split("/")[-1], f"module:{repo_name}:{d}")
        if s["tables"]:
            _find_owners(s, repo_path, d)
            out.append(s)
    return out


def write_db_schema(output_dir: Path, schemas: list[dict]) -> str:
    linked = link_schemas([s for s in sorted(schemas, key=lambda s: (s["id"] != CORE_REPO, s["id"]))])
    (output_dir / DB_SCHEMA).write_text(jsonfmt.dumps({"schemas": linked}, ensure_ascii=False), encoding="utf-8")
    return DB_SCHEMA


def rebuild_from_shards(dataset: Path) -> str:
    """Nothing to recompute from shards: keep the file the last full run wrote."""
    return DB_SCHEMA if (dataset / DB_SCHEMA).exists() else ""

from atlas.extension_points import build_extension_points

MODULES = [{"id": "module:core:zap", "repository": "core", "path": "zap"},
           {"id": "module:ext:addOns/a", "repository": "ext", "path": "addOns/a"},
           {"id": "module:ext:addOns/b", "repository": "ext", "path": "addOns/b"}]
SYMBOLS = [{"id": "symbol:core:p.Base", "repository": "core", "file": "file:core:abc:zap/src/p/Base.java", "kind": "class", "qualified_name": "p.Base"},
           {"id": "symbol:core:p.Base#m", "repository": "core", "file": "file:core:abc:zap/src/p/Base.java", "kind": "method", "qualified_name": "p.Base#m"},
           {"id": "symbol:core:p.Inner", "repository": "core", "file": "file:core:abc:zap/src/p/Inner.java", "kind": "class", "qualified_name": "p.Inner"}]


def rel(source, target, type_="EXTENDS", repo="ext", file="addOns/a/src/A.java", evidence="resolved"):
    return {"source": source, "target": target, "type": type_, "repository": repo, "source_file": file, "evidence_type": evidence}


def test_counts_only_resolved_links_between_different_modules_to_types():
    rels = [rel("symbol:ext:a.One", "symbol:core:p.Base"),
            rel("symbol:ext:b.Two", "symbol:core:p.Base", "IMPLEMENTS", file="addOns/b/src/B.java"),
            rel("symbol:ext:a.Three", "symbol:core:p.Base", evidence="syntactic"),          # unresolved: skipped
            rel("symbol:ext:a.Four", "symbol:core:p.Base#m"),                                # a method, not a type
            rel("symbol:core:p.Sub", "symbol:core:p.Inner", repo="core", file="zap/src/p/Sub.java"),   # same module
            rel("symbol:ext:a.Five", "symbol:core:p.Missing")]                               # unknown target
    points = build_extension_points(MODULES, SYMBOLS, rels)["points"]
    assert [p["id"] for p in points] == ["symbol:core:p.Base"]
    p = points[0]
    assert p["name"] == "Base" and p["module"] == "module:core:zap"
    assert p["users"] == [["symbol:ext:a.One", "module:ext:addOns/a", "EXTENDS"], ["symbol:ext:b.Two", "module:ext:addOns/b", "IMPLEMENTS"]]

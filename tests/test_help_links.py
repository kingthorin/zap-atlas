from atlas.help_links import build_help_links


def test_keeps_each_help_page_link_once_and_ignores_everything_else():
    rels = [{"source": "doc:r:a.html", "target": "doc:r:b.html", "type": "REFERENCES"},
            {"source": "doc:r:a.html", "target": "doc:r:b.html", "type": "REFERENCES"},
            {"source": "doc:r:a.html", "target": "doc:r:a.html", "type": "REFERENCES"},
            {"source": "doc:r:a.html", "target": "symbol:r:X", "type": "REFERENCES"},
            {"source": "symbol:r:X", "target": "symbol:r:Y", "type": "CALLS"}]
    assert build_help_links(rels) == {"links": [["doc:r:a.html", "doc:r:b.html"]]}

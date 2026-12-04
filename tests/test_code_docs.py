from atlas.code_docs import build_code_docs, kind_of

MODULES = [{"id": "module:r:addOns/a", "repository": "r", "path": "addOns/a"}]
J = "addOns/a/src/main/java/A.java"
H = "addOns/a/src/main/javahelp/org/x/help/contents/a.html"


def test_kinds():
    assert kind_of(J) == "code" and kind_of(H) == "help"
    assert kind_of("addOns/a/src/test/java/ATest.java") == ""
    assert kind_of("addOns/a/src/main/javahelp/org/x/help_fr_FR/contents/a.html") == ""
    assert kind_of("addOns/a/src/main/javahelp/org/x/help/map.jhm") == ""
    assert kind_of("addOns/a/CHANGELOG.md") == ""


def test_counts_commits_per_month_with_both():
    commits = [{"id": f"commit:r:{i}", "committer_date": d} for i, d in enumerate(["2024-01-05T00:00:00Z", "2024-01-20T00:00:00Z", "2024-02-02T00:00:00Z"])]
    changes = [{"commit": "commit:r:0", "repository": "r", "path": J, "change_type": "M"},
               {"commit": "commit:r:1", "repository": "r", "path": J, "change_type": "M"},
               {"commit": "commit:r:1", "repository": "r", "path": H, "change_type": "M"},
               {"commit": "commit:r:2", "repository": "r", "path": H, "change_type": "M"},
               {"commit": "commit:r:2", "repository": "r", "path": "addOns/a/CHANGELOG.md", "change_type": "M"}]
    assert build_code_docs(MODULES, commits, changes) == {"module:r:addOns/a": {"2024-01": [2, 1, 1], "2024-02": [0, 1, 0]}}

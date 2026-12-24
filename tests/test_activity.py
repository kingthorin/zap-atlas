import json

from atlas.activity import build_file_authors, build_section_timeline, build_activity, build_module_timeline, rebuild_from_shards

MODULES = [{"id": "module:r:addOns/a", "repository": "r", "path": "addOns/a"},
           {"id": "module:r:addOns", "repository": "r", "path": "addOns"},
           {"id": "module:s:addOns/a", "repository": "s", "path": "addOns/a"}]
COMMITS = [{"id": f"commit:r:{n}", "repository": "r", "committer_date": d} for n, d in
           (("1", "2020-01-05T10:00:00Z"), ("2", "2022-06-01T10:00:00Z"), ("3", "2023-03-03T10:00:00Z"), ("4", "2024-04-04T10:00:00Z"))]


def _fc(commit, path, add=0, dele=0, repo="r", kind="M", old=None):
    return {"commit": f"commit:r:{commit}", "repository": repo, "path": path, "additions": add, "deletions": dele,
            "change_type": kind, "old_path": old}


def test_first_last_commits_and_lines_per_module_with_longest_prefix():
    files = [_fc("1", "addOns/a/src/A.java", 10, 0), _fc("1", "addOns/a/src/B.java", 5, 1),   # one commit, two files
             _fc("3", "addOns/a/x.md", 0, 4), _fc("2", "addOns/other/y.md", 7, 0),            # other -> the parent module
             _fc("2", "elsewhere/z.txt", 1, 1), _fc("2", "addOns/a/q", 1, 1, repo="nope")]    # no module / unknown repository
    mods, _ = build_activity(MODULES, COMMITS, files)
    assert mods["module:r:addOns/a"] == {"first": "2020-01-05", "last": "2023-03-03", "commits": 2, "lines": 20}
    assert mods["module:r:addOns"] == {"first": "2022-06-01", "last": "2022-06-01", "commits": 1, "lines": 7}
    assert set(mods) == {"module:r:addOns/a", "module:r:addOns"}


def test_renamed_files_keep_their_history_and_move_it_to_the_new_module():
    files = [_fc("1", "src/Old.java", 10, 0, kind="A"),                                  # 2020, before the move
             _fc("3", "addOns/a/New.java", 0, 0, kind="R", old="src/Old.java"),          # 2023: moved into the module
             _fc("4", "addOns/a/New.java", 2, 1)]
    mods, per_file = build_activity(MODULES, COMMITS, files, {"r": {"addOns/a/New.java"}})
    assert mods["module:r:addOns/a"] == {"first": "2020-01-05", "last": "2024-04-04", "commits": 3, "lines": 13}
    assert per_file == {"r": {"addOns/a/New.java": ["2020-01-05", "2024-04-04", 3, 13]}}


def test_a_name_added_again_later_is_a_new_file():
    files = [_fc("1", "addOns/a/T.java", 4, 0, kind="A"), _fc("2", "addOns/a/T.java", 0, 4, kind="D"),
             _fc("3", "addOns/a/T.java", 6, 0, kind="A")]
    _, per_file = build_activity(MODULES, COMMITS, files, {"r": {"addOns/a/T.java"}})
    # credited to the one path; the point is that nothing is lost or duplicated by the add/delete/add sequence
    assert per_file["r"]["addOns/a/T.java"][2] == 3


def test_file_activity_covers_only_requested_files():
    _, per_file = build_activity(MODULES, COMMITS, [_fc("1", "addOns/a/A.java", 1, 1), _fc("1", "addOns/a/B.txt", 1, 1)], {"r": {"addOns/a/A.java"}})
    assert list(per_file["r"]) == ["addOns/a/A.java"]


def test_file_authors_rank_by_commits_and_skip_redacted_names():
    commits = [{**c, "author_name": a} for c, a in zip(COMMITS, ("Ann", "Ben", "Ann", "x-redacted-email"))]
    files = [_fc(n, "addOns/a/A.java", 1, 0) for n in "1234"] + [_fc("1", "addOns/a/B.java", 1, 0)]
    authors = build_file_authors(commits, files, {"r": {"addOns/a/A.java"}})
    assert authors == {"r": {"addOns/a/A.java": [["Ann", 2], ["Ben", 1]]}}


def test_rebuild_from_shards(tmp_path):
    (tmp_path / "modules.jsonl").write_text("".join(json.dumps(r) + "\n" for r in MODULES))
    for kind, rows in (("commits", [COMMITS[0]]), ("files", [_fc("1", "addOns/a/A.java", 3, 2)]),
                       ("symbols", [{"repository": "r", "file": "file:r:sha:addOns/a/A.java"}])):
        (tmp_path / kind / "r").mkdir(parents=True)
        (tmp_path / kind / "r" / "2020.jsonl").write_text(json.dumps(rows[0]) + "\n")
    assert rebuild_from_shards(tmp_path) == ["module_activity.json", "file_activity.json", "file_authors.json", "timeline_modules.json", "timeline_sections.json", "migrations.json", "file_churn/r/2020.json"]
    assert json.loads((tmp_path / "module_activity.json").read_text())["module:r:addOns/a"]["lines"] == 5
    assert json.loads((tmp_path / "file_activity.json").read_text())["r"]["addOns/a/A.java"] == ["2020-01-05", "2020-01-05", 1, 5]


def test_module_timeline_counts_commits_authors_and_lines_per_month():
    commits = [dict(c, author_name=a) for c, a in zip(COMMITS, ("ann", "bob", "ann", "bob"))]
    files = [_fc("1", "addOns/a/A.java", 10, 1), _fc("1", "addOns/a/B.java", 5, 0),          # one commit, two files: counts once
             _fc("3", "addOns/a/A.java", 0, 4), _fc("3", "addOns/other/C.java", 2, 0),        # 2023-03: a, and the parent module
             _fc("4", "src/Old.java", 0, 0, kind="R", old="src/Gone.java"), _fc("2", "src/Gone.java", 3, 3)]
    out = build_module_timeline(MODULES, commits, files)
    assert out["module:r:addOns/a"] == {"2020-01": [1, 1, 15, 1], "2023-03": [1, 1, 0, 4]}
    assert out["module:r:addOns"] == {"2023-03": [1, 1, 2, 0]}


def test_section_timeline_has_directory_prefixes_and_languages():
    files = [_fc("1", "addOns/a/src/A.java", 10, 0), _fc("1", "addOns/a/b.md", 2, 1), _fc("2", "top.txt", 1, 0)]
    out = build_section_timeline(COMMITS, files)
    assert out["lang:r:Java"] == {"2020-01": [1, 1, 10, 0]}
    assert out["lang:r:Markdown"] == {"2020-01": [1, 1, 2, 1]}
    assert "path:r:addOns" not in out          # below the 50 commit floor
    assert not any(k.endswith(":top.txt") for k in out)


def test_author_modules_counts_commits_per_author_module_and_month():
    from atlas.activity import build_author_modules
    commits = [{**c, "author_name": n} for c, n in zip(COMMITS, ("Ann", "Ann", "[email redacted]", "Bob"))]
    files = [_fc("1", "addOns/a/A.java", 1, 0), _fc("1", "addOns/a/B.java", 1, 0),      # one commit, two files: counted once
             _fc("2", "addOns/a/A.java", 1, 0), _fc("3", "addOns/a/A.java", 1, 0),      # redacted author: left out
             _fc("4", "addOns/other/x.md", 1, 0)]
    out = build_author_modules(MODULES, commits, files)
    assert out["2020"]["2020-01"] == [["Ann", "module:r:addOns/a", 1]]
    assert out["2022"]["2022-06"] == [["Ann", "module:r:addOns/a", 1]]
    assert "2023" not in out
    assert out["2024"]["2024-04"] == [["Bob", "module:r:addOns", 1]]


def test_commit_addons_lists_each_addon_a_commit_touched_by_year():
    from atlas.activity import build_commit_addons
    mods = [{"id": f"module:zap-extensions:{p}", "repository": "zap-extensions", "path": p} for p in ("addOns/a", "addOns/b", "addOns")]
    addons = [{"id": "addon:a", "module": mods[0]["id"]}, {"id": "addon:b", "module": mods[1]["id"]}]
    commits = [{"id": f"commit:zap-extensions:{n * 12}", "repository": "zap-extensions", "committer_date": d} for n, d in (("1", "2020-01-05T10:00:00Z"), ("2", "2021-02-01T10:00:00Z"))]
    fc = lambda n, path, repo="zap-extensions": {"commit": f"commit:zap-extensions:{n * 12}", "repository": repo, "path": path, "additions": 1, "deletions": 0, "change_type": "M", "old_path": None}
    files = [fc("1", "addOns/a/A.java"), fc("1", "addOns/b/B.java"), fc("1", "addOns/a/C.java"),     # two add-ons, a counted once
             fc("2", "addOns/other/x.md"), fc("2", "build.gradle")]                                  # not inside an add-on: left out
    assert build_commit_addons(mods, addons, commits, files) == {"2020": {"1" * 10: ["a", "b"]}}


def test_renames_list_each_move_once_with_old_and_new_path():
    from atlas.activity import build_renames
    files = [_fc("3", "b/New.java", kind="R", old="a/A.java"), _fc("3", "b/New.java", kind="R", old="a/A.java"),   # listed twice: once
             _fc("3", "b/Messages_de.properties", kind="R", old="a/Messages_de.properties"),                       # translation: left out
             _fc("2", "a/A.java"), _fc("4", "b/Same.java", kind="R", old="b/Same.java")]                            # not a move
    assert build_renames(COMMITS, files) == {"r": {"2023": [["2023-03-03", "a/A.java", "b/New.java", "3"]]}}


def test_migrations_pair_a_file_deleted_from_core_with_the_same_name_in_an_add_on():
    from atlas.activity import build_migrations
    modules = [{"id": "module:zap-extensions:addOns/ws", "path": "addOns/ws"}]
    addons = [{"id": "addon:ws", "module": "module:zap-extensions:addOns/ws"}]
    commits = [{"id": f"commit:{r}:{n}", "repository": r, "committer_date": d} for r, n, d in
               (("zaproxy", "1", "2013-01-10T00:00:00Z"), ("zap-extensions", "2", "2013-01-24T00:00:00Z"),
                ("zap-extensions", "3", "2020-01-01T00:00:00Z"), ("zaproxy", "4", "2013-01-10T00:00:00Z"))]
    files = [{"commit": "commit:zaproxy:1", "repository": "zaproxy", "path": "zap/src/org/Chan.java", "change_type": "D"},
             {"commit": "commit:zaproxy:4", "repository": "zaproxy", "path": "zap/src/org/Late.java", "change_type": "D"},     # added seven years later: not a move
             {"commit": "commit:zap-extensions:2", "repository": "zap-extensions", "path": "addOns/ws/src/Chan.java", "change_type": "A"},
             {"commit": "commit:zap-extensions:3", "repository": "zap-extensions", "path": "addOns/ws/src/Late.java", "change_type": "A"}]
    assert build_migrations(modules, addons, commits, files) == {"addon:ws": [["zap/src/org/Chan.java", "2013-01-10", "addOns/ws/src/Chan.java", "2013-01-24"]]}
    # core kept its copy for years after the add-on took over: still a move
    commits.append({"id": "commit:zaproxy:5", "repository": "zaproxy", "committer_date": "2023-01-10T00:00:00Z"})
    files.append({"commit": "commit:zaproxy:5", "repository": "zaproxy", "path": "zap/src/org/Late.java", "change_type": "D"})
    assert build_migrations(modules, addons, commits, files)["addon:ws"][-1] == ["zap/src/org/Late.java", "2023-01-10", "addOns/ws/src/Late.java", "2020-01-01"]


def test_file_churn_counts_commits_per_current_path_and_month():
    from atlas.activity import build_file_churn
    files = [_fc("1", "a/A.java"), _fc("1", "a/A.java"),                                  # one commit, listed twice: counts once
             _fc("2", "a/A.java"), _fc("2", "a/Messages_de.properties"), _fc("2", "a/i.png"),   # translation and binary: left out
             _fc("3", "a/New.java", kind="R", old="a/A.java")]                            # the rename: older changes belong to the new name
    out = build_file_churn(COMMITS, files)
    assert out["r"]["2023"] == {"a/New.java": {"03": 1}}
    assert out["r"]["2020"] == {"a/New.java": {"01": 1}} and out["r"]["2022"] == {"a/New.java": {"06": 1}}
    assert "a/Messages_de.properties" not in str(out)

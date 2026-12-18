from atlas.release_windows import build_core_windows

MS = [{"id": "m2", "kind": "core-release", "date": "2020-02-01T00:00:00Z"}, {"id": "m1", "kind": "core-release", "date": "2020-01-01T00:00:00Z"},
      {"id": "x", "kind": "addon-release", "date": "2020-01-15T00:00:00Z"}]


def _c(date, name, repo="zaproxy"):
    return {"repository": repo, "committer_date": date, "author_name": name}


def test_windows_split_commits_between_releases_and_skip_bots():
    commits = [_c("2019-12-01T00:00:00Z", "A"), _c("2020-01-01T00:00:00Z", "A"), _c("2020-01-10T00:00:00Z", "B"),
               _c("2020-01-11T00:00:00Z", "B"), _c("2020-01-12T00:00:00Z", "dependabot[bot]"), _c("2020-01-13T00:00:00Z", "C", "zap-extensions"),
               _c("2020-03-01T00:00:00Z", "A")]
    out = build_core_windows(MS, commits)
    assert out["m1"] == {"n": 2, "top": [["A", 2]], "by": {"A": 2}}
    assert out["m2"] == {"n": 3, "top": [["B", 2]], "by": {"B": 2}}


def test_windows_cover_other_repositories_and_skip_addon_releases():
    ms = [{"id": "h1", "kind": "hud-release", "repository": "zap-hud", "date": "2021-01-01T00:00:00Z"},
          {"id": "h2", "kind": "hud-release", "repository": "zap-hud", "date": "2021-06-01T00:00:00Z"},
          {"id": "a", "kind": "addon-release", "repository": "zap-extensions", "date": "2021-03-01T00:00:00Z"}]
    commits = [_c("2020-12-01T00:00:00Z", "A", "zap-hud"), _c("2021-02-01T00:00:00Z", "B", "zap-hud"), _c("2021-03-01T00:00:00Z", "C", "zaproxy")]
    out = build_core_windows(ms, commits)
    assert out == {"h1": {"n": 1, "top": [["A", 1]], "by": {"A": 1}}, "h2": {"n": 1, "top": [["B", 1]], "by": {"B": 1}}}


def test_windows_leave_merge_commits_out_of_who_wrote_what():
    ms = [{"id": "m1", "kind": "core-release", "date": "2020-01-31T00:00:00Z"}]
    merge = {**_c("2020-01-02T00:00:00Z", "Merger"), "parents": ["p1", "p2"]}
    commits = [merge, _c("2020-01-03T00:00:00Z", "Merger"), _c("2020-01-04T00:00:00Z", "Author"), _c("2020-01-05T00:00:00Z", "Author")]
    out = build_core_windows(ms, commits)
    assert out["m1"] == {"n": 4, "top": [["Author", 2], ["Merger", 1]], "by": {"Author": 2, "Merger": 1}}

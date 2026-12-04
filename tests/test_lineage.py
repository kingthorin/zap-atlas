from atlas.lineage import build_lineage


def commit(n, day):
    return {"id": f"commit:r:{n}", "committer_date": f"2024-01-{day:02d}T00:00:00Z"}


def change(n, path, kind="M", old=None):
    return {"commit": f"commit:r:{n}", "repository": "r", "path": path, "change_type": kind, "old_path": old}


def test_follows_a_rename_and_lists_files_that_change_together():
    commits = [commit(i, i) for i in range(1, 6)]
    changes = [change(1, "old/A.java", "A"), change(1, "B.java", "A"),
               change(2, "old/A.java"), change(2, "B.java"),
               change(3, "new/A.java", "R", "old/A.java"),
               change(4, "new/A.java"), change(4, "B.java"),
               change(5, "new/A.java"), change(5, "B.java"), change(5, "notes_fr_FR.png")]
    rows = build_lineage(commits, changes)["r"]
    a = rows["new/A.java"]
    assert a["commits"] == 5 and a["first"] == "2024-01-01" and a["last"] == "2024-01-05"
    assert a["names"] == [["old/A.java", "2024-01-01", "2024-01-02"]]
    assert a["with"] == [["B.java", 4]]
    assert "old/A.java" not in rows and "notes_fr_FR.png" not in rows


def test_large_commits_do_not_count_as_changing_together():
    commits = [commit(i, i) for i in range(1, 5)]
    changes = [change(i, f"f{j}.txt") for i in (1, 2, 3, 4) for j in range(40)]
    assert build_lineage(commits, changes) == {}          # no renames and no partners: nothing worth keeping


def test_a_deleted_file_with_a_rename_is_marked_deleted():
    commits = [commit(i, i) for i in range(1, 4)]
    changes = [change(1, "a.txt", "A"), change(2, "b.txt", "R", "a.txt"), change(3, "b.txt", "D")]
    row = build_lineage(commits, changes)["r"]["b.txt"]
    assert row["deleted"] == "2024-01-03" and row["names"] == [["a.txt", "2024-01-01", "2024-01-01"]]

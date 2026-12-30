from atlas.timings import Timings


def test_timings_are_listed_in_start_order_and_added_to_the_run_summary(tmp_path, monkeypatch, capsys):
    summary = tmp_path / "summary.md"
    summary.write_text("before\n")
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    timings = Timings()
    with timings.stage("outer"):
        with timings.stage("inner"):
            pass
    timings.report()
    text = summary.read_text()
    assert text.startswith("before\n### Data generation timings")
    assert text.index("| outer |") < text.index("| inner |")
    assert "| outer |" in capsys.readouterr().out

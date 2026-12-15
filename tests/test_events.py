import json

from atlas.events import load_events

GOOD = {"date": "2010-09-06", "title": "T", "description": "D", "source": {"label": "L", "url": "https://x.example/a"}}


def _write(tmp_path, events):
    p = tmp_path / "events.json"
    p.write_text(json.dumps({"events": events}))
    return p


def test_a_complete_event_is_kept_and_a_missing_file_gives_none(tmp_path):
    assert load_events(_write(tmp_path, [GOOD]))["events"] == [GOOD]
    assert load_events(tmp_path / "nope.json") == {"events": []}


def test_events_without_a_real_date_title_or_https_source_are_left_out_and_the_rest_sorted(tmp_path):
    bad = [{**GOOD, "date": "2010-02-30"}, {**GOOD, "date": "2010-09"}, {**GOOD, "title": ""}, {**GOOD, "source": {}},
           {**GOOD, "source": {"label": "L", "url": "http://x.example"}}]
    later = {**GOOD, "date": "2011-01-01", "title": "Later"}
    assert [e["title"] for e in load_events(_write(tmp_path, [later, *bad, GOOD]))["events"]] == ["T", "Later"]

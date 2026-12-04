import json

from atlas.aliases import load_aliases
from atlas.integrity import check_aliases


def test_load_cleans_names_and_defaults_the_display_to_the_first_name(tmp_path):
    f = tmp_path / "aliases.json"
    f.write_text(json.dumps({"people": [{"names": [" kingthorin ", "", "Rick M"]}, {"display": "Nobody", "names": []},
                                        {"display": "K (R)", "names": ["k"]}]}), encoding="utf-8")
    assert load_aliases(f) == {"people": [{"display": "kingthorin", "names": ["kingthorin", "Rick M"]}, {"display": "K (R)", "names": ["k"]}]}
    assert load_aliases(tmp_path / "missing.json") == {"people": []}


def test_check_rejects_emails_and_a_name_for_two_people(tmp_path):
    (tmp_path / "contributor_aliases.json").write_text(json.dumps({"people": [
        {"display": "A", "names": ["a", "x@example.org"]}, {"display": "B", "names": ["A"]}]}), encoding="utf-8")
    errors = check_aliases(tmp_path)
    assert any("email" in e for e in errors) and any("more than one person" in e for e in errors)
    assert check_aliases(tmp_path / "none") == []

"""Curated contributor aliases: names that are one person, and how that person is shown.

``contributors/aliases.json`` holds ``{"people": [{"display": "kingthorin (Rick M)", "names": ["kingthorin", "Rick M"]}]}``.
Names match commit author names ignoring case. It is copied to the dataset as ``contributor_aliases.json`` and read by the
sweep on the Graph page. Names only: no email addresses.
"""
from __future__ import annotations

import json
from pathlib import Path

ALIASES = "contributor_aliases.json"


def load_aliases(path: Path) -> dict:
    """The curated file, cleaned up: blank names dropped, display defaulting to the first name, people with no names left out."""
    if not path.is_file():
        return {"people": []}
    people = []
    for person in json.loads(path.read_text(encoding="utf-8")).get("people", []):
        names = [n.strip() for n in person.get("names", []) if n and n.strip()]
        if names:
            people.append({"display": (person.get("display") or "").strip() or names[0], "names": names})
    return {"people": people}

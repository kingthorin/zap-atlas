"""Curated events for History's "On this day": dated facts that no repository records, each with a source.

``events/events.json`` holds ``{"events": [{"date": "YYYY-MM-DD", "title", "description", "source": {"label", "url": https://...}}]}``.
An event without a real date, a title, or a source is left out. It is copied to the dataset as ``events.json``.
"""
from __future__ import annotations

import json
from datetime import date
from pathlib import Path

EVENTS = "events.json"


def _valid_day(text: str) -> bool:
    try:
        date.fromisoformat(text)
        return len(text) == 10
    except (TypeError, ValueError):
        return False


def load_events(path: Path) -> dict:
    """The curated file, oldest first, with any event that has no valid date, title, or https source left out."""
    if not path.is_file():
        return {"events": []}
    out = []
    for e in json.loads(path.read_text(encoding="utf-8")).get("events", []):
        src = e.get("source") or {}
        if _valid_day(e.get("date", "")) and e.get("title") and src.get("label") and str(src.get("url", "")).startswith("https://"):
            out.append({"date": e["date"], "title": e["title"], "description": e.get("description", ""), "source": {"label": src["label"], "url": src["url"]}})
    return {"events": sorted(out, key=lambda e: (e["date"], e["title"]))}

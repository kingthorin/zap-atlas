"""How long each stage of a generation took, printed and added to the GitHub Actions run summary."""

from __future__ import annotations

import os
import time
from contextlib import contextmanager


class Timings:
    def __init__(self) -> None:
        self.rows: list[list] = []          # [stage, seconds], in the order the stages started

    @contextmanager
    def stage(self, name: str):
        row = [name, 0.0]
        self.rows.append(row)
        start = time.perf_counter()
        try:
            yield
        finally:
            row[1] = time.perf_counter() - start

    def markdown(self) -> str:
        lines = ["### Data generation timings", "", "| Stage | Seconds |", "|---|---:|"]
        lines += [f"| {name} | {seconds:.1f} |" for name, seconds in self.rows]
        return "\n".join(lines) + "\n"

    def report(self) -> None:
        text = self.markdown()
        print(text)
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as f:
                f.write(text + "\n")

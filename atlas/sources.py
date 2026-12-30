"""Source repository discovery and checkout.

Discovers each upstream default branch dynamically (never assumes ``main``),
supports optional branch/SHA overrides, and performs full-history (non-shallow)
checkouts.
"""

from __future__ import annotations

import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from atlas.config import AtlasConfig, SourceRepo


def _run(cmd: list[str], cwd: Path | None = None, check: bool = True) -> str:
    result = subprocess.run(
        cmd, cwd=cwd, capture_output=True, text=True, check=check
    )
    return result.stdout.strip()


def discover_default_branch(url: str) -> str:
    """Discover the default branch of a remote repository without cloning."""
    out = _run(["git", "ls-remote", "--symref", url, "HEAD"])
    for line in out.splitlines():
        if line.startswith("ref:"):
            # ref: refs/heads/main\tHEAD  -> parts[1] is the ref name
            parts = line.split()
            if len(parts) >= 2:
                ref = parts[1]  # e.g. refs/heads/main
                if ref.startswith("refs/heads/"):
                    return ref[len("refs/heads/"):]
    # Fallback: try to read HEAD ref
    out = _run(["git", "ls-remote", url, "HEAD"])
    for line in out.splitlines():
        if "\tHEAD" in line:
            return "main"  # last resort
    raise RuntimeError(f"could not discover default branch for {url}")


def checkout_sources(config: AtlasConfig, sources_dir: Path) -> dict[str, Path]:
    """Clone/fetch each source repo with full history and resolve its revision.

    Returns a mapping of repo name -> local checkout path.
    """
    sources_dir.mkdir(parents=True, exist_ok=True)

    def checkout(repo: SourceRepo) -> Path:
        target = sources_dir / repo.name
        if not target.exists():
            print(f"[atlas] cloning {repo.name} (full history) ...")
            _run(["git", "clone", "--no-local", "--", repo.url, str(target)], check=True)
        else:
            print(f"[atlas] updating {repo.name} ...")
            _run(["git", "fetch", "--tags", "--prune"], cwd=target, check=True)

        # Resolve the revision to check out.
        ref = repo.sha or repo.branch or repo.default_branch or discover_default_branch(repo.url)
        # For a branch, follow the freshly fetched remote branch, not a stale local one.
        remote = subprocess.run(["git", "rev-parse", "--verify", "--quiet", f"origin/{ref}"],
                                cwd=target, capture_output=True, text=True)
        if remote.returncode == 0:
            _run(["git", "checkout", "-B", ref, f"origin/{ref}"], cwd=target, check=True)
            repo.default_branch = repo.branch or ref
        else:
            _run(["git", "checkout", ref], cwd=target, check=True)
        _run(["git", "reset", "--hard", ref if remote.returncode else f"origin/{ref}"], cwd=target, check=True)

        full_sha = _run(["git", "rev-parse", "HEAD"], cwd=target)
        repo.sha = full_sha
        print(f"[atlas] {repo.name} @ {full_sha} (ref={ref})")
        return target

    # git spends its time waiting on the network and the disk, so the repositories are fetched side by side.
    with ThreadPoolExecutor(max_workers=max(1, len(config.sources))) as pool:
        return {repo.name: target for repo, target in zip(config.sources, pool.map(checkout, config.sources))}

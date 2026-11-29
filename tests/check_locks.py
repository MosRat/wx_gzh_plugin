"""Check script dependencies against the development environment (Python 3.11+)."""

from collections import defaultdict
from pathlib import Path

import tomllib


def versions(filename):
    result = defaultdict(set)
    with Path(filename).open("rb") as lock:
        for package in tomllib.load(lock)["package"]:
            result[package["name"]].add(package["version"])
    return result


if __name__ == "__main__":
    development = versions("uv.lock")
    for name, pins in versions("agent.py.lock").items():
        if pins != development.get(name):
            raise SystemExit(
                f"Lockfile drift for {name}: {pins} vs {development.get(name)}"
            )

"""Shared stat counting and singular/plural formatting helpers for job failure messages."""

from __future__ import annotations


def count_stats(stats: dict[str, int], *keys: str) -> int:
    return sum(int(stats.get(key) or 0) for key in keys)


def plural_message(count: int, one: str, many: str) -> str:
    """``one`` for a single file, else ``many`` with ``{n}`` filled in."""
    return one if count == 1 else many.format(n=count)

"""Wall-clock microsecond revisions, so they keep rising across restarts."""

from __future__ import annotations

import threading
import time

from dataforge.platform.context import current_service


class RevisionCounter:
    """Monotonic wall-clock microsecond revision generator."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last = 0

    def next(self) -> int:
        """Greater than every earlier one produced by this counter or older wall-clock ticks."""
        with self._lock:
            self._last = max(self._last + 1, time.time_ns() // 1000)
            return self._last


_default_revisions: RevisionCounter | None = None


def set_default_revisions(counter: RevisionCounter | None) -> None:
    global _default_revisions
    _default_revisions = counter


def _fallback_revisions() -> RevisionCounter:
    global _default_revisions
    if _default_revisions is None:
        _default_revisions = RevisionCounter()
    return _default_revisions


def current_revisions() -> RevisionCounter:
    """Return the active :class:`RevisionCounter` (from context, else lazy default)."""
    return current_service("revisions", _fallback_revisions)


def next_revision() -> int:
    """Return the next monotonic microsecond revision from the active counter."""
    return current_revisions().next()

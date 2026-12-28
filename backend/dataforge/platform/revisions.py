"""Wall-clock microsecond revisions, so they keep rising across restarts."""

from __future__ import annotations

import threading
import time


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

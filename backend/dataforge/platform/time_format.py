"""Safe UTC ISO-8601 formatting for filesystem timestamps."""

from __future__ import annotations

import math
from datetime import UTC, datetime

EPOCH_ISO = datetime.fromtimestamp(0, tz=UTC).isoformat()


def optional_iso_timestamp(timestamp: float | None) -> str | None:
    """UTC ISO string for ``timestamp``, or ``None`` if absent or out of platform range."""
    if timestamp is None or not math.isfinite(timestamp):
        return None
    try:
        return datetime.fromtimestamp(timestamp, tz=UTC).isoformat()
    except OSError, OverflowError, ValueError:
        return None


def format_iso_timestamp(timestamp: float) -> str:
    """UTC ISO string for ``timestamp``, falling back to Unix epoch when out of range."""
    return optional_iso_timestamp(timestamp) or EPOCH_ISO

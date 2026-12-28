"""New files named ``<prefix>_0001<ext>`` onwards, never replacing anything."""

from __future__ import annotations

import os
import re
import tempfile
from collections.abc import Generator
from contextlib import contextmanager, suppress
from pathlib import Path

from dataforge.platform.files.publish import unlink_quietly

NUMBER_WIDTH = 4

_TEMP_PREFIX = ".generate-"
_TEMP_SUFFIX = ".tmp"


class NameConflict(Exception):
    """Every number tried was taken meanwhile."""


def _numbered_name(prefix: str) -> re.Pattern[str]:
    """``<prefix>_<digits>`` plus any extension, so sidecars count too."""
    return re.compile(rf"^{re.escape(prefix)}_(\d+)(?:\.|$)", re.IGNORECASE)


def next_number(folder: Path, prefix: str) -> int:
    """One past the highest number used, so a re-run continues the series."""
    pattern = _numbered_name(prefix)
    highest = 0
    with suppress(OSError):
        for entry in folder.iterdir():
            match = pattern.match(entry.name)
            if match:
                highest = max(highest, int(match.group(1)))
    return highest + 1


def numbered_stem(prefix: str, number: int) -> str:
    return f"{prefix}_{number:0{NUMBER_WIDTH}d}"


def name_is_free(folder: Path, prefix: str, number: int) -> bool:
    """A leftover caption would pair with new pixels."""
    stem = numbered_stem(prefix, number).lower()
    with suppress(OSError):
        for entry in folder.iterdir():
            if entry.name.lower() == stem or entry.name.lower().startswith(f"{stem}."):
                return False
    return True


@contextmanager
def temporary_file(folder: Path) -> Generator[Path]:
    """Beside its destination, so publishing it is a rename."""
    descriptor, name = tempfile.mkstemp(prefix=_TEMP_PREFIX, suffix=_TEMP_SUFFIX, dir=folder)
    os.close(descriptor)
    path = Path(name)
    try:
        yield path
    finally:
        unlink_quietly(path)


def number_of(path: Path) -> int:
    """The number a published file carries."""
    return int(path.stem.rsplit("_", 1)[1])

"""New files named ``<prefix>_0001<ext>`` onwards, never replacing anything."""

from __future__ import annotations

import os
import re
import tempfile
from collections.abc import Generator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from pathlib import Path

from dataforge.platform.files.publish import unlink_quietly

NUMBER_WIDTH = 4

_TEMP_PREFIX = ".generate-"
_TEMP_SUFFIX = ".tmp"


class NameConflict(Exception):
    """Every number tried was taken meanwhile."""


@dataclass(frozen=True)
class NumberedNames:
    """One series of names; ``separator`` stands between the prefix and the number."""

    prefix: str
    separator: str = "_"
    width: int = NUMBER_WIDTH

    def stem(self, number: int) -> str:
        return f"{self.prefix}{self.separator}{number:0{self.width}d}"

    def next(self, folder: Path) -> int:
        """One past the highest number used, by a sidecar too, so a re-run continues the series."""
        used = re.compile(
            rf"^{re.escape(self.prefix + self.separator)}(\d+)(?:\.|$)", re.IGNORECASE
        )
        highest = 0
        with suppress(OSError):
            for entry in folder.iterdir():
                match = used.match(entry.name)
                if match:
                    highest = max(highest, int(match.group(1)))
        return highest + 1

    def is_free(self, folder: Path, number: int) -> bool:
        """A leftover caption would pair with new pixels."""
        stem = self.stem(number).lower()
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

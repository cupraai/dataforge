"""Resolve user paths without trading a mapped drive letter for its target."""

from __future__ import annotations

import os
import re
from pathlib import Path, PureWindowsPath

_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")
_WINDOWS_RESERVED_STEMS = frozenset(
    {
        "con",
        "prn",
        "aux",
        "nul",
        *(f"com{i}" for i in range(1, 10)),
        *(f"lpt{i}" for i in range(1, 10)),
    }
)


def is_unc_path(raw: str) -> bool:
    """True for Windows UNC or SMB-style ``//host`` paths."""
    return raw.startswith(("\\\\", "//"))


def is_windows_reserved_name(name: str) -> bool:
    """True for Windows device names such as ``CON`` or ``NUL.txt``."""
    return name.split(".", 1)[0].rstrip(" ").lower() in _WINDOWS_RESERVED_STEMS


def is_plain_filename(name: str) -> bool:
    """True for a single non-traversal filename free of separators, colons, and control chars."""
    return bool(
        name
        and name not in {".", ".."}
        and "/" not in name
        and "\\" not in name
        and ":" not in name
        and not _CONTROL_CHARS.search(name)
        and Path(name).name == name
        and not is_windows_reserved_name(name)
    )


def remap_to_drive(
    resolved: PureWindowsPath, drive: str, drive_target: PureWindowsPath
) -> PureWindowsPath | None:
    """``resolved`` spelled under ``drive``; None when it lies outside the drive's target."""
    try:
        relative = resolved.relative_to(drive_target)
    except ValueError:
        return None
    return PureWindowsPath(f"{drive.upper()}\\") / relative


def resolve_path(path: Path) -> Path:
    """Keeps the drive letter the path was given on."""
    resolved = path.resolve()
    if os.name != "nt":
        return resolved

    drive = PureWindowsPath(os.path.abspath(path)).drive
    if len(drive) != 2 or resolved.drive.upper() == drive.upper():
        return resolved

    # So a local drive is never asked twice.
    target = Path(f"{drive}\\").resolve()
    remapped = remap_to_drive(PureWindowsPath(resolved), drive, PureWindowsPath(target))
    return Path(remapped) if remapped is not None else resolved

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


_INVALID_FOLDER_NAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


_WINDOWS_DRIVE_ROOT = re.compile(r"^([A-Za-z]:)[\\/]*$")


_WINDOWS_ABS_PATH = re.compile(r"^[A-Za-z]:[\\/]")


def looks_like_windows_path(path: str) -> bool:
    """``C:\\...`` or ``C:/...``."""
    text = path.strip()
    if not text:
        return False
    if _WINDOWS_DRIVE_ROOT.fullmatch(text.replace("/", "\\")):
        return True
    return bool(_WINDOWS_ABS_PATH.match(text))


def normalize_user_path(path: str) -> Path:
    """POSIX never converts ``/`` to ``\\``."""
    text = path.strip()
    if not text:
        return Path.cwd().resolve()

    if os.name == "nt":
        text = text.replace("/", "\\")
        drive_root = re.fullmatch(r"([A-Za-z]:)(?:\\)?", text)
        if drive_root:
            return Path(f"{drive_root.group(1).upper()}\\")

    return resolve_path(Path(text).expanduser())


def path_leaf_name(path: str | Path) -> str:
    """``Path(r"C:\\a\\b").name`` is wrong on POSIX."""
    text = str(path).strip()
    if not text:
        return ""

    if looks_like_windows_path(text) or "\\" in text:
        name = PureWindowsPath(text).name
        if name:
            return name

    name = Path(text).name
    return name or text


def preference_folder_key(path: str) -> str:
    """Windows-style strings keep their shape so keys match on Linux."""
    text = path.strip()
    if not text:
        return text

    drive_root = _WINDOWS_DRIVE_ROOT.fullmatch(text.replace("/", "\\"))
    if drive_root:
        return f"{drive_root.group(1).upper()}\\"

    if os.name == "nt" or looks_like_windows_path(text):
        win = PureWindowsPath(text)
        if os.name == "nt":
            try:
                return str(resolve_path(Path(str(win)).expanduser()))
            except OSError:
                pass
        return str(win)

    try:
        return str(normalize_user_path(text))
    except OSError:
        return text.rstrip("/")


def folder_display_name(path: str | Path) -> str:
    if isinstance(path, Path):
        resolved = path
        if resolved.drive and resolved == Path(resolved.anchor):
            return resolved.drive
        return resolved.name or str(resolved)
    return path_leaf_name(path)


def sanitize_entry_name(name: str) -> str | None:
    """``name`` if a folder or file stem may carry it on every platform; else ``None``."""
    # Surrounding whitespace is refused rather than trimmed.
    if name != name.strip() or name in {"", ".", ".."} or name.endswith("."):
        return None

    if _INVALID_FOLDER_NAME_RE.search(name) or is_windows_reserved_name(name):
        return None

    return name

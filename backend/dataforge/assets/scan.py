"""Imports only ``constants``, so it cannot cycle."""

from __future__ import annotations

import os
import stat as stat_flags
import sys
from dataclasses import dataclass, replace
from pathlib import Path

from dataforge.assets.constants import (
    AUDIO_EXTENSIONS,
    CAPTION_RULES_FILENAME,
    GIF_EXTENSION,
    IMAGE_EXTENSIONS,
    MODEL_EXTENSIONS,
    NOTE_FILENAME,
    SKIP_DIR_NAMES,
    SKIP_DIR_PREFIXES,
    STAGING_DIR_NAME,
    SYSPROMPT_FILENAME,
    VIDEO_EXTENSIONS,
    WATERMARK_DIR_NAME,
)


@dataclass(frozen=True)
class ScannedEntry:
    name: str
    path: Path
    mtime: float
    mtime_ns: int
    size: int
    birthtime: float | None = None
    #: Directories only: a dot name, a name in `.hidden`, or the system's hidden flag.
    hidden: bool = False


@dataclass(frozen=True)
class FolderScan:
    folder: Path
    files: dict[str, ScannedEntry]
    dirs: list[ScannedEntry]
    media: list[ScannedEntry]
    candidates: dict[str, ScannedEntry]
    #: The Watermark job's copies, each named exactly as its source.
    watermarked: dict[str, ScannedEntry]
    sysprompt: ScannedEntry | None
    caption_rules: ScannedEntry | None
    note: ScannedEntry | None

    def sidecar(self, prefix: str, extension: str) -> ScannedEntry | None:
        """Captions hang off the stem; findings off the whole filename."""
        return self.files.get(f"{prefix}{extension}")


def get_media_type(path: Path) -> str | None:
    suffix = path.suffix.lower()
    if suffix == GIF_EXTENSION:
        return "gif"
    if suffix in IMAGE_EXTENSIONS:
        return "image"
    if suffix in VIDEO_EXTENSIONS:
        return "video"
    if suffix in AUDIO_EXTENSIONS:
        return "audio"
    if suffix in MODEL_EXTENSIONS:
        return "model"
    return None


def is_model_path(path: Path) -> bool:
    return path.suffix.lower() in MODEL_EXTENSIONS


#: Linux file managers hide the names a folder lists in this file, one per line.
HIDDEN_LIST_FILENAME = ".hidden"


def is_listable_dir_name(name: str) -> bool:
    if name in SKIP_DIR_NAMES or name.startswith(SKIP_DIR_PREFIXES):
        return False
    return name not in {".", ".."}


def _is_hidden_dir(path: str, name: str) -> bool:
    if name.startswith("."):
        return True
    if sys.platform == "win32":
        # As Explorer reads them, so legacy junctions stay hidden.
        try:
            attributes = os.lstat(path).st_file_attributes
        except OSError:
            return False
        return bool(attributes & stat_flags.FILE_ATTRIBUTE_HIDDEN)
    if sys.platform == "darwin":
        # Finder's hidden flag, set with `chflags hidden`.
        try:
            flags = os.lstat(path).st_flags
        except OSError:
            return False
        return bool(flags & stat_flags.UF_HIDDEN)
    return False


def listed_hidden_names(folder: Path) -> set[str]:
    try:
        text = (folder / HIDDEN_LIST_FILENAME).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return set()
    return {line for line in text.splitlines() if line}


def _sort_key(entry: ScannedEntry) -> tuple[str, str]:
    # Secondary key, so names differing only by case sort stably.
    return (entry.name.lower(), entry.name)


def _entry_from_dir_entry(
    entry: os.DirEntry, folder: Path, *, is_dir: bool = False
) -> ScannedEntry | None:
    try:
        # NTFS updates a subfolder's index mtime lazily, missing files added inside.
        stat = os.stat(entry.path) if is_dir else entry.stat()
    except OSError:
        return None
    return ScannedEntry(
        name=entry.name,
        path=folder / entry.name,
        mtime=stat.st_mtime,
        mtime_ns=stat.st_mtime_ns,
        size=stat.st_size,
        # ctime is not birthtime on Unix.
        birthtime=getattr(stat, "st_birthtime", None),
        hidden=is_dir and _is_hidden_dir(entry.path, entry.name),
    )


def _scan_child_files(folder: Path) -> dict[str, ScannedEntry]:
    found: dict[str, ScannedEntry] = {}
    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                try:
                    if not entry.is_file():
                        continue
                except OSError:
                    continue
                scanned = _entry_from_dir_entry(entry, folder)
                if scanned is not None:
                    found[scanned.name] = scanned
    except OSError:
        return {}
    return found


def scan_folder(folder: Path) -> FolderScan | None:
    """``None`` when the directory cannot be read."""
    files: dict[str, ScannedEntry] = {}
    dirs: list[ScannedEntry] = []
    media: list[ScannedEntry] = []
    sysprompt: ScannedEntry | None = None
    caption_rules: ScannedEntry | None = None
    note: ScannedEntry | None = None
    saw_staging = False
    saw_watermarked = False

    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                try:
                    is_dir = entry.is_dir()
                except OSError:
                    continue

                if is_dir:
                    if not is_listable_dir_name(entry.name):
                        continue
                    if entry.name == STAGING_DIR_NAME:
                        saw_staging = True
                    elif entry.name == WATERMARK_DIR_NAME:
                        saw_watermarked = True
                    scanned = _entry_from_dir_entry(entry, folder, is_dir=True)
                    if scanned is not None:
                        dirs.append(scanned)
                    continue

                try:
                    if not entry.is_file():
                        continue
                except OSError:
                    continue

                scanned = _entry_from_dir_entry(entry, folder)
                if scanned is None:
                    continue

                files[scanned.name] = scanned

                if scanned.name == SYSPROMPT_FILENAME:
                    sysprompt = scanned
                elif scanned.name == CAPTION_RULES_FILENAME:
                    caption_rules = scanned
                elif scanned.name == NOTE_FILENAME:
                    note = scanned
                elif get_media_type(scanned.path) is not None:
                    media.append(scanned)
    except OSError:
        return None

    if HIDDEN_LIST_FILENAME in files:
        listed = listed_hidden_names(folder)
        dirs = [replace(entry, hidden=True) if entry.name in listed else entry for entry in dirs]

    dirs.sort(key=_sort_key)
    media.sort(key=_sort_key)

    return FolderScan(
        folder=folder,
        files=files,
        dirs=dirs,
        media=media,
        candidates=_scan_child_files(folder / STAGING_DIR_NAME) if saw_staging else {},
        watermarked=_scan_child_files(folder / WATERMARK_DIR_NAME) if saw_watermarked else {},
        sysprompt=sysprompt,
        caption_rules=caption_rules,
        note=note,
    )


def folder_entries_in_order(scan: FolderScan) -> list[tuple[str, ScannedEntry]]:
    """In directory order, as the fingerprint reads them."""
    tagged: list[tuple[str, ScannedEntry]] = [("dir", entry) for entry in scan.dirs]
    tagged.extend(("media", entry) for entry in scan.media)
    if scan.sysprompt is not None:
        tagged.append(("sysprompt", scan.sysprompt))
    if scan.caption_rules is not None:
        tagged.append(("caption_rules", scan.caption_rules))
    if scan.note is not None:
        tagged.append(("note", scan.note))

    tagged.sort(key=lambda pair: _sort_key(pair[1]))
    return tagged

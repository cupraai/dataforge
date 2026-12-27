"""First ``FolderView`` implementation backed by one ``scan_folder`` call."""

from __future__ import annotations

import os
from pathlib import Path

from dataforge.assets.constants import (
    AUDIO_EXTENSIONS,
    EDIT_BACKUP_SUFFIX,
    GIF_EXTENSION,
    IMAGE_EXTENSIONS,
    MODEL_EXTENSIONS,
    VIDEO_EXTENSIONS,
)
from dataforge.assets.probe.dimensions import MediaInfo, media_info
from dataforge.assets.scan import FolderScan, ScannedEntry, scan_folder
from dataforge.engine.operation import FolderFile, Scope
from dataforge.platform.files.paths import normalize_user_path, resolve_path

_IS_WINDOWS = os.name == "nt"


def _fold_name(name: str) -> str:
    return name.lower() if _IS_WINDOWS else name


def _media_type_for_name(name: str) -> str | None:
    dot = name.rfind(".")
    if dot <= 0:
        return None
    suffix = name[dot:].lower()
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


def _split_normalized_parent(raw: str) -> tuple[str, str]:
    """Pure string split avoiding per-file OS syscalls on already-canonical paths."""
    normalized = os.path.normpath(raw)
    parent, leaf = os.path.split(normalized)
    return os.path.normcase(parent), leaf


class ScanFolderView:
    """Matches chosen paths by filename against a single directory scan."""

    def __init__(self, folder: Path, *, scan: FolderScan | None = None) -> None:
        self._folder = resolve_path(folder.expanduser())
        folder_str = str(self._folder)
        self._folder_prefix = folder_str if folder_str.endswith(os.sep) else f"{folder_str}{os.sep}"
        self._folder_norm = os.path.normcase(folder_str)
        self._scan: FolderScan | None = scan
        self._scanned = scan is not None
        self._files_by_name: dict[str, ScannedEntry] | None = None
        self._all_media: list[FolderFile] | None = None
        self._info_cache: dict[str, MediaInfo] = {}

    @property
    def folder(self) -> Path:
        return self._folder

    def _ensure_scan(self) -> FolderScan | None:
        if not self._scanned:
            self._scan = scan_folder(self._folder)
            self._scanned = True
        return self._scan

    def _index_files(self) -> dict[str, ScannedEntry]:
        if self._files_by_name is not None:
            return self._files_by_name
        scan = self._ensure_scan()
        if scan is None:
            self._files_by_name = {}
            return self._files_by_name
        if _IS_WINDOWS:
            self._files_by_name = {name.lower(): entry for name, entry in scan.files.items()}
        else:
            self._files_by_name = dict(scan.files)
        return self._files_by_name

    def _all_folder_files(self) -> list[FolderFile]:
        if self._all_media is not None:
            return self._all_media
        scan = self._ensure_scan()
        if scan is None:
            self._all_media = []
            return self._all_media
        scan_files = scan.files
        backup_suffix = EDIT_BACKUP_SUFFIX
        items: list[FolderFile] = []
        for entry in scan.media:
            media_type = _media_type_for_name(entry.name)
            if media_type is None:
                continue
            items.append(
                FolderFile(
                    name=entry.name,
                    path=entry.path,
                    media_type=media_type,
                    mtime=entry.mtime,
                    mtime_ns=entry.mtime_ns,
                    size=entry.size,
                    has_backup=f"{entry.name}{backup_suffix}" in scan_files,
                )
            )
        self._all_media = items
        return items

    def resolve_paths(self, requested: list[str] | None) -> list[Path] | None:
        """Resolve ``requested`` by name against one scan; raises ``ValueError`` if invalid."""
        if requested is None:
            return None
        if not requested:
            raise ValueError("Select at least one file")

        scan = self._ensure_scan()
        exact_files = scan.files if scan is not None else {}
        by_name: dict[str, ScannedEntry] | None = None
        prefix = self._folder_prefix
        prefix_len = len(prefix)
        folder_norm = self._folder_norm
        sep = os.sep
        altsep = os.altsep
        resolved: list[Path] = []

        for raw in requested:
            if raw.startswith(prefix):
                leaf = raw[prefix_len:]
                if leaf and sep not in leaf and (altsep is None or altsep not in leaf):
                    entry = exact_files.get(leaf)
                    if entry is not None:
                        resolved.append(entry.path)
                        continue
                    if _IS_WINDOWS:
                        if by_name is None:
                            by_name = self._index_files()
                        entry = by_name.get(leaf.lower())
                        if entry is not None:
                            resolved.append(entry.path)
                            continue

            parent_norm, leaf = _split_normalized_parent(raw)
            if leaf and parent_norm == folder_norm:
                if by_name is None:
                    by_name = self._index_files()
                entry = by_name.get(_fold_name(leaf))
                if entry is not None:
                    resolved.append(entry.path)
                    continue

            # Fallback for non-canonical paths, symlinks, subdirectories, or error diagnostics.
            file_path = normalize_user_path(raw)
            if not file_path.is_file():
                raise ValueError(f"Media file not found: {raw}")
            try:
                file_path.relative_to(self._folder)
            except ValueError as exc:
                raise ValueError(f"Media file is outside the selected folder: {raw}") from exc
            resolved.append(file_path)

        return resolved

    def files(self, scope: Scope) -> list[FolderFile]:
        all_files = self._all_folder_files()
        selected_paths = scope.files
        if selected_paths is None and scope.requested is not None:
            selected_paths = self.resolve_paths(scope.requested)
        if selected_paths is None:
            return list(all_files)

        if _IS_WINDOWS:
            wanted = {path.name.lower() for path in selected_paths}
            return [item for item in all_files if item.name.lower() in wanted]
        wanted = {path.name for path in selected_paths}
        return [item for item in all_files if item.name in wanted]

    def _media_info(self, item: FolderFile) -> MediaInfo:
        key = item.name
        cached = self._info_cache.get(key)
        if cached is not None:
            return cached
        info = media_info(item.path, item.media_type, item.mtime_ns, item.size)
        self._info_cache[key] = info
        return info

    def duration_of(self, item: FolderFile) -> float | None:
        if item.duration is not None:
            return item.duration
        return self._media_info(item).duration

    def dimensions_of(self, item: FolderFile) -> tuple[int, int] | None:
        if item.width is not None and item.height is not None:
            return (item.width, item.height)
        info = self._media_info(item)
        if info.width is None or info.height is None:
            return None
        return (info.width, info.height)

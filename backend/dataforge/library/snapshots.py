"""Live per-folder snapshots assembled from module facets with incremental item reuse."""

from __future__ import annotations

import os
import threading
from collections import OrderedDict, deque
from collections.abc import Callable, Iterable, Mapping
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypedDict

from dataforge.assets.candidate_pairing import candidate_sidecar_name
from dataforge.assets.companions import (
    Companion,
    CompanionRegistry,
    ExactNameRule,
    PairedNameRule,
    SuffixRule,
    any_media,
)
from dataforge.assets.constants import (
    AUDIO_EXTENSIONS,
    CAPTION_RULES_FILENAME,
    GIF_EXTENSION,
    IMAGE_EXTENSIONS,
    MODEL_EXTENSIONS,
    STAGING_DIR_NAME,
    STUDIO_PROJECT_SUFFIX,
    SYSPROMPT_FILENAME,
    VIDEO_EXTENSIONS,
    VIDEO_PROJECT_SUFFIX,
    WATERMARK_DIR_NAME,
)
from dataforge.assets.facets import Facet, FacetContext, FacetRegistry
from dataforge.assets.probe.dimensions import media_info
from dataforge.assets.scan import FolderScan, ScannedEntry, scan_folder
from dataforge.assets.stars import folder_star_times, star_time, starred_at_text
from dataforge.assets.wire import FolderCoverOrder
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import FolderFile
from dataforge.library.colors import ColorRow, MediaColorStore
from dataforge.modules.captions.instructions import find_instruction_file
from dataforge.modules.captions.operations.backup_captions import has_caption_backup
from dataforge.modules.captions.sysprompt import load_sysprompt
from dataforge.modules.studio.project import is_studio_project_file
from dataforge.modules.timeline.project import is_draft_file
from dataforge.platform.files.paths import resolve_path
from dataforge.platform.revisions import RevisionCounter
from dataforge.platform.time_format import format_iso_timestamp, optional_iso_timestamp

MAX_SNAPSHOTS = 512
MAX_REVISION_HISTORY = 64

# Audio thumbnails are waveforms and models have none, so neither pictures a folder.
_COVER_MEDIA_TYPES = frozenset({"image", "gif", "video"})
FOLDER_COVER_SIZE = 4

_ABSENT_STAMP: tuple[str, int, int] = ("", -1, -1)
_TRACKED_CHILD_DIR_NAMES = frozenset({STAGING_DIR_NAME, WATERMARK_DIR_NAME})

type _FileIdentity = tuple[str, int, int]
type _ShellEntry = tuple[str, str, int, int]
type _ChildStamp = tuple[tuple[str, int, int], ...]


@dataclass(frozen=True, slots=True)
class FolderFlags:
    """Flags decided outside the folder's entries, such as a parent's instruction files."""

    sysprompt_applies: bool
    has_caption_backup: bool
    sysprompt_file: _FileIdentity | None
    caption_rules_file: _FileIdentity | None


def _nearest_file_identity(folder: Path, filename: str) -> _FileIdentity | None:
    path = find_instruction_file(folder, filename)
    if path is None:
        return None
    try:
        stat = path.stat()
    except OSError:
        return None
    return (str(path), stat.st_mtime_ns, stat.st_size)


def _read_folder_flags(folder: Path) -> FolderFlags:
    return FolderFlags(
        sysprompt_applies=load_sysprompt(folder) is not None,
        has_caption_backup=has_caption_backup(folder),
        sysprompt_file=_nearest_file_identity(folder, SYSPROMPT_FILENAME),
        caption_rules_file=_nearest_file_identity(folder, CAPTION_RULES_FILENAME),
    )


def _child_files_stamp(files: Mapping[str, ScannedEntry]) -> _ChildStamp:
    if not files:
        return ()
    return tuple(sorted((entry.name, entry.mtime_ns, entry.size) for entry in files.values()))


def _shell_from_scan(scan: FolderScan) -> tuple[_ShellEntry, ...]:
    shell: list[_ShellEntry] = []
    for entry in scan.dirs:
        kind = "hidden_dir" if entry.hidden else "dir"
        if entry.name in _TRACKED_CHILD_DIR_NAMES:
            # Tracked via staging/watermarked stamps so candidate/watermark writes stay incremental.
            shell.append((kind, entry.name, 0, 0))
        else:
            shell.append((kind, entry.name, entry.mtime_ns, entry.size))
    if scan.sysprompt is not None:
        shell.append(
            ("sysprompt", scan.sysprompt.name, scan.sysprompt.mtime_ns, scan.sysprompt.size)
        )
    if scan.caption_rules is not None:
        shell.append(
            (
                "caption_rules",
                scan.caption_rules.name,
                scan.caption_rules.mtime_ns,
                scan.caption_rules.size,
            )
        )
    if scan.note is not None:
        shell.append(("note", scan.note.name, scan.note.mtime_ns, scan.note.size))
    # Projects added, edited, or deleted outside the app must refresh the shelf.
    for name in sorted(scan.files):
        if name.lower().endswith((VIDEO_PROJECT_SUFFIX, STUDIO_PROJECT_SUFFIX)):
            entry = scan.files[name]
            if is_draft_file(entry.path) or is_studio_project_file(entry.path):
                shell.append(("project", name, entry.mtime_ns, entry.size))
    return tuple(shell)


class FolderCoverEntry(TypedDict):
    path: str
    modified_at: str
    size: int


class FolderCounts(TypedDict):
    file_count: int
    captioned_count: int
    issue_count: int
    duplicate_count: int


class FolderSummary(FolderCounts):
    cover: list[FolderCoverEntry]


@dataclass(frozen=True, slots=True)
class FolderDelta:
    """Net item and stale-subfolder changes between a prior snapshot revision and ``revision``."""

    revision: int
    added: tuple[dict[str, Any], ...]
    updated: tuple[dict[str, Any], ...]
    removed: tuple[str, ...]
    stale_subfolders: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class _ItemEntry:
    stamp: tuple[Any, ...]
    item: dict[str, Any]
    is_model: bool
    has_caption: bool
    has_issue: bool
    has_duplicate: bool


@dataclass(slots=True)
class FolderSnapshot:
    """Cached view of one folder's scanned entries, facet-built items, counts, and history."""

    folder: Path
    revision: int
    scan: FolderScan
    items: list[dict[str, Any]]
    entries: dict[str, _ItemEntry]
    counts: FolderCounts
    orphaned_candidate_count: int
    flags: FolderFlags
    shell: tuple[_ShellEntry, ...]
    staging: _ChildStamp
    watermarked: _ChildStamp
    base_revision: int
    history: deque[FolderDelta]


def _empty_counts() -> FolderCounts:
    return {
        "file_count": 0,
        "captioned_count": 0,
        "issue_count": 0,
        "duplicate_count": 0,
    }


def empty_summary() -> FolderSummary:
    return {**_empty_counts(), "cover": []}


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


def _created(entry: ScannedEntry) -> float:
    return entry.mtime if entry.birthtime is None else entry.birthtime


def folder_cover(
    media: list[ScannedEntry] | tuple[ScannedEntry, ...],
    order: FolderCoverOrder = "oldest",
    stars: Mapping[str, int] | None = None,
) -> list[FolderCoverEntry]:
    """Pictured files by creation time; ``starred`` keeps only starred ones, latest first."""
    pictured = [entry for entry in media if _media_type_for_name(entry.name) in _COVER_MEDIA_TYPES]
    sign = -1 if order == "newest" else 1
    pictured.sort(key=lambda entry: (sign * _created(entry), entry.name.lower()))
    if order == "starred":
        times = stars or {}
        starred_us = {
            entry.name: starred
            for entry in pictured
            if (starred := star_time(times, entry.name)) is not None
        }
        pictured = [entry for entry in pictured if entry.name in starred_us]
        # Stable sort keeps files starred at the same instant oldest first.
        pictured.sort(key=lambda entry: -starred_us[entry.name])
    return [
        {
            "path": str(entry.path),
            "modified_at": format_iso_timestamp(entry.mtime),
            "size": entry.size,
        }
        for entry in pictured[:FOLDER_COVER_SIZE]
    ]


def _spelled_as_on_disk(folder: Path) -> Path:
    # Match preference_folder_key / watch_key so mapped Windows drive letters stay aligned.
    try:
        return resolve_path(folder)
    except OSError:
        return folder


def _folder_key(folder: Path) -> str:
    return os.path.normcase(str(_spelled_as_on_disk(folder)))


def _folder_colors(scan: FolderScan, store: MediaColorStore) -> dict[str, ColorRow]:
    colors = store.folder_color_rows(scan.folder)
    gone = colors.keys() - {media.name for media in scan.media}
    if gone:
        store.forget_media_colors(scan.folder, gone)
    return colors


def _placeholder_color(row: ColorRow | None, media: ScannedEntry) -> str | None:
    if row is None or row.mtime_ns != media.mtime_ns or row.size != media.size:
        return None
    return row.color


def _stem_of(name: str) -> str:
    dot = name.rfind(".")
    return name[:dot] if dot > 0 else name


type _CompanionResolver = Callable[[FolderScan, ScannedEntry, str], ScannedEntry | None]


def _compile_resolver(
    companions: CompanionRegistry,
    companion: Companion,
    non_caption_json_suffixes: tuple[str, ...],
) -> _CompanionResolver:
    """Build a fast per-refresh lookup matching ``CompanionRegistry.resolve_from_scan``.

    All callers invoke these resolvers only for non-model media entries.
    """
    rule = companion.name
    if companion.pair is not None:
        if companion.folder == STAGING_DIR_NAME:
            if companion.id == "comfy_candidate_record":
                return lambda scan, media, _stem, c=companion: (
                    companions.resolve_from_scan(c, media, scan)
                    if scan.candidates
                    else (
                        scan.files.get(candidate_sidecar_name(media.name))
                        if scan.folder.name == STAGING_DIR_NAME
                        else None
                    )
                )
            return lambda scan, media, _stem, c=companion: (
                None if not scan.candidates else companions.resolve_from_scan(c, media, scan)
            )
        if companion.folder == WATERMARK_DIR_NAME:
            return lambda scan, media, _stem, c=companion: (
                None if not scan.watermarked else companions.resolve_from_scan(c, media, scan)
            )
        return lambda scan, media, _stem, c=companion: companions.resolve_from_scan(c, media, scan)

    if isinstance(rule, ExactNameRule) and companion.keyed_by == "name":
        if companion.folder == WATERMARK_DIR_NAME:
            return lambda scan, media, _stem: (
                scan.watermarked.get(media.name) if scan.watermarked else None
            )
        if companion.folder == STAGING_DIR_NAME:
            return lambda scan, media, _stem: (
                scan.candidates.get(media.name) if scan.candidates else None
            )

    if isinstance(rule, PairedNameRule) and companion.folder == STAGING_DIR_NAME:
        return lambda scan, media, _stem, c=companion: (
            None if not scan.candidates else companions.resolve_from_scan(c, media, scan)
        )

    if isinstance(rule, SuffixRule):
        suffix = rule.suffix
        extra_excludes = (
            non_caption_json_suffixes
            if companion.keyed_by == "stem" and suffix.lower() == ".json"
            else ()
        )
        excluded = tuple(item.lower() for item in rule.exclude_suffixes + extra_excludes)
        if companion.folder is None:
            if companion.keyed_by == "name" and not excluded and companion.applies_to is any_media:
                return lambda scan, media, _stem, s=suffix: scan.files.get(f"{media.name}{s}")
            if companion.keyed_by == "stem":
                # `_item_stamp` skips models, so all standard caption/finding companions apply.
                if not excluded:
                    return lambda scan, _media, stem, s=suffix: scan.files.get(f"{stem}{s}")

                def _stem_lookup(
                    scan: FolderScan,
                    _media: ScannedEntry,
                    stem: str,
                    s: str = suffix,
                    ex: tuple[str, ...] = excluded,
                ) -> ScannedEntry | None:
                    candidate = f"{stem}{s}"
                    entry = scan.files.get(candidate)
                    if entry is None:
                        return None
                    return None if candidate.lower().endswith(ex) else entry

                return _stem_lookup
        elif companion.folder == WATERMARK_DIR_NAME and companion.keyed_by == "name":
            return lambda scan, media, _stem, s=suffix: (
                scan.watermarked.get(f"{media.name}{s}") if scan.watermarked else None
            )
        elif companion.folder == STAGING_DIR_NAME and companion.keyed_by == "name":
            return lambda scan, media, _stem, s=suffix: (
                scan.candidates.get(f"{media.name}{s}") if scan.candidates else None
            )

    return lambda scan, media, _stem, c=companion: companions.resolve_from_scan(c, media, scan)


def _compile_companion_plan(
    companions: CompanionRegistry,
    companion_ids: tuple[str, ...],
) -> tuple[tuple[str, ...], tuple[_CompanionResolver, ...], int, int]:
    non_caption_json = companions.non_caption_json_suffixes()
    ids: list[str] = []
    resolvers: list[_CompanionResolver] = []
    issue_idx = -1
    duplicate_idx = -1
    for cid in companion_ids:
        companion = companions.maybe_get(cid)
        if companion is None:
            continue
        idx = len(ids)
        ids.append(cid)
        resolvers.append(_compile_resolver(companions, companion, non_caption_json))
        if cid == "caption_issue":
            issue_idx = idx
        elif cid == "duplicate_finding":
            duplicate_idx = idx
    return tuple(ids), tuple(resolvers), issue_idx, duplicate_idx


def _item_stamp(
    scan: FolderScan,
    media: ScannedEntry,
    media_type: str,
    resolvers: tuple[_CompanionResolver, ...],
    color_row: ColorRow | None,
    starred_us: int | None,
) -> tuple[tuple[Any, ...], list[ScannedEntry | None]]:
    if media_type == "model":
        return (media_type, media.mtime_ns, media.size, media.birthtime), []
    stem = _stem_of(media.name)
    resolved = [resolver(scan, media, stem) for resolver in resolvers]
    comp_stamps = tuple(
        _ABSENT_STAMP if entry is None else (entry.name, entry.mtime_ns, entry.size)
        for entry in resolved
    )
    if media_type == "audio" or color_row is None:
        color_stamp = None
    elif color_row.mtime_ns == media.mtime_ns and color_row.size == media.size:
        color_stamp = (color_row.mtime_ns, color_row.size, color_row.color)
    else:
        color_stamp = None
    stamp = (
        media_type,
        media.mtime_ns,
        media.size,
        media.birthtime,
        starred_us,
        color_stamp,
        comp_stamps,
    )
    return stamp, resolved


def _empty_groups(file_group: dict[str, Any]) -> dict[str, Any]:
    return {
        "file": file_group,
        "caption": {
            "description": None,
            "has_description": False,
            "has_caption_file": False,
            "status": "none",
            "revision": None,
            "read_error": None,
            "extension": None,
        },
        "edit": {
            "has_backup": False,
            "has_watermarked_copy": False,
        },
        "review": {
            "issue_fixes": [],
            "rule_findings": [],
            "has_issue_file": False,
            "issue_fixes_revision": None,
            "rule_findings_revision": None,
            "duplicate_group": None,
            "has_duplicate_file": False,
            "quality_findings": [],
        },
        "candidate": {
            "has_candidate": False,
            "name": None,
            "preset": None,
        },
        "model": {
            "kind": None,
        },
    }


def _apply_facets(item: dict[str, Any], facets: tuple[Facet, ...], ctx: FacetContext) -> None:
    for facet in facets:
        for group_name, group_fields in facet.read(ctx).items():
            target = item.get(group_name)
            if isinstance(target, dict) and isinstance(group_fields, dict):
                target.update(group_fields)
            else:
                item[group_name] = group_fields


def _build_entry(
    scan: FolderScan,
    media: ScannedEntry,
    media_type: str,
    stamp: tuple[Any, ...],
    companion_ids: tuple[str, ...],
    resolved_companions: list[ScannedEntry | None],
    issue_idx: int,
    duplicate_idx: int,
    companions: CompanionRegistry,
    media_facets: tuple[Facet, ...],
    model_facets: tuple[Facet, ...],
    color_row: ColorRow | None,
    starred_us: int | None,
) -> _ItemEntry:
    resolved_map = (
        dict(zip(companion_ids, resolved_companions, strict=True)) if resolved_companions else None
    )
    ctx = FacetContext(
        scan=scan,
        media=media,
        media_type=media_type,
        companions=companions,
        resolved=resolved_map,
    )
    if media_type == "model":
        item = _empty_groups(
            {
                "name": media.name,
                "path": str(media.path),
                "media_type": "model",
                "width": None,
                "height": None,
                "duration": None,
                "frame_rate": None,
                "has_audio": None,
                "size": media.size,
                "created_at": optional_iso_timestamp(media.birthtime),
                "modified_at": format_iso_timestamp(media.mtime),
                "placeholder_color": None,
                "starred_at": None,
            }
        )
        _apply_facets(item, model_facets, ctx)
        return _ItemEntry(
            stamp=stamp,
            item=item,
            is_model=True,
            has_caption=False,
            has_issue=False,
            has_duplicate=False,
        )

    info = media_info(media.path, media_type, media.mtime_ns, media.size)
    item = _empty_groups(
        {
            "name": media.name,
            "path": str(media.path),
            "media_type": media_type,
            "width": info.width,
            "height": info.height,
            "duration": info.duration,
            "frame_rate": info.frame_rate if media_type == "video" else None,
            "has_audio": info.has_audio if media_type == "video" else None,
            "size": media.size,
            "created_at": optional_iso_timestamp(media.birthtime),
            "modified_at": format_iso_timestamp(media.mtime),
            # Audio cards draw a waveform, never a picture for a colour to stand in for.
            "placeholder_color": (
                None if media_type == "audio" else _placeholder_color(color_row, media)
            ),
            "starred_at": starred_at_text(starred_us),
        }
    )
    _apply_facets(item, media_facets, ctx)

    has_issue = issue_idx >= 0 and resolved_companions[issue_idx] is not None
    has_duplicate = duplicate_idx >= 0 and resolved_companions[duplicate_idx] is not None
    return _ItemEntry(
        stamp=stamp,
        item=item,
        is_model=False,
        has_caption=item["caption"]["status"] == "text",
        has_issue=has_issue,
        has_duplicate=has_duplicate,
    )


def _counts_from_entries(entries: list[_ItemEntry]) -> FolderCounts:
    file_count = 0
    captioned_count = 0
    issue_count = 0
    duplicate_count = 0
    for entry in entries:
        if entry.is_model:
            continue
        file_count += 1
        if entry.has_caption:
            captioned_count += 1
        if entry.has_issue:
            issue_count += 1
        if entry.has_duplicate:
            duplicate_count += 1
    return {
        "file_count": file_count,
        "captioned_count": captioned_count,
        "issue_count": issue_count,
        "duplicate_count": duplicate_count,
    }


def _orphaned_candidate_count(scan: FolderScan, entries: Iterable[_ItemEntry]) -> int:
    """Count staged media files with no matching source file in the folder."""
    if not scan.candidates:
        return 0
    paired = {
        name
        for entry in entries
        if not entry.is_model
        and entry.item["candidate"]["has_candidate"]
        and (name := entry.item["candidate"]["name"])
    }
    return sum(
        1
        for name in scan.candidates
        if name not in paired and _media_type_for_name(name) is not None
    )


def _merge_deltas(deltas: list[FolderDelta], latest_revision: int) -> FolderDelta:
    added: dict[str, dict[str, Any]] = {}
    updated: dict[str, dict[str, Any]] = {}
    removed: set[str] = set()
    stale_subfolders: set[str] = set()

    for delta in deltas:
        stale_subfolders.update(delta.stale_subfolders)
        for name in delta.removed:
            if name in added:
                del added[name]
            else:
                updated.pop(name, None)
                removed.add(name)
        for item in delta.added:
            name = item["file"]["name"]
            if name in removed:
                removed.remove(name)
                updated[name] = item
            else:
                added[name] = item
        for item in delta.updated:
            name = item["file"]["name"]
            if name in added:
                added[name] = item
            else:
                removed.discard(name)
                updated[name] = item

    return FolderDelta(
        revision=latest_revision,
        added=tuple(added.values()),
        updated=tuple(updated.values()),
        removed=tuple(sorted(removed)),
        stale_subfolders=tuple(sorted(stale_subfolders)),
    )


class SnapshotFolderView(ScanFolderView):
    """``FolderView`` backed by a :class:`FolderSnapshot` with prebuilt item metadata."""

    def __init__(self, folder: Path, snapshot: FolderSnapshot | None) -> None:
        super().__init__(folder, scan=None if snapshot is None else snapshot.scan)
        self._snapshot = snapshot
        self._item_index: dict[str, dict[str, Any]] | None = None

    @property
    def revision(self) -> int | None:
        return None if self._snapshot is None else self._snapshot.revision

    def _all_folder_files(self) -> list[FolderFile]:
        if self._all_media is not None:
            return self._all_media
        if self._snapshot is None:
            return super()._all_folder_files()
        entries = self._snapshot.entries
        items: list[FolderFile] = []
        for media in self._snapshot.scan.media:
            media_type = _media_type_for_name(media.name)
            if media_type is None or media_type == "model":
                continue
            cached = entries.get(media.name)
            has_backup = bool(cached.item["edit"]["has_backup"]) if cached is not None else False
            items.append(
                FolderFile(
                    name=media.name,
                    path=media.path,
                    media_type=media_type,
                    mtime=media.mtime,
                    mtime_ns=media.mtime_ns,
                    size=media.size,
                    has_backup=has_backup,
                )
            )
        self._all_media = items
        return items

    def _snapshot_item(self, item: FolderFile) -> dict[str, Any] | None:
        if self._snapshot is None:
            return None
        cached = self._snapshot.entries.get(item.name)
        return None if cached is None else cached.item

    def duration_of(self, item: FolderFile) -> float | None:
        cached = self._snapshot_item(item)
        if cached is not None and cached["file"]["duration"] is not None:
            return float(cached["file"]["duration"])
        return super().duration_of(item)

    def dimensions_of(self, item: FolderFile) -> tuple[int, int] | None:
        cached = self._snapshot_item(item)
        if cached is not None:
            width = cached["file"]["width"]
            height = cached["file"]["height"]
            if width is not None and height is not None:
                return (int(width), int(height))
        return super().dimensions_of(item)


class SnapshotService:
    """Bounded in-memory store of live :class:`FolderSnapshot` instances."""

    def __init__(
        self,
        *,
        facets: FacetRegistry,
        companions: CompanionRegistry,
        colors: MediaColorStore,
        revisions: RevisionCounter,
        max_snapshots: int = MAX_SNAPSHOTS,
        max_history: int = MAX_REVISION_HISTORY,
    ) -> None:
        self._facets = facets
        self._companions = companions
        self._colors = colors
        self._revisions = revisions
        self._max_snapshots = max_snapshots
        self._max_history = max_history
        self._lock = threading.Lock()
        self._key_locks: dict[str, tuple[threading.Lock, int]] = {}
        self._snapshots: OrderedDict[str, FolderSnapshot] = OrderedDict()
        self._watched: set[str] = set()

    @contextmanager
    def _folder_lock(self, key: str):
        with self._lock:
            entry = self._key_locks.get(key)
            if entry is None:
                lock = threading.Lock()
                self._key_locks[key] = (lock, 1)
            else:
                lock, count = entry
                self._key_locks[key] = (lock, count + 1)
        lock.acquire()
        try:
            yield
        finally:
            lock.release()
            with self._lock:
                current = self._key_locks.get(key)
                if current is not None:
                    cur_lock, count = current
                    if count <= 1:
                        self._key_locks.pop(key, None)
                    else:
                        self._key_locks[key] = (cur_lock, count - 1)

    def _registry_pair(self) -> tuple[FacetRegistry, CompanionRegistry]:
        return self._facets, self._companions

    def clear(self) -> None:
        with self._lock:
            self._snapshots.clear()
            self._watched.clear()

    def set_watched_folders(self, keys: set[str]) -> None:
        with self._lock:
            self._watched = set(keys)

    def get(self, folder: Path) -> FolderSnapshot | None:
        key = _folder_key(folder)
        with self._lock:
            snap = self._snapshots.get(key)
            if snap is not None:
                self._snapshots.move_to_end(key)
            return snap

    def _held(self, key: str, folder: Path) -> FolderSnapshot | None:
        """The snapshot to build on; one under another letter case would mix path spellings."""
        with self._lock:
            held = self._snapshots.get(key)
        return held if held is not None and str(held.folder) == str(folder) else None

    def _evict_locked(self) -> None:
        if len(self._snapshots) <= self._max_snapshots:
            return
        # Prefer evicting unwatched folders first; fall back to LRU if all are watched.
        for candidate in list(self._snapshots):
            if len(self._snapshots) <= self._max_snapshots:
                break
            if candidate not in self._watched:
                self._snapshots.pop(candidate, None)
        while len(self._snapshots) > self._max_snapshots:
            self._snapshots.popitem(last=False)

    def _build_entries(
        self,
        scan: FolderScan,
        media_list: list[ScannedEntry],
        prev_entries: Mapping[str, _ItemEntry] | None,
        *,
        colors: dict[str, ColorRow] | None = None,
        stars: dict[str, int] | None = None,
    ) -> tuple[list[_ItemEntry], list[dict[str, Any]], list[dict[str, Any]]]:
        """Return ``(entries_in_order, added_items, updated_items)``."""
        facets, companions = self._registry_pair()
        media_facets = facets.media_facets()
        model_facets = facets.model_facets()
        companion_ids, resolvers, issue_idx, duplicate_idx = _compile_companion_plan(
            companions, facets.tracked_companion_ids()
        )
        folder_colors = _folder_colors(scan, self._colors) if colors is None else colors
        folder_stars = folder_star_times(self._colors._db, scan.folder) if stars is None else stars

        ordered: list[_ItemEntry | None] = [None] * len(media_list)
        to_build: list[
            tuple[int, ScannedEntry, str, tuple[Any, ...], list[ScannedEntry | None], bool]
        ] = []
        added_indices: set[int] = set()
        updated_indices: set[int] = set()

        for idx, media in enumerate(media_list):
            media_type = _media_type_for_name(media.name) or "image"
            color_row = folder_colors.get(media.name)
            starred_us = star_time(folder_stars, media.name)
            stamp, resolved = _item_stamp(scan, media, media_type, resolvers, color_row, starred_us)
            prev = None if prev_entries is None else prev_entries.get(media.name)
            if prev is not None and prev.stamp == stamp:
                ordered[idx] = prev
                continue
            is_new = prev is None
            to_build.append((idx, media, media_type, stamp, resolved, is_new))

        if to_build:

            def run_build(
                task: tuple[
                    int, ScannedEntry, str, tuple[Any, ...], list[ScannedEntry | None], bool
                ],
            ) -> tuple[int, _ItemEntry, bool]:
                idx, media, media_type, stamp, resolved, is_new = task
                entry = _build_entry(
                    scan,
                    media,
                    media_type,
                    stamp,
                    companion_ids,
                    resolved,
                    issue_idx,
                    duplicate_idx,
                    companions,
                    media_facets,
                    model_facets,
                    folder_colors.get(media.name),
                    star_time(folder_stars, media.name),
                )
                return idx, entry, is_new

            if len(to_build) == 1:
                idx, entry, is_new = run_build(to_build[0])
                ordered[idx] = entry
                (added_indices if is_new else updated_indices).add(idx)
            else:
                with ThreadPoolExecutor(max_workers=min(16, len(to_build))) as pool:
                    for idx, entry, is_new in pool.map(run_build, to_build):
                        ordered[idx] = entry
                        (added_indices if is_new else updated_indices).add(idx)

        final_entries = [entry for entry in ordered if entry is not None]
        added_items = [
            entry.item for i in sorted(added_indices) if (entry := ordered[i]) is not None
        ]
        updated_items = [
            entry.item for i in sorted(updated_indices) if (entry := ordered[i]) is not None
        ]
        return final_entries, added_items, updated_items

    def refresh(self, folder: Path, *, scan: FolderScan | None = None) -> FolderSnapshot | None:
        # The watcher asks by its lower-cased key, and clients match items by their exact path.
        folder = _spelled_as_on_disk(folder)
        key = os.path.normcase(str(folder))
        with self._folder_lock(key):
            prev = self._held(key, folder)
            current_scan = scan_folder(folder) if scan is None else scan
            if current_scan is None:
                with self._lock:
                    self._snapshots.pop(key, None)
                return None

            flags = _read_folder_flags(current_scan.folder)
            shell = _shell_from_scan(current_scan)
            staging = _child_files_stamp(current_scan.candidates)
            watermarked = _child_files_stamp(current_scan.watermarked)
            shell_changed = prev is not None and (prev.shell != shell or prev.flags != flags)
            stale_subfolders: list[str] = []
            if prev is not None:
                if prev.staging != staging:
                    stale_subfolders.append(str(current_scan.folder / STAGING_DIR_NAME))
                if prev.watermarked != watermarked:
                    stale_subfolders.append(str(current_scan.folder / WATERMARK_DIR_NAME))

            prev_entries = None if prev is None else prev.entries
            entries_list, added, updated = self._build_entries(
                current_scan, current_scan.media, prev_entries
            )
            items_changed = bool(added or updated)
            same_names = (
                prev is not None
                and len(entries_list) == len(prev.entries)
                and all(media.name in prev.entries for media in current_scan.media)
            )
            if (
                prev is not None
                and not shell_changed
                and not items_changed
                and not stale_subfolders
                and same_names
            ):
                refreshed = FolderSnapshot(
                    folder=current_scan.folder,
                    revision=prev.revision,
                    scan=current_scan,
                    items=prev.items,
                    entries=prev.entries,
                    counts=prev.counts,
                    orphaned_candidate_count=prev.orphaned_candidate_count,
                    flags=flags,
                    shell=shell,
                    staging=staging,
                    watermarked=watermarked,
                    base_revision=prev.base_revision,
                    history=prev.history,
                )
                with self._lock:
                    self._snapshots[key] = refreshed
                    self._snapshots.move_to_end(key)
                return refreshed

            if prev is not None and not items_changed and same_names:
                entries_map = prev.entries
                removed: list[str] = []
                items = prev.items
                counts = prev.counts
            else:
                entries_map = {
                    media.name: entry
                    for media, entry in zip(current_scan.media, entries_list, strict=True)
                }
                removed = [] if prev is None else sorted(prev.entries.keys() - entries_map.keys())
                items = [entry.item for entry in entries_list]
                counts = _counts_from_entries(entries_list)

            orphaned_candidate_count = _orphaned_candidate_count(current_scan, entries_map.values())

            revision = self._revisions.next()
            with self._lock:
                current_prev = self._snapshots.get(key)
                if current_prev is not None and current_prev is prev and not shell_changed:
                    history = deque(current_prev.history, maxlen=self._max_history)
                    base_revision = current_prev.base_revision
                    if len(history) == self._max_history:
                        base_revision = history[0].revision
                    history.append(
                        FolderDelta(
                            revision=revision,
                            added=tuple(added),
                            updated=tuple(updated),
                            removed=tuple(removed),
                            stale_subfolders=tuple(stale_subfolders),
                        )
                    )
                else:
                    # Shell/flag changes force full resync for any older revision.
                    history = deque(maxlen=self._max_history)
                    base_revision = revision
                snapshot = FolderSnapshot(
                    folder=current_scan.folder,
                    revision=revision,
                    scan=current_scan,
                    items=items,
                    entries=entries_map,
                    counts=counts,
                    orphaned_candidate_count=orphaned_candidate_count,
                    flags=flags,
                    shell=shell,
                    staging=staging,
                    watermarked=watermarked,
                    base_revision=base_revision,
                    history=history,
                )
                self._snapshots[key] = snapshot
                self._snapshots.move_to_end(key)
                self._evict_locked()
            return snapshot

    def changes_since(self, folder: Path, since: int) -> FolderDelta | None:
        """Return net changes after ``since``, or ``None`` when a full resync is required."""
        key = _folder_key(folder)
        with self._lock:
            snap = self._snapshots.get(key)
            if snap is None:
                return None
            if since == snap.revision:
                return FolderDelta(revision=snap.revision, added=(), updated=(), removed=())
            if since == snap.base_revision:
                pending = list(snap.history)
            else:
                idx = -1
                for i, delta in enumerate(snap.history):
                    if delta.revision == since:
                        idx = i
                        break
                if idx < 0:
                    return None
                pending = list(snap.history)[idx + 1 :]
            latest = snap.revision
        return _merge_deltas(pending, latest)

    def summarize(self, folder: Path, *, cover_order: FolderCoverOrder = "oldest") -> FolderSummary:
        snapshot = self.refresh(folder)
        if snapshot is None:
            return empty_summary()
        stars = (
            folder_star_times(self._colors._db, snapshot.scan.folder)
            if cover_order == "starred"
            else None
        )
        counts: FolderCounts = {
            "file_count": snapshot.counts["file_count"],
            "captioned_count": snapshot.counts["captioned_count"],
            "issue_count": snapshot.counts["issue_count"],
            "duplicate_count": snapshot.counts["duplicate_count"],
        }
        return {**counts, "cover": folder_cover(snapshot.scan.media, cover_order, stars)}

    def build_from_scan(self, scan: FolderScan) -> list[dict[str, Any]]:
        if not scan.media:
            return []
        entries, _added, _updated = self._build_entries(scan, scan.media, None)
        return [entry.item for entry in entries]

    def items_named(self, scan: FolderScan, names: set[str]) -> list[dict[str, Any]]:
        if not names or not scan.media:
            return []
        selected = [media for media in scan.media if media.name in names]
        if not selected:
            return []
        prev = self._held(_folder_key(scan.folder), scan.folder)
        prev_entries = None if prev is None else prev.entries
        entries, _added, _updated = self._build_entries(scan, selected, prev_entries)
        return [entry.item for entry in entries]

    def folder_view(self, folder: Path) -> SnapshotFolderView:
        # Unopened folders stay on lazy ScanFolderView so /plan never pays a cold 5-facet build.
        if self.get(folder) is None:
            return SnapshotFolderView(folder, None)
        snapshot = self.refresh(folder)
        return SnapshotFolderView(folder, snapshot)

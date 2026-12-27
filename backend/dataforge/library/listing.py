import hashlib
import threading
from collections import OrderedDict
from collections.abc import Iterable, Mapping
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import NamedTuple, TypedDict

from dataforge.assets.candidate_pairing import candidate_preset_from_sidecar
from dataforge.assets.companions import current_companions
from dataforge.assets.probe.dimensions import media_info
from dataforge.assets.scan import (
    FolderScan,
    ScannedEntry,
    get_media_type,
    is_model_path,
    scan_folder,
)
from dataforge.assets.stars import folder_star_times, star_time, starred_at_text
from dataforge.assets.wire import FolderCoverOrder
from dataforge.library.colors import ColorRow, folder_color_rows, forget_media_colors
from dataforge.modules.captions.files import (
    NO_CAPTION_FILE,
    IssueSummary,
    caption_extension,
    caption_from_sidecar,
    issue_summary_from_sidecar,
    resolve_caption_file_name,
)
from dataforge.modules.models.header import model_info
from dataforge.modules.review.duplicates import duplicate_finding_from_sidecar
from dataforge.modules.review.quality_findings import current_quality_findings
from dataforge.platform.time_format import format_iso_timestamp, optional_iso_timestamp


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


#: A folder card's mosaic is 2x2.
FOLDER_COVER_SIZE = 4

# Audio thumbnails are waveforms and models have none, so neither pictures a folder.
_COVER_MEDIA_TYPES = frozenset({"image", "gif", "video"})


def _empty_summary() -> FolderSummary:
    return {
        "file_count": 0,
        "captioned_count": 0,
        "issue_count": 0,
        "duplicate_count": 0,
        "cover": [],
    }


class _SummaryCacheEntry(NamedTuple):
    fingerprint: bytes
    result: FolderCounts


_MAX_SUMMARY_CACHE_ENTRIES = 512
_summary_cache: OrderedDict[str, _SummaryCacheEntry] = OrderedDict()
_summary_cache_lock = threading.Lock()


def clear_folder_summary_cache_for_tests() -> None:
    with _summary_cache_lock:
        _summary_cache.clear()


def _caption_sidecar(scan: FolderScan, media: ScannedEntry) -> ScannedEntry | None:
    name = resolve_caption_file_name(
        media.path.stem,
        lambda candidate: candidate in scan.files,
    )
    if name is None:
        return None

    return scan.files.get(name)


def _companion_entry(
    scan: FolderScan, media: ScannedEntry, companion_id: str
) -> ScannedEntry | None:
    registry = current_companions()
    companion = registry.maybe_get(companion_id)
    if companion is None:
        return None
    return registry.resolve_from_scan(companion, media, scan)


def _issue_sidecar(scan: FolderScan, media: ScannedEntry) -> ScannedEntry | None:
    return _companion_entry(scan, media, "caption_issue")


def _duplicate_sidecar(scan: FolderScan, media: ScannedEntry) -> ScannedEntry | None:
    return _companion_entry(scan, media, "duplicate_finding")


def _summary_signature(scan: FolderScan) -> bytes:
    """A child directory leaves this folder's counts alone."""
    registry = current_companions()
    tracked = [
        companion
        for companion_id in ("caption_txt", "caption_json", "caption_issue", "duplicate_finding")
        if (companion := registry.maybe_get(companion_id)) is not None
    ]
    signatures: list[tuple[str, int, int]] = []

    for media in scan.media:
        signatures.append((media.name, media.mtime_ns, media.size))

        for companion in tracked:
            sidecar = registry.resolve_from_scan(companion, media, scan)
            if sidecar is not None:
                signatures.append((sidecar.name, sidecar.mtime_ns, sidecar.size))

    digest = hashlib.sha256()
    for name, mtime_ns, size in sorted(signatures):
        digest.update(f"{name}\0{mtime_ns}\0{size}\n".encode("utf-8", errors="surrogateescape"))
    return digest.digest()


def _created(entry: ScannedEntry) -> float:
    """Without a birthtime, the modified time."""
    return entry.mtime if entry.birthtime is None else entry.birthtime


def folder_cover(
    media: Iterable[ScannedEntry],
    order: FolderCoverOrder = "oldest",
    stars: Mapping[str, int] | None = None,
) -> list[FolderCoverEntry]:
    """Pictured files by creation time; ``starred`` only starred ones, the latest starred first.

    ``stars`` comes from ``folder_star_times``.
    """
    pictured = [entry for entry in media if get_media_type(entry.path) in _COVER_MEDIA_TYPES]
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
        # Stable, so files starred at the same moment stay oldest first.
        pictured.sort(key=lambda entry: -starred_us[entry.name])
    return [
        {
            "path": str(entry.path),
            "modified_at": format_iso_timestamp(entry.mtime),
            "size": entry.size,
        }
        for entry in pictured[:FOLDER_COVER_SIZE]
    ]


def _count_scan_uncached(scan: FolderScan) -> FolderCounts:
    captioned_count = 0
    issue_count = 0
    duplicate_count = 0

    # Counts describe caption coverage; models are not part of it.
    captioned_media = [media for media in scan.media if not is_model_path(media.path)]
    for media in captioned_media:
        sidecar = _caption_sidecar(scan, media)
        if sidecar is not None:
            caption = caption_from_sidecar(sidecar.path, sidecar.mtime_ns, sidecar.size)
            if caption.status == "text":
                captioned_count += 1

        if _issue_sidecar(scan, media) is not None:
            issue_count += 1

        if _duplicate_sidecar(scan, media) is not None:
            duplicate_count += 1

    return {
        "file_count": len(captioned_media),
        "captioned_count": captioned_count,
        "issue_count": issue_count,
        "duplicate_count": duplicate_count,
    }


def _count_scan(folder: Path, scan: FolderScan) -> FolderCounts:
    folder_key = str(folder.resolve())
    fingerprint = _summary_signature(scan)

    with _summary_cache_lock:
        cached = _summary_cache.get(folder_key)
        if cached is not None and cached.fingerprint == fingerprint:
            _summary_cache.move_to_end(folder_key)
            return cached.result

    result = _count_scan_uncached(scan)

    with _summary_cache_lock:
        _summary_cache[folder_key] = _SummaryCacheEntry(fingerprint, result)
        _summary_cache.move_to_end(folder_key)
        while len(_summary_cache) > _MAX_SUMMARY_CACHE_ENTRIES:
            _summary_cache.popitem(last=False)

    return result


def summarize_folder_contents(
    folder: Path, cover_order: FolderCoverOrder = "oldest"
) -> FolderSummary:
    scan = scan_folder(folder)
    if scan is None:
        return _empty_summary()

    # The cover is cheap and stars are not in the signature, so only the counts are cached.
    stars = folder_star_times(scan.folder) if cover_order == "starred" else None
    return {**_count_scan(folder, scan), "cover": folder_cover(scan.media, cover_order, stars)}


def _folder_colors(scan: FolderScan) -> dict[str, ColorRow]:
    """Read once per listing."""
    colors = folder_color_rows(scan.folder)
    gone = colors.keys() - {media.name for media in scan.media}
    if gone:
        forget_media_colors(scan.folder, gone)
    return colors


def _placeholder_color(row: ColorRow | None, media: ScannedEntry) -> str | None:
    if row is None or row.mtime_ns != media.mtime_ns or row.size != media.size:
        return None
    return row.color


def _build_model_item(media: ScannedEntry) -> dict:
    """No caption or finding lookups; the kind reads the cached header."""
    info = model_info(media.path, media.mtime_ns, media.size)
    return {
        "name": media.name,
        "path": str(media.path),
        "description": None,
        "has_description": False,
        "has_caption_file": False,
        "caption_status": "none",
        "media_type": "model",
        "size": media.size,
        "created_at": optional_iso_timestamp(media.birthtime),
        "modified_at": format_iso_timestamp(media.mtime),
        "model_kind": None if info is None else info.kind,
    }


def _build_media_item(
    scan: FolderScan,
    media: ScannedEntry,
    media_type: str,
    colors: dict[str, ColorRow],
    stars: dict[str, int],
) -> dict:
    if media_type == "model":
        return _build_model_item(media)
    sidecar = _caption_sidecar(scan, media)
    caption = (
        NO_CAPTION_FILE
        if sidecar is None
        else caption_from_sidecar(sidecar.path, sidecar.mtime_ns, sidecar.size)
    )

    issue_sidecar = _issue_sidecar(scan, media)
    issue = (
        IssueSummary([], [], False)
        if issue_sidecar is None
        else issue_summary_from_sidecar(
            issue_sidecar.path,
            issue_sidecar.mtime_ns,
            issue_sidecar.size,
        )
    )

    duplicate_sidecar = _duplicate_sidecar(scan, media)
    duplicate_finding = (
        None
        if duplicate_sidecar is None
        else duplicate_finding_from_sidecar(
            duplicate_sidecar.path,
            duplicate_sidecar.mtime_ns,
            duplicate_sidecar.size,
        )
    )

    quality_sidecar = _companion_entry(scan, media, "quality_finding")
    quality_findings = (
        []
        if quality_sidecar is None
        else [
            finding.model_dump()
            for finding in current_quality_findings(
                quality_sidecar.path,
                quality_sidecar.mtime_ns,
                quality_sidecar.size,
                media.mtime_ns,
                media.size,
            )
        ]
    )

    info = media_info(media.path, media_type, media.mtime_ns, media.size)
    candidate_entry = _companion_entry(scan, media, "comfy_candidate")
    candidate_name = None if candidate_entry is None else candidate_entry.name
    candidate_record = _companion_entry(scan, media, "comfy_candidate_record")

    return {
        "name": media.name,
        "path": str(media.path),
        "description": caption.text,
        "has_description": caption.text is not None,
        "has_caption_file": caption.status != "none",
        "issue_fixes": issue.fixes,
        "rule_findings": issue.rules,
        "has_issue_file": issue.has_file,
        "issue_fixes_revision": issue.fixes_revision,
        "rule_findings_revision": issue.rules_revision,
        "duplicate_group": None if duplicate_finding is None else duplicate_finding.group,
        "has_duplicate_file": duplicate_finding is not None,
        "quality_findings": quality_findings,
        "has_candidate": candidate_name is not None,
        "candidate_name": candidate_name,
        "candidate_preset": (
            None
            if candidate_record is None
            else candidate_preset_from_sidecar(
                candidate_record.path, candidate_record.mtime_ns, candidate_record.size
            )
        ),
        "has_watermarked_copy": _companion_entry(scan, media, "watermarked_copy") is not None,
        "caption_status": caption.status,
        "caption_revision": caption.revision,
        "caption_read_error": caption.read_error,
        "caption_extension": None if sidecar is None else caption_extension(sidecar.path),
        "media_type": media_type,
        "width": info.width,
        "height": info.height,
        "duration": info.duration,
        "size": media.size,
        "created_at": optional_iso_timestamp(media.birthtime),
        "modified_at": format_iso_timestamp(media.mtime),
        "has_backup": _companion_entry(scan, media, "edit_backup") is not None,
        # Audio cards draw a waveform, never a picture for a colour to stand in for.
        "placeholder_color": (
            None if media_type == "audio" else _placeholder_color(colors.get(media.name), media)
        ),
        "starred_at": starred_at_text(star_time(stars, media.name)),
    }


def list_media_from_scan(scan: FolderScan) -> list[dict]:
    if not scan.media:
        return []

    max_workers = min(16, len(scan.media))
    colors = _folder_colors(scan)
    stars = folder_star_times(scan.folder)

    def build(media: ScannedEntry) -> dict:
        return _build_media_item(scan, media, get_media_type(media.path) or "image", colors, stars)

    if max_workers <= 1:
        return [build(media) for media in scan.media]

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        return list(pool.map(build, scan.media))


def media_items_named(scan: FolderScan, names: set[str]) -> list[dict]:
    colors = _folder_colors(scan)
    stars = folder_star_times(scan.folder)
    return [
        _build_media_item(scan, media, get_media_type(media.path) or "image", colors, stars)
        for media in scan.media
        if media.name in names
    ]

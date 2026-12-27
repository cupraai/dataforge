from __future__ import annotations

import hashlib
import json
import os
import threading
from collections import OrderedDict
from collections.abc import Mapping
from dataclasses import astuple, dataclass
from pathlib import Path

from dataforge.assets.candidate_pairing import candidate_name_for, candidate_sidecar_name
from dataforge.assets.constants import (
    CAPTION_RULES_FILENAME,
    CAPTION_SIDECAR_EXTENSIONS,
    DUPLICATE_SIDECAR_SUFFIX,
    EDIT_BACKUP_SUFFIX,
    ISSUE_SIDECAR_SUFFIX,
    QUALITY_SIDECAR_SUFFIX,
    STAGING_DIR_NAME,
    SYSPROMPT_FILENAME,
    WATERMARK_DIR_NAME,
)
from dataforge.assets.scan import FolderScan, ScannedEntry, folder_entries_in_order, scan_folder
from dataforge.assets.stars import folder_star_times, star_time
from dataforge.modules.captions.instructions import find_instruction_file
from dataforge.modules.captions.operations.backup_captions import has_caption_backup
from dataforge.modules.captions.sysprompt import load_sysprompt
from dataforge.modules.timeline.project import is_draft_file

EntrySignature = tuple[str, str, int, int]
ItemSignature = tuple[tuple[int, int], ...]
FileIdentity = tuple[str, int, int]

_SIDECAR_EXTENSIONS = CAPTION_SIDECAR_EXTENSIONS

#: Every suffix must appear in the fingerprint and the item signature.
_FINDING_SIDECAR_SUFFIXES = (
    ISSUE_SIDECAR_SUFFIX,
    DUPLICATE_SIDECAR_SUFFIX,
    QUALITY_SIDECAR_SUFFIX,
    EDIT_BACKUP_SUFFIX,
)

MAX_REMEMBERED_SIGNATURES = 16


def _entry_kind(kind: str, entry: ScannedEntry) -> str:
    """Hiding a folder changes only its attributes."""
    return "hidden_dir" if entry.hidden else kind


def _signed(kind: str, entry: ScannedEntry | None) -> EntrySignature | None:
    return None if entry is None else (kind, entry.name, entry.mtime_ns, entry.size)


def _media_dependents(
    scan: FolderScan, media: ScannedEntry, stars: Mapping[str, int]
) -> list[EntrySignature | None]:
    """What changes a media file's listing besides the file; one slot each, ``None`` when absent.

    The folder fingerprint and the per-item signature both read this, so they cannot disagree.
    ``stars`` comes from ``folder_star_times``: a star lives in the database, not beside the file.
    """
    name = media.name
    slots = [
        _signed("sidecar", scan.files.get(f"{media.path.stem}{extension}"))
        for extension in _SIDECAR_EXTENSIONS
    ]
    slots.extend(
        _signed("sidecar", scan.files.get(f"{name}{suffix}"))
        for suffix in _FINDING_SIDECAR_SUFFIXES
    )
    # A non-PNG source's candidate is staged as ``<stem>.png``.
    candidate_name = candidate_name_for(name, scan.candidates, scan.files)
    slots.append(
        _signed("candidate", scan.candidates.get(candidate_name) if candidate_name else None)
    )
    record_name = candidate_sidecar_name(candidate_name) if candidate_name else None
    slots.append(
        _signed("candidate_record", scan.candidates.get(record_name) if record_name else None)
    )
    slots.append(_signed("watermarked", scan.watermarked.get(name)))
    starred_us = star_time(stars, name)
    slots.append(None if starred_us is None else ("star", name, starred_us, 0))
    return slots


def entry_signatures_from_scan(
    scan: FolderScan, stars: Mapping[str, int]
) -> tuple[EntrySignature, ...]:
    signatures: list[EntrySignature] = []

    for kind, entry in folder_entries_in_order(scan):
        signatures.append((_entry_kind(kind, entry), entry.name, entry.mtime_ns, entry.size))

        if kind == "media":
            dependents = _media_dependents(scan, entry, stars)
            signatures.extend(slot for slot in dependents if slot is not None)

    # Drafts added or deleted outside the app count too.
    for name in sorted(scan.files):
        entry = scan.files[name]
        if is_draft_file(entry.path):
            signatures.append(("video_project", name, entry.mtime_ns, entry.size))

    return tuple(signatures)


@dataclass(frozen=True)
class FolderFlags:
    """Flags decided outside the folder's entries, such as a parent's instruction files."""

    sysprompt_applies: bool
    has_caption_backup: bool
    sysprompt_file: FileIdentity | None
    caption_rules_file: FileIdentity | None


def _nearest_file_identity(folder: Path, filename: str) -> FileIdentity | None:
    path = find_instruction_file(folder, filename)
    if path is None:
        return None
    try:
        stat = path.stat()
    except OSError:
        return None
    return (str(path), stat.st_mtime_ns, stat.st_size)


def read_folder_flags(folder: Path) -> FolderFlags:
    return FolderFlags(
        sysprompt_applies=load_sysprompt(folder) is not None,
        has_caption_backup=has_caption_backup(folder),
        sysprompt_file=_nearest_file_identity(folder, SYSPROMPT_FILENAME),
        caption_rules_file=_nearest_file_identity(folder, CAPTION_RULES_FILENAME),
    )


def fingerprint_from_scan(scan: FolderScan, flags: FolderFlags, stars: Mapping[str, int]) -> str:
    payload = json.dumps(
        [entry_signatures_from_scan(scan, stars), astuple(flags)],
        separators=(",", ":"),
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def compute_folder_fingerprint(folder: Path) -> str | None:
    scan = scan_folder(folder)
    if scan is None:
        return None

    signature = folder_signature_from_scan(scan)
    remember_folder_signature(folder, signature)
    return signature.fingerprint


@dataclass(frozen=True)
class FolderSignature:
    """A ``shell`` or ``flags`` change forces a full refetch."""

    fingerprint: str
    items: dict[str, ItemSignature]
    shell: tuple[EntrySignature, ...]
    flags: FolderFlags
    staging: tuple[tuple[str, int, int], ...]
    watermarked: tuple[tuple[str, int, int], ...]


#: Child directories whose files are tracked per item and in ``FolderSignature``.
_TRACKED_CHILD_DIR_NAMES = frozenset({STAGING_DIR_NAME, WATERMARK_DIR_NAME})


def _child_files_signature(
    files: Mapping[str, ScannedEntry],
) -> tuple[tuple[str, int, int], ...]:
    return tuple(sorted((entry.name, entry.mtime_ns, entry.size) for entry in files.values()))


#: So gaining or losing a sidecar shows as a change.
_ABSENT_SIDECAR = (-1, -1)


def _item_signature(
    scan: FolderScan, media: ScannedEntry, stars: Mapping[str, int]
) -> ItemSignature:
    dependents = _media_dependents(scan, media, stars)
    return (
        (media.mtime_ns, media.size),
        *(_ABSENT_SIDECAR if slot is None else (slot[2], slot[3]) for slot in dependents),
    )


def folder_signature_from_scan(scan: FolderScan) -> FolderSignature:
    """So a listing reports exactly the flags its fingerprint covers."""
    flags = read_folder_flags(scan.folder)
    stars = folder_star_times(scan.folder)
    items = {entry.name: _item_signature(scan, entry, stars) for entry in scan.media}

    shell: list[EntrySignature] = []
    for entry in scan.dirs:
        if entry.name in _TRACKED_CHILD_DIR_NAMES:
            # Tracked per item; the directory mtime would full-reload on every write.
            shell.append((_entry_kind("dir", entry), entry.name, 0, 0))
        else:
            shell.append((_entry_kind("dir", entry), entry.name, entry.mtime_ns, entry.size))
    if scan.sysprompt is not None:
        sysprompt = scan.sysprompt
        shell.append(("sysprompt", sysprompt.name, sysprompt.mtime_ns, sysprompt.size))
    if scan.caption_rules is not None:
        rules = scan.caption_rules
        shell.append(("caption_rules", rules.name, rules.mtime_ns, rules.size))
    if scan.note is not None:
        note = scan.note
        shell.append(("note", note.name, note.mtime_ns, note.size))
    for name in sorted(scan.files):
        entry = scan.files[name]
        if is_draft_file(entry.path):
            shell.append(("video_project", name, entry.mtime_ns, entry.size))

    return FolderSignature(
        fingerprint=fingerprint_from_scan(scan, flags, stars),
        items=items,
        shell=tuple(shell),
        flags=flags,
        staging=_child_files_signature(scan.candidates),
        watermarked=_child_files_signature(scan.watermarked),
    )


_remembered: OrderedDict[tuple[str, str], FolderSignature] = OrderedDict()
_remembered_lock = threading.Lock()


def _signature_key(folder: Path, fingerprint: str) -> tuple[str, str]:
    return (os.path.normcase(str(folder)), fingerprint)


def remember_folder_signature(folder: Path, signature: FolderSignature) -> None:
    key = _signature_key(folder, signature.fingerprint)

    with _remembered_lock:
        _remembered[key] = signature
        _remembered.move_to_end(key)
        while len(_remembered) > MAX_REMEMBERED_SIGNATURES:
            _remembered.popitem(last=False)


def recall_folder_signature(folder: Path, fingerprint: str) -> FolderSignature | None:
    if not fingerprint:
        return None

    key = _signature_key(folder, fingerprint)

    with _remembered_lock:
        signature = _remembered.get(key)
        if signature is not None:
            _remembered.move_to_end(key)
        return signature


def clear_remembered_signatures_for_tests() -> None:
    with _remembered_lock:
        _remembered.clear()

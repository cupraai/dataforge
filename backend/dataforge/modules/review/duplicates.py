"""The sidecar records a group id, never member names, and is named after the whole filename."""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.constants import DUPLICATE_SIDECAR_SUFFIX
from dataforge.assets.scan import FolderScan
from dataforge.assets.stat_cache import cached_by_stat

logger = logging.getLogger(__name__)

GROUP_ID_LENGTH = 12


@dataclass(frozen=True)
class DuplicateFinding:
    group: str
    #: 0 means exact, whatever the threshold.
    max_distance: int
    threshold: str


def duplicate_file_path(media_path: Path) -> Path:
    return media_path.with_name(media_path.name + DUPLICATE_SIDECAR_SUFFIX)


def group_id_for(names: list[str]) -> str:
    """Derived, so a re-run rewrites the same ids."""
    joined = "\n".join(sorted(names))
    return hashlib.sha1(joined.encode("utf-8")).hexdigest()[:GROUP_ID_LENGTH]


def _finding_from_data(data: object) -> DuplicateFinding | None:
    if not isinstance(data, dict):
        return None

    group = data.get("group")
    if not isinstance(group, str) or not group.strip():
        return None

    raw_distance = data.get("max_distance")
    max_distance = raw_distance if isinstance(raw_distance, int) and raw_distance >= 0 else 0
    raw_threshold = data.get("threshold")
    threshold = raw_threshold if isinstance(raw_threshold, str) else ""

    return DuplicateFinding(group=group.strip(), max_distance=max_distance, threshold=threshold)


def _finding_from_json(raw: bytes) -> DuplicateFinding | None:
    # Bytes, so ``json.loads`` skips a Notepad BOM.
    try:
        data = json.loads(raw)
    except ValueError:
        return None

    return _finding_from_data(data)


def _finding_from_file(sidecar_path: Path) -> DuplicateFinding | None:
    try:
        raw = sidecar_path.read_bytes()
    except OSError:
        return None
    return _finding_from_json(raw)


def duplicate_finding_from_sidecar(
    sidecar_path: Path,
    mtime_ns: int,
    size: int,
) -> DuplicateFinding | None:
    """For a sidecar the caller has already stat'ed."""
    return cached_by_stat(
        "duplicate",
        sidecar_path,
        mtime_ns,
        size,
        lambda: _finding_from_json(sidecar_path.read_bytes()),
        lambda: None,
    )


def save_duplicate_finding(
    media_path: Path, finding: DuplicateFinding | None, *, changes: Changes
) -> None:
    sidecar_path = duplicate_file_path(media_path)

    with changes.begin([sidecar_path], "caption", direction="replace") as change:
        if finding is None:
            if sidecar_path.is_file():
                change.remove(sidecar_path, commit_point=True)
            return

        payload = {
            "group": finding.group,
            "max_distance": finding.max_distance,
            "threshold": finding.threshold,
        }
        change.write(sidecar_path, json.dumps(payload, indent=2) + "\n", commit_point=True)


def delete_duplicate_file(media_path: Path, *, changes: Changes) -> None:
    sidecar_path = duplicate_file_path(media_path)
    with changes.begin([sidecar_path], "caption", direction="replace") as change:
        if sidecar_path.is_file():
            change.remove(sidecar_path, commit_point=True)


def group_duplicate_findings(scan: FolderScan) -> dict[str, list[tuple[Path, DuplicateFinding]]]:
    """``scan_folder`` is uncached, so walks can differ."""
    groups: dict[str, list[tuple[Path, DuplicateFinding]]] = {}

    for media_path, finding in findings_in_scan(scan):
        groups.setdefault(finding.group, []).append((media_path, finding))

    return {
        group: sorted(members, key=lambda entry: entry[0].name.lower())
        for group, members in groups.items()
        if len(members) > 1
    }


def stale_duplicate_members(scan: FolderScan) -> list[Path]:
    findings = list(findings_in_scan(scan))

    counts: dict[str, int] = {}
    for _media_path, finding in findings:
        counts[finding.group] = counts.get(finding.group, 0) + 1

    return sorted(
        (media_path for media_path, finding in findings if counts[finding.group] < 2),
        key=lambda path: path.name.lower(),
    )


def findings_in_scan(scan: FolderScan) -> Iterator[tuple[Path, DuplicateFinding]]:
    """An orphaned sidecar is ignored."""
    for media in scan.media:
        sidecar = scan.sidecar(media.name, DUPLICATE_SIDECAR_SUFFIX)
        if sidecar is None:
            continue

        finding = duplicate_finding_from_sidecar(sidecar.path, sidecar.mtime_ns, sidecar.size)
        if finding is not None:
            yield media.path, finding

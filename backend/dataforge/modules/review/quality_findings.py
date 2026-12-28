"""Check quality's sidecar: findings plus the size and mtime of the file they describe.

Named after the whole filename. Findings describe pixels, so a file changed since the check
reads as unchecked rather than carrying another version's verdict. A hand-written record with
no ``checked`` stat, such as the sample dataset's, applies to whatever file is there.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from pydantic import ValidationError

from dataforge.assets.changes import Changes
from dataforge.assets.constants import QUALITY_SIDECAR_SUFFIX
from dataforge.assets.stat_cache import cached_by_stat
from dataforge.modules.review.wire import QualityFinding


@dataclass(frozen=True)
class QualityRecord:
    findings: tuple[QualityFinding, ...]
    #: The checked file's size and mtime; ``None`` for a hand-written record.
    size: int | None
    mtime_ns: int | None

    def describes(self, size: int, mtime_ns: int) -> bool:
        if self.size is None or self.mtime_ns is None:
            return True
        return self.size == size and self.mtime_ns == mtime_ns


def quality_file_path(media_path: Path) -> Path:
    return media_path.with_name(media_path.name + QUALITY_SIDECAR_SUFFIX)


def _record_from_json(raw: bytes) -> QualityRecord | None:
    # Bytes, so ``json.loads`` skips a Notepad BOM.
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    checked = data.get("checked")
    entries = data.get("findings")
    if not isinstance(entries, list):
        return None
    size = mtime_ns = None
    if checked is not None:
        if not isinstance(checked, dict):
            return None
        size, mtime_ns = checked.get("size"), checked.get("mtime_ns")
        if not isinstance(size, int) or not isinstance(mtime_ns, int):
            return None
    findings: list[QualityFinding] = []
    for entry in entries:
        try:
            findings.append(QualityFinding.model_validate(entry))
        except ValidationError:
            # A kind from another version is dropped, not the whole record.
            continue
    return QualityRecord(tuple(findings), size, mtime_ns)


def quality_record_from_sidecar(
    sidecar_path: Path, mtime_ns: int, size: int
) -> QualityRecord | None:
    """For a sidecar the caller has already stat'ed."""
    return cached_by_stat(
        "quality",
        sidecar_path,
        mtime_ns,
        size,
        lambda: _record_from_json(sidecar_path.read_bytes()),
        lambda: None,
    )


def current_quality_findings(
    sidecar_path: Path,
    sidecar_mtime_ns: int,
    sidecar_size: int,
    media_mtime_ns: int,
    media_size: int,
) -> list[QualityFinding]:
    """Empty for a record of an earlier version of the file."""
    record = quality_record_from_sidecar(sidecar_path, sidecar_mtime_ns, sidecar_size)
    if record is None or not record.describes(media_size, media_mtime_ns):
        return []
    return list(record.findings)


def save_quality_findings(
    media_path: Path,
    findings: Sequence[QualityFinding],
    *,
    size: int,
    mtime_ns: int,
    changes: Changes,
) -> None:
    """``size`` and ``mtime_ns`` from before the read, so a file changed meanwhile reads stale.

    No findings removes the sidecar, so a clean file carries nothing.
    """
    sidecar_path = quality_file_path(media_path)
    with changes.begin([sidecar_path], "caption", direction="replace") as change:
        if not findings:
            if sidecar_path.is_file():
                change.remove(sidecar_path, commit_point=True)
            return
        payload = {
            "checked": {"size": size, "mtime_ns": mtime_ns},
            "findings": [finding.model_dump(mode="json") for finding in findings],
        }
        change.write(sidecar_path, json.dumps(payload, indent=2) + "\n", commit_point=True)


def delete_quality_file(media_path: Path, *, changes: Changes) -> None:
    sidecar_path = quality_file_path(media_path)
    with changes.begin([sidecar_path], "caption", direction="replace") as change:
        if sidecar_path.is_file():
            change.remove(sidecar_path, commit_point=True)

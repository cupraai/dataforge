"""One rule pairing media with staged candidates, for the listing, fingerprint and accept."""

from __future__ import annotations

import json
from collections.abc import Container
from pathlib import Path

from dataforge.assets.constants import (
    COMFY_CANDIDATE_SIDECAR_SUFFIX,
    COMFY_CANDIDATE_SUFFIXES,
    STAGING_DIR_NAME,
)
from dataforge.assets.stat_cache import cached_by_stat


def candidate_sidecar_name(candidate_name: str) -> str:
    return f"{candidate_name}{COMFY_CANDIDATE_SIDECAR_SUFFIX}"


def candidate_sidecar_path(candidate: Path) -> Path:
    return candidate.with_name(candidate_sidecar_name(candidate.name))


_MAX_CANDIDATE_SIDECAR_BYTES = 256 * 1024


def candidate_preset_from_sidecar(sidecar_path: Path, mtime_ns: int, size: int) -> str | None:
    """For a record the caller has already stat'ed; ``None`` when it cannot be read."""
    if size > _MAX_CANDIDATE_SIDECAR_BYTES:
        return None

    def load() -> str | None:
        try:
            record = json.loads(sidecar_path.read_bytes())
        except ValueError, RecursionError:
            return None
        preset = record.get("preset") if isinstance(record, dict) else None
        return preset if isinstance(preset, str) else None

    return cached_by_stat("candidate", sidecar_path, mtime_ns, size, load, lambda: None)


def candidate_name_for(
    media_name: str, staged: Container[str], folder_names: Container[str]
) -> str | None:
    if media_name in staged:
        return media_name

    stem, dot, suffix = media_name.rpartition(".")
    if not dot:
        return None

    own_suffix = f".{suffix.lower()}"
    for candidate_suffix in COMFY_CANDIDATE_SUFFIXES:
        # Reaching here means the exact-name file is not staged.
        if candidate_suffix == own_suffix:
            continue

        staged_name = f"{stem}{candidate_suffix}"
        # A sibling of that exact name owns the candidate outright.
        if staged_name in staged and staged_name not in folder_names:
            return staged_name

    return None


def candidate_path_for(media: Path) -> Path | None:
    """For the settle path, which has no scan."""
    staging = media.parent / STAGING_DIR_NAME
    name = candidate_name_for(
        media.name, _DirectoryNames(staging, files_only=True), _DirectoryNames(media.parent)
    )
    return staging / name if name is not None else None


class _DirectoryNames:
    def __init__(self, folder: Path, *, files_only: bool = False) -> None:
        self.folder = folder
        self.files_only = files_only

    def __contains__(self, name: object) -> bool:
        if not isinstance(name, str):
            return False
        path = self.folder / name
        return path.is_file() if self.files_only else path.exists()

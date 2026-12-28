from __future__ import annotations

import logging
import os
import re
import shutil
import tempfile
from pathlib import Path
from typing import BinaryIO

from dataforge.assets.changes import Changes
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.companions import CompanionRegistry
from dataforge.assets.constants import (
    GALLERY_EXTENSIONS,
    IMPORT_EXTENSIONS,
    SIDECAR_EXTENSIONS,
    SYSPROMPT_FILENAME,
)
from dataforge.platform.files.trash import delete_path

logger = logging.getLogger(__name__)

_INVALID_FILENAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def sanitize_filename(name: str) -> str | None:
    cleaned = Path(name).name.strip()
    if not cleaned or cleaned in {".", ".."}:
        return None
    if _INVALID_FILENAME_RE.search(cleaned):
        return None
    return cleaned


def is_importable_filename(name: str, *, companions: CompanionRegistry) -> bool:
    if name == SYSPROMPT_FILENAME:
        return True
    suffix = Path(name).suffix.lower()
    if suffix in SIDECAR_EXTENSIONS:
        return companions.is_caption_sidecar_name(name)
    return suffix in IMPORT_EXTENSIONS


def classify_import_filenames(
    filenames: list[str], *, companions: CompanionRegistry
) -> tuple[list[str], list[str]]:
    importable: list[str] = []
    rejected: list[str] = []

    for raw_name in filenames:
        name = sanitize_filename(raw_name)
        if name is None or not is_importable_filename(name, companions=companions):
            rejected.append(raw_name)
            continue
        importable.append(name)

    return importable, rejected


def preview_import(
    folder: Path, filenames: list[str], *, companions: CompanionRegistry
) -> dict[str, list[str]]:
    importable, rejected = classify_import_filenames(filenames, companions=companions)
    existing = _existing_file_names(folder)

    conflicts = [name for name in importable if name in existing]
    new_files = [name for name in importable if name not in existing]

    return {
        "importable": importable,
        "new_files": new_files,
        "conflicts": conflicts,
        "rejected": rejected,
    }


def _replace_direct(staged: Path, target: Path, _stale: Path) -> None:
    os.replace(staged, target)


def _stage_uploads(
    folder: Path,
    pending: list[tuple[str, Path, BinaryIO]],
) -> list[tuple[str, Path, Path]]:
    """Stage every upload to a ``.import-*.tmp`` file before publishing any live file."""
    staged: list[tuple[str, Path, Path]] = []
    staged_index: dict[str, int] = {}
    try:
        for name, destination, stream in pending:
            descriptor, temporary_name = tempfile.mkstemp(
                prefix=".import-", suffix=".tmp", dir=folder
            )
            temporary = Path(temporary_name)
            try:
                with os.fdopen(descriptor, "wb") as handle:
                    shutil.copyfileobj(stream, handle)
            except BaseException:
                temporary.unlink(missing_ok=True)
                raise

            key = os.path.normcase(name)
            if key in staged_index:
                prev_idx = staged_index[key]
                staged[prev_idx][2].unlink(missing_ok=True)
                staged[prev_idx] = (name, destination, temporary)
            else:
                staged_index[key] = len(staged)
                staged.append((name, destination, temporary))
    except BaseException:
        for _name, _dst, temporary in staged:
            temporary.unlink(missing_ok=True)
        raise
    return staged


def _stage_and_publish(
    folder: Path,
    candidates: list[tuple[str, Path, BinaryIO]],
    *,
    changes: Changes,
    overwrite: bool,
    copied: list[str],
    skipped: list[str],
) -> None:
    """Open a ``Changes`` row before staging so even mid-upload crashes sweep temp files."""
    direction = "replace" if overwrite else "undo"
    pending = list(candidates)
    while pending:
        destinations = list({os.path.normcase(str(dst)): dst for _, dst, _ in pending}.values())
        try:
            with changes.begin(destinations, "import", direction=direction) as change:
                staged = _stage_uploads(folder, pending)
                try:
                    if overwrite:
                        replaced_state: list[Path] = []
                        for _name, dst, tmp in staged:
                            change.plan_replace(dst, tmp)
                            if dst.suffix.lower() in GALLERY_EXTENSIONS and dst.is_file():
                                replaced_state.extend(changes.companions.replaced_import_paths(dst))
                        if replaced_state:
                            change.plan_trash(*replaced_state)

                        for name, dst, tmp in staged:
                            change.replace(dst, tmp, publish=_replace_direct)
                            copied.append(name)

                        for path in replaced_state:
                            try:
                                change.trash(path, trasher=delete_path)
                            except OSError as error:
                                logger.warning(
                                    "Failed to discard %s after an overwrite: %s",
                                    path.name,
                                    error,
                                )
                    else:
                        for name, dst, tmp in staged:
                            try:
                                change.create(dst, tmp)
                            except FileExistsError:
                                skipped.append(name)
                                continue
                            copied.append(name)
                finally:
                    for _name, _dst, temporary in staged:
                        temporary.unlink(missing_ok=True)
            return
        except MediaBusyError:
            # Skip files currently claimed by a render or edit and retry the remaining batch.
            remaining: list[tuple[str, Path, BinaryIO]] = []
            for entry in pending:
                name, dst, _stream = entry
                if changes.claims.is_claimed(dst):
                    skipped.append(name)
                else:
                    remaining.append(entry)
            if len(remaining) == len(pending):
                # Claim cleared or contested between begin and is_claimed: skip the batch safely.
                for name, _dst, _stream in pending:
                    skipped.append(name)
                return
            pending = remaining


def import_uploaded_files(
    folder: Path,
    uploads: list[tuple[str, BinaryIO]],
    *,
    changes: Changes,
    overwrite: bool = False,
) -> dict[str, list[str]]:
    importable_names, rejected = classify_import_filenames(
        [name for name, _ in uploads], companions=changes.companions
    )
    allowed = set(importable_names)

    copied: list[str] = []
    skipped: list[str] = []
    candidates: list[tuple[str, Path, BinaryIO]] = []

    for raw_name, stream in uploads:
        name = sanitize_filename(raw_name)
        if name is None or name not in allowed:
            continue

        destination = folder / name
        if destination.exists() and not overwrite:
            skipped.append(name)
            continue

        candidates.append((name, destination, stream))

    if candidates:
        _stage_and_publish(
            folder,
            candidates,
            changes=changes,
            overwrite=overwrite,
            copied=copied,
            skipped=skipped,
        )

    return {
        "copied": copied,
        "skipped": skipped,
        "rejected": rejected,
    }


def _existing_file_names(folder: Path) -> set[str]:
    names: set[str] = set()
    try:
        # On 3.12 `iterdir` is a generator, so it fails once iterated.
        entries = list(folder.iterdir())
    except OSError:
        return names

    for entry in entries:
        try:
            if entry.is_file():
                names.add(entry.name)
        except OSError:
            continue

    return names

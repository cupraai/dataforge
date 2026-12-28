"""Group-level media rename helpers and in-folder batch rename journal recovery.

Kept in its own Level-1 module (without importing ``changes.py``) so both ``assets.changes``
(folder sweeps) and ``assets.rename`` / ``library.operations.batch_rename`` can call it with
zero circular imports.
"""

from __future__ import annotations

import errno
import filecmp
import logging
import os
import shutil
from collections.abc import Callable
from functools import partial
from pathlib import Path
from typing import Literal, Protocol

from pydantic import BaseModel, ValidationError

from dataforge.assets.candidate_pairing import candidate_path_for
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.companions import CompanionRegistry, group_target
from dataforge.assets.stars import move_star
from dataforge.platform.db import Database
from dataforge.platform.files.paths import is_plain_filename, resolve_path
from dataforge.platform.files.write import retry_while_locked, write_text_atomic

logger = logging.getLogger(__name__)

#: So no listing mistakes it for a media file.
RENAME_TEMP_PREFIX = ".__df_rename_media_"
#: The plan, written before the first rename, so a restart or sweep can put every name back.
RENAME_JOURNAL_NAME = f"{RENAME_TEMP_PREFIX}journal.json"
MAX_RENAME_JOURNAL_BYTES = 16 * 1024 * 1024

#: (original, temporary, target) media paths of one file.
type RenameEntry = tuple[Path, Path, Path]
type RenameGroupFn = Callable[[Path, Path], None]


class RenameChangeRecorder(Protocol):
    """Minimal subset of :class:`FileChange` used when recording a single-file group rename."""

    def move(self, source: Path, target: Path, *, overwrite: bool = False) -> None: ...

    def copy(self, source: Path, target: Path) -> None: ...

    def plan_write(
        self, target: Path, data: bytes | str, *, commit_point: bool = False
    ) -> None: ...

    def write(self, target: Path, data: bytes | str, *, commit_point: bool = False) -> None: ...

    def plan_remove(self, *paths: Path, commit_point: bool = False) -> None: ...

    def remove(self, path: Path, *, commit_point: bool = False) -> None: ...


class _RenameJournal(BaseModel):
    #: 1 while names only move between original and temporary, 2 once targets are taken.
    phase: Literal[1, 2]
    entries: list[tuple[str, str, str]]


def rename_media_group(
    source_media: Path,
    target_media: Path,
    *,
    companions: CompanionRegistry,
    db: Database,
    change: RenameChangeRecorder | None = None,
    repoint: bool = True,
    repoint_from: Path | None = None,
) -> None:
    """Shared files are copied; an identical one already there merges."""
    if source_media == target_media:
        # Every sidecar would compare equal to itself.
        return
    shared = companions.shared_stem_paths(source_media)
    # (original, target, copied): a copy is undone by removing it.
    renamed: list[tuple[Path, Path, bool]] = []
    # Identical sidecars already present at the target are unlinked only after all moves succeed.
    merged_duplicates: list[Path] = []
    try:
        for path in companions.media_group_paths(source_media):
            target = group_target(source_media, target_media, path)
            if path != source_media and target.is_file() and filecmp.cmp(path, target, False):
                # A sibling renamed earlier already carried this file here.
                if path not in shared:
                    merged_duplicates.append(path)
                continue
            if target.exists():
                raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST), str(target))
            if path in shared:
                if change is not None:
                    change.copy(path, target)
                else:
                    shutil.copy2(path, target)
                renamed.append((path, target, True))
            else:
                if change is not None:
                    change.move(path, target, overwrite=False)
                else:
                    retry_while_locked(partial(path.rename, target))
                renamed.append((path, target, False))
        if repoint:
            origin = repoint_from if repoint_from is not None else source_media
            if change is not None:
                updates = companions.repoint_updates(origin, target_media)
                for path, updated in updates:
                    change.plan_write(path, updated, commit_point=True)
                if merged_duplicates:
                    change.plan_remove(*merged_duplicates, commit_point=True)
                for path, updated in updates:
                    change.write(path, updated, commit_point=True)
            else:
                companions.repoint_renamed(origin, target_media)
        elif change is not None and merged_duplicates:
            change.plan_remove(*merged_duplicates, commit_point=True)
    except OSError:
        for original, target, copied in reversed(renamed):
            try:
                if copied:
                    retry_while_locked(partial(target.unlink, missing_ok=True))
                else:
                    retry_while_locked(partial(target.rename, original))
            except OSError:
                logger.exception("Failed to restore %s from %s", original, target)
        raise
    for duplicate in merged_duplicates:
        try:
            if change is not None:
                change.remove(duplicate, commit_point=True)
            else:
                retry_while_locked(duplicate.unlink)
        except OSError:
            logger.warning("Failed to remove merged duplicate sidecar %s", duplicate, exc_info=True)
    move_star(db, source_media, target_media)


def _check_target_conflict(target_path: Path, moving_sources: set[Path]) -> None:
    if not target_path.exists():
        return
    if resolve_path(target_path) in moving_sources:
        return
    raise ValueError(f'Cannot rename files: "{target_path.name}" already exists in this folder.')


def check_rename_conflicts(
    media: Path,
    target_media: Path,
    moving_sources: set[Path],
    *,
    companions: CompanionRegistry,
) -> None:
    """Raises ``ValueError`` if a group file would land on one that stays."""
    _check_target_conflict(target_media, moving_sources)

    for related in companions.media_group_paths(media):
        if related == media:
            continue
        _check_target_conflict(group_target(media, target_media, related), moving_sources)

    candidate = candidate_path_for(media)
    if candidate is not None:
        renamed = group_target(media, target_media, candidate)
        # A same-named folder file would own the candidate.
        if renamed.name != target_media.name:
            _check_target_conflict(target_media.parent / renamed.name, moving_sources)


def _validated_journal_path(folder: Path, root: Path, name: str) -> Path:
    if not is_plain_filename(name):
        raise ValueError(f"Invalid file name in rename journal: {name!r}")
    candidate = folder / name
    if candidate.is_symlink():
        raise ValueError(f"Rename journal cannot target a symlink: {name!r}")
    if candidate.resolve(strict=False).parent != root:
        raise ValueError(f"Rename journal path escapes folder: {name!r}")
    return candidate


def write_rename_journal(folder: Path, entries: list[RenameEntry], phase: Literal[1, 2]) -> None:
    names = [(original.name, temp.name, target.name) for original, temp, target in entries]
    journal = _RenameJournal(phase=phase, entries=names)
    write_text_atomic(folder / RENAME_JOURNAL_NAME, journal.model_dump_json(indent=2))


def close_rename_journal(
    folder: Path, entries: list[RenameEntry], *, complete: bool = True
) -> None:
    """Kept while a temporary name or partial phase-2 rollback remains."""
    if complete and not any(temp.exists() for _original, temp, _target in entries):
        (folder / RENAME_JOURNAL_NAME).unlink(missing_ok=True)


def rollback_temp_entries(
    temp_entries: list[RenameEntry],
    *,
    rename_group: RenameGroupFn,
    log: logging.Logger = logger,
) -> None:
    for original_media, temp_media, _target_media in reversed(temp_entries):
        if not temp_media.exists():
            continue
        try:
            rename_group(temp_media, original_media)
        except OSError:
            log.exception("Failed to restore %s; it is left as %s", original_media, temp_media)


def undo_second_pass(
    folder: Path,
    temp_entries: list[RenameEntry],
    *,
    rename_group: RenameGroupFn,
    log: logging.Logger = logger,
) -> bool:
    """Every target back to its temporary name, then the journal says so."""
    # Only a target that took its temporary name's place: no original is back yet.
    for original_media, temp_media, target_media in reversed(temp_entries):
        if temp_media.exists() or not target_media.exists():
            continue
        try:
            rename_group(target_media, temp_media)
        except OSError:
            log.exception("Failed to restore %s; it is left as %s", original_media, target_media)
    undone = all(temp.exists() for _original, temp, _target in temp_entries)
    if undone:
        write_rename_journal(folder, temp_entries, phase=1)
    return undone


def rollback_after_phase2_failure(
    folder: Path,
    temp_entries: list[RenameEntry],
    *,
    rename_group: RenameGroupFn,
    log: logging.Logger = logger,
) -> bool:
    undone = undo_second_pass(folder, temp_entries, rename_group=rename_group, log=log)
    if undone:
        rollback_temp_entries(temp_entries, rename_group=rename_group, log=log)
    return undone


def restore_interrupted_rename(
    folder: Path,
    *,
    rename_group: RenameGroupFn,
    log: logging.Logger = logger,
    claims: ClaimRegistry | None = None,
) -> bool:
    """Put back every name an interrupted rename moved; returns True if a journal was present."""
    path = folder / RENAME_JOURNAL_NAME
    if path.is_symlink():
        raise ValueError(f"Cannot read {path.name}: rename journal cannot be a symlink")
    try:
        if path.stat().st_size > MAX_RENAME_JOURNAL_BYTES:
            raise ValueError(f"Cannot read {path.name}: rename journal is too large")
        journal = _RenameJournal.model_validate_json(path.read_bytes())
    except FileNotFoundError:
        return False
    except (OSError, ValidationError) as exc:
        raise ValueError(f"Cannot read {path.name} to undo an interrupted rename: {exc}") from exc

    root = folder.resolve()
    entries = [
        (
            _validated_journal_path(folder, root, original),
            _validated_journal_path(folder, root, temp),
            _validated_journal_path(folder, root, target),
        )
        for original, temp, target in journal.entries
    ]
    if claims is None:
        raise RuntimeError("restore_interrupted_rename requires an explicit ClaimRegistry")
    with claims.claim([entry_path for entry in entries for entry_path in entry], "rename"):
        log.warning("Restoring the names an interrupted rename in %s changed", folder)
        phase2_undone = (
            True
            if journal.phase == 1
            else undo_second_pass(folder, entries, rename_group=rename_group, log=log)
        )
        if phase2_undone:
            rollback_temp_entries(entries, rename_group=rename_group, log=log)
        close_rename_journal(folder, entries, complete=phase2_undone)
    return True

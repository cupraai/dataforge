from __future__ import annotations

import errno
import filecmp
import logging
import os
import shutil
import uuid
from collections.abc import Sequence
from contextlib import suppress
from functools import partial
from pathlib import Path
from typing import Literal

from dataforge.assets.candidate_pairing import candidate_path_for
from dataforge.assets.changes import Changes, FileChange
from dataforge.assets.companions import CompanionRegistry, group_target, stem_siblings
from dataforge.assets.importing import _existing_file_names
from dataforge.assets.stars import forget_star, move_star
from dataforge.platform.errors import ConflictError, DomainError, InvalidInputError, StorageError
from dataforge.platform.files.paths import resolve_path
from dataforge.platform.files.write import retry_while_locked

logger = logging.getLogger(__name__)

TransferMode = Literal["copy", "move"]


def colliding_sidecars(
    source: Path, destination_media: Path, *, companions: CompanionRegistry
) -> list[Path]:
    """Destination files the move would replace; a byte-identical one is not a collision."""
    collisions: list[Path] = []
    for path in companions.media_group_paths(source)[1:]:
        target = group_target(source, destination_media, path)
        if target.is_file() and not filecmp.cmp(path, target, shallow=False):
            collisions.append(target)
    return collisions


def preview_media_transfer(
    destination: Path, source_paths: list[Path], *, companions: CompanionRegistry
) -> dict[str, list[str]]:
    destination = resolve_path(destination)
    existing_names = _existing_file_names(destination)

    eligible: list[str] = []
    conflicts: list[str] = []
    skipped: list[str] = []

    for source in source_paths:
        source = resolve_path(source)
        if resolve_path(source.parent) == destination:
            skipped.append(str(source))
            continue

        name = source.name
        if name in existing_names or colliding_sidecars(
            source, destination / name, companions=companions
        ):
            conflicts.append(name)
        else:
            eligible.append(name)

    return {
        "eligible": eligible,
        "conflicts": conflicts,
        "skipped": skipped,
    }


def move_one_file(source: Path, destination: Path) -> None:
    try:
        retry_while_locked(partial(os.replace, source, destination))
        return
    except OSError as exc:
        if exc.errno != errno.EXDEV:
            raise

    try:
        retry_while_locked(partial(shutil.copy2, source, destination))
        retry_while_locked(source.unlink)
    except OSError:
        remove_transfer_file(destination)
        raise


def _copy_one_file(source: Path, destination: Path) -> None:
    try:
        retry_while_locked(partial(shutil.copy2, source, destination))
    except OSError:
        remove_transfer_file(destination)
        raise


def transfer_one_file(source: Path, destination: Path, mode: TransferMode) -> None:
    if mode == "copy":
        _copy_one_file(source, destination)
        return
    move_one_file(source, destination)


def remove_transfer_file(path: Path) -> None:
    try:
        retry_while_locked(partial(path.unlink, missing_ok=True))
    except OSError as exc:
        logger.warning("Failed to remove transfer file %s: %s", path, exc)


def _fresh_transfer_backup_path(destination: Path) -> Path:
    while True:
        candidate = destination.parent / f".transfer-backup-{uuid.uuid4().hex[:12]}"
        if not candidate.exists():
            return candidate


def backup_transfer_destination(
    destination: Path, *, change: FileChange | None = None
) -> Path | None:
    if not destination.is_file():
        return None
    backup = _fresh_transfer_backup_path(destination)
    try:
        if change is not None:
            change.move(
                destination,
                backup,
                overwrite=True,
                mover=lambda s, t, overwrite: retry_while_locked(partial(os.replace, s, t)),
            )
        else:
            retry_while_locked(partial(os.replace, destination, backup))
    except OSError:
        remove_transfer_file(backup)
        raise
    return backup


def undo_transfer(done: list[tuple[Path, Path, TransferMode]]) -> set[Path]:
    """A move copies what a same-stem sibling still shares."""
    unrestored: set[Path] = set()
    for origin, destination, mode in reversed(done):
        try:
            if mode == "copy":
                retry_while_locked(partial(destination.unlink, missing_ok=True))
            else:
                move_one_file(destination, origin)
        except OSError as exc:
            unrestored.add(destination)
            logger.warning("Failed to undo %s from %s to %s: %s", mode, origin, destination, exc)
    return unrestored


def restore_transfer_backups(backups: list[tuple[Path, Path]], unrestored: set[Path]) -> None:
    for destination, backup in reversed(backups):
        if destination in unrestored:
            logger.warning("Original destination %s preserved at %s", destination, backup)
            continue
        try:
            retry_while_locked(partial(os.replace, backup, destination))
        except OSError as exc:
            logger.warning(
                "Failed to restore %s; backup retained at %s: %s", destination, backup, exc
            )


def _replaced_sidecars_to_discard(
    destination_media: Path, arrived: set[Path], *, companions: CompanionRegistry
) -> list[Path]:
    """Except what a same-stem sibling still shares."""
    shared = companions.shared_stem_paths(destination_media)
    return [
        path
        for path in companions.media_group_paths(destination_media)
        if path not in arrived and path not in shared
    ]


def discard_replaced_sidecars(
    destination_media: Path,
    arrived: set[Path],
    *,
    companions: CompanionRegistry,
    change: FileChange | None = None,
) -> None:
    """Except what a same-stem sibling still shares."""
    for path in _replaced_sidecars_to_discard(destination_media, arrived, companions=companions):
        try:
            if change is not None:
                change.remove(path, commit_point=True)
            else:
                retry_while_locked(path.unlink)
        except OSError as exc:
            logger.warning("Failed to remove replaced sidecar %s: %s", path.name, exc)


def transfer_media_with_sidecars(
    source: Path,
    destination_folder: Path,
    *,
    changes: Changes,
    mode: TransferMode,
    overwrite: bool = False,
) -> dict[str, object]:
    source = resolve_path(source)
    destination_folder = resolve_path(destination_folder)
    destination_media = destination_folder / source.name
    companions = changes.companions

    # An overwrite must not land under a render or caption edit touching destination sidecars.
    with changes.begin(
        [
            *companions.media_group_paths(source),
            destination_media,
            *companions.media_group_paths(destination_media),
        ],
        "move",
        direction="undo",
    ) as change:
        return _transfer_claimed(
            source,
            destination_media,
            changes=changes,
            mode=mode,
            overwrite=overwrite,
            change=change,
        )


def _transfer_claimed(
    source: Path,
    destination_media: Path,
    *,
    changes: Changes,
    mode: TransferMode,
    overwrite: bool,
    change: FileChange,
) -> dict[str, object]:
    companions = changes.companions
    destination_folder = destination_media.parent
    if source.parent == destination_folder:
        raise InvalidInputError("File is already in the destination folder")

    replacing = destination_media.exists()
    if replacing and not overwrite:
        raise ConflictError("File already exists in the destination folder")

    collisions = colliding_sidecars(source, destination_media, companions=companions)
    if collisions and not overwrite:
        raise ConflictError(f"{collisions[0].name} already exists in the destination folder")
    owners = stem_siblings(destination_media)
    owned = companions.stem_keyed_paths(owners[0]) if owners else set()
    for collision in collisions:
        if collision in owned:
            raise ConflictError(f"{collision.name} belongs to {owners[0].name} in the destination")

    candidate = candidate_path_for(source)
    # A same-named destination file would claim it.
    if (
        candidate is not None
        and candidate.name != source.name
        and (destination_folder / candidate.name).exists()
    ):
        raise ConflictError(
            f"Its staged candidate would pair with {candidate.name} in the destination"
        )

    # A move leaves a copy of what a sibling still shares.
    shared = companions.shared_stem_paths(source) if mode == "move" else set()
    done: list[tuple[Path, Path, TransferMode]] = []
    backups: list[tuple[Path, Path]] = []
    created_dirs: list[Path] = []

    for path in companions.media_group_paths(source):
        destination = group_target(source, destination_media, path)
        path_mode: TransferMode = "copy" if path in shared else mode
        try:
            if not destination.parent.exists():
                destination.parent.mkdir()
                created_dirs.append(destination.parent)
                change.record_created_dir(destination.parent)
            backup = backup_transfer_destination(destination, change=change)
            if backup is not None:
                backups.append((destination, backup))
            # Touch mtime when replacing so the source's time cannot hide changes from caches.
            touch = backup is not None
            if path_mode == "copy":
                change.copy(path, destination, touch_mtime=touch, copier=_copy_one_file)
            else:
                change.move(
                    path,
                    destination,
                    overwrite=True,
                    touch_mtime=touch,
                    mover=lambda s, t, overwrite: move_one_file(s, t),
                )
        except OSError as exc:
            unrestored = undo_transfer(done)
            restore_transfer_backups(backups, unrestored)
            for created in reversed(created_dirs):
                with suppress(OSError):
                    created.rmdir()
            raise StorageError(f"Failed to {mode} {path.name}: {exc}") from exc

        done.append((path, destination, path_mode))

    # A copy is a new file, so it starts unstarred, and a replaced file's star goes with it.
    if mode == "move":
        move_star(changes.db, source, destination_media)
    elif replacing:
        forget_star(changes.db, destination_media)

    arrived = {destination for _, destination, _ in done}
    to_discard = (
        _replaced_sidecars_to_discard(destination_media, arrived, companions=companions)
        if replacing
        else []
    )
    cleanup_paths = [*(backup for _, backup in backups), *to_discard]
    if cleanup_paths:
        # Commit point: once the first backup is dropped, crash recovery finishes remaining drops.
        change.plan_remove(*cleanup_paths, commit_point=True)

    for _, backup in backups:
        try:
            change.remove(backup, commit_point=True)
        except OSError as exc:
            logger.warning("Failed to remove transfer file %s: %s", backup, exc)
    for stale_sidecar in to_discard:
        try:
            change.remove(stale_sidecar, commit_point=True)
        except OSError as exc:
            logger.warning("Failed to remove replaced sidecar %s: %s", stale_sidecar.name, exc)

    return {
        "source": str(source),
        "destination": str(destination_media),
        "files": [origin.name for origin, _, _ in done],
    }


def transfer_media_batch(
    destination_folder: Path,
    source_paths: list[Path],
    *,
    changes: Changes,
    mode: TransferMode,
    overwrite: bool = False,
) -> dict[str, Sequence[object]]:
    preview = preview_media_transfer(
        destination_folder, source_paths, companions=changes.companions
    )
    allowed_names = set(preview["eligible"])
    if overwrite:
        allowed_names.update(preview["conflicts"])

    transferred: list[dict[str, object]] = []
    skipped = list(preview["skipped"])
    failed: list[dict[str, str]] = []

    for source in source_paths:
        source = resolve_path(source)
        if source.name not in allowed_names:
            continue

        try:
            transferred.append(
                transfer_media_with_sidecars(
                    source,
                    destination_folder,
                    changes=changes,
                    mode=mode,
                    overwrite=overwrite,
                )
            )
        except DomainError as exc:
            failed.append({"path": str(source), "detail": exc.detail})
        except OSError as exc:
            logger.warning("Failed to %s %s: %s", mode, source, exc)
            failed.append({"path": str(source), "detail": str(exc)})

    return {
        "transferred": transferred,
        "skipped": skipped,
        "failed": failed,
    }

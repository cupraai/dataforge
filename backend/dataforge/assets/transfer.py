from __future__ import annotations

import errno
import filecmp
import logging
import os
import shutil
import tempfile
from collections.abc import Sequence
from contextlib import suppress
from functools import partial
from pathlib import Path
from typing import Literal

from fastapi import HTTPException

from dataforge.assets.candidate_pairing import candidate_path_for
from dataforge.assets.claims import MediaBusyError, claim
from dataforge.assets.companions import (
    group_target,
    media_group_paths,
    shared_stem_paths,
    stem_keyed_paths,
    stem_siblings,
)
from dataforge.assets.importing import _existing_file_names
from dataforge.assets.stars import forget_star, move_star
from dataforge.platform.files.paths import resolve_path
from dataforge.platform.files.write import retry_while_locked

logger = logging.getLogger(__name__)

TransferMode = Literal["copy", "move"]


def colliding_sidecars(source: Path, destination_media: Path) -> list[Path]:
    """Destination files the move would replace; a byte-identical one is not a collision."""
    collisions: list[Path] = []
    for path in media_group_paths(source)[1:]:
        target = group_target(source, destination_media, path)
        if target.is_file() and not filecmp.cmp(path, target, shallow=False):
            collisions.append(target)
    return collisions


def preview_media_transfer(destination: Path, source_paths: list[Path]) -> dict[str, list[str]]:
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
        if name in existing_names or colliding_sidecars(source, destination / name):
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


def transfer_one_file(source: Path, destination: Path, mode: TransferMode) -> None:
    if mode == "copy":
        try:
            retry_while_locked(partial(shutil.copy2, source, destination))
        except OSError:
            remove_transfer_file(destination)
            raise
        return
    move_one_file(source, destination)


def remove_transfer_file(path: Path) -> None:
    try:
        retry_while_locked(partial(path.unlink, missing_ok=True))
    except OSError as exc:
        logger.warning("Failed to remove transfer file %s: %s", path, exc)


def backup_transfer_destination(destination: Path) -> Path | None:
    if not destination.is_file():
        return None
    descriptor, name = tempfile.mkstemp(prefix=".transfer-backup-", dir=destination.parent)
    os.close(descriptor)
    backup = Path(name)
    try:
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


def discard_replaced_sidecars(destination_media: Path, arrived: set[Path]) -> None:
    """Except what a same-stem sibling still shares."""
    shared = shared_stem_paths(destination_media)
    for path in media_group_paths(destination_media):
        if path in arrived or path in shared:
            continue
        try:
            retry_while_locked(path.unlink)
        except OSError as exc:
            logger.warning("Failed to remove replaced sidecar %s: %s", path.name, exc)


def transfer_media_with_sidecars(
    source: Path,
    destination_folder: Path,
    *,
    mode: TransferMode,
    overwrite: bool = False,
) -> dict[str, object]:
    source = resolve_path(source)
    destination_folder = resolve_path(destination_folder)
    destination_media = destination_folder / source.name

    # An overwrite must not land under a render or caption edit touching destination sidecars.
    with claim(
        [*media_group_paths(source), destination_media, *media_group_paths(destination_media)],
        "move",
    ):
        return _transfer_claimed(source, destination_media, mode=mode, overwrite=overwrite)


def _transfer_claimed(
    source: Path, destination_media: Path, *, mode: TransferMode, overwrite: bool
) -> dict[str, object]:
    destination_folder = destination_media.parent
    if source.parent == destination_folder:
        raise HTTPException(status_code=400, detail="File is already in the destination folder")

    replacing = destination_media.exists()
    if replacing and not overwrite:
        raise HTTPException(
            status_code=409,
            detail="File already exists in the destination folder",
        )

    collisions = colliding_sidecars(source, destination_media)
    if collisions and not overwrite:
        raise HTTPException(
            status_code=409,
            detail=f"{collisions[0].name} already exists in the destination folder",
        )
    owners = stem_siblings(destination_media)
    owned = stem_keyed_paths(owners[0]) if owners else set()
    for collision in collisions:
        if collision in owned:
            raise HTTPException(
                status_code=409,
                detail=f"{collision.name} belongs to {owners[0].name} in the destination",
            )

    candidate = candidate_path_for(source)
    # A same-named destination file would claim it.
    if (
        candidate is not None
        and candidate.name != source.name
        and (destination_folder / candidate.name).exists()
    ):
        raise HTTPException(
            status_code=409,
            detail=f"Its staged candidate would pair with {candidate.name} in the destination",
        )

    # A move leaves a copy of what a sibling still shares.
    shared = shared_stem_paths(source) if mode == "move" else set()
    done: list[tuple[Path, Path, TransferMode]] = []
    backups: list[tuple[Path, Path]] = []
    created_dirs: list[Path] = []

    for path in media_group_paths(source):
        destination = group_target(source, destination_media, path)
        path_mode: TransferMode = "copy" if path in shared else mode
        try:
            if not destination.parent.exists():
                destination.parent.mkdir()
                created_dirs.append(destination.parent)
            backup = backup_transfer_destination(destination)
            if backup is not None:
                backups.append((destination, backup))
            transfer_one_file(path, destination, path_mode)
            if backup is not None:
                # Otherwise the source's time could hide the change from stat-keyed caches.
                os.utime(destination)
        except OSError as exc:
            unrestored = undo_transfer(done)
            restore_transfer_backups(backups, unrestored)
            for created in reversed(created_dirs):
                with suppress(OSError):
                    created.rmdir()
            raise HTTPException(
                status_code=500, detail=f"Failed to {mode} {path.name}: {exc}"
            ) from exc

        done.append((path, destination, path_mode))

    for _, backup in backups:
        remove_transfer_file(backup)
    if replacing:
        discard_replaced_sidecars(destination_media, {destination for _, destination, _ in done})
    # A copy is a new file, so it starts unstarred, and a replaced file's star goes with it.
    if mode == "move":
        move_star(source, destination_media)
    elif replacing:
        forget_star(destination_media)

    return {
        "source": str(source),
        "destination": str(destination_media),
        "files": [origin.name for origin, _, _ in done],
    }


def transfer_media_batch(
    destination_folder: Path,
    source_paths: list[Path],
    *,
    mode: TransferMode,
    overwrite: bool = False,
) -> dict[str, Sequence[object]]:
    preview = preview_media_transfer(destination_folder, source_paths)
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
                    mode=mode,
                    overwrite=overwrite,
                )
            )
        except HTTPException as exc:
            failed.append({"path": str(source), "detail": str(exc.detail)})
        except MediaBusyError as exc:
            failed.append({"path": str(source), "detail": str(exc)})
        except OSError as exc:
            logger.warning("Failed to %s %s: %s", mode, source, exc)
            failed.append({"path": str(source), "detail": str(exc)})

    return {
        "transferred": transferred,
        "skipped": skipped,
        "failed": failed,
    }

"""Edit state per whole filename: ``.bak`` original, ``.edit.json`` record, ``.fills`` archive."""

from __future__ import annotations

import json
import logging
import os
import shutil
from collections.abc import Generator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel, ValidationError

from dataforge.assets.claims import ClaimRegistry, MediaBusyError

if TYPE_CHECKING:
    from dataforge.assets.changes import FileChange
from dataforge.assets.constants import (
    EDIT_BACKUP_SUFFIX,
    EDIT_SIDECAR_SUFFIX,
    EDIT_STALE_SUFFIX,
    EDIT_TEMP_SUFFIX,
    FILL_ASSETS_SUFFIX,
)
from dataforge.platform.files.publish import (
    copy_creation_time,
    publish_replacing,
    sweep_publish_leftovers,
    unlink_quietly,
)
from dataforge.platform.files.trash import TrashService, delete_path
from dataforge.platform.files.write import write_text_atomic

logger = logging.getLogger(__name__)

NO_BACKUP_MESSAGE = "No original is stored for this file"


class PublishedFingerprint(BaseModel):
    """Nanosecond mtimes do not survive a browser."""

    size: int
    modified_us: int


class EditRecord(BaseModel):
    spec: dict[str, Any]
    published: PublishedFingerprint


def backup_path_for(media: Path) -> Path:
    return media.with_name(f"{media.name}{EDIT_BACKUP_SUFFIX}")


def edit_spec_path(media: Path) -> Path:
    return media.with_name(f"{media.name}{EDIT_SIDECAR_SUFFIX}")


def fill_assets_path(media: Path) -> Path:
    return media.with_name(f"{media.name}{FILL_ASSETS_SUFFIX}")


def temp_path_for(media: Path) -> Path:
    return media.with_name(f"{media.name}{EDIT_TEMP_SUFFIX}")


def stale_path_for(media: Path) -> Path:
    return media.with_name(f"{media.name}{EDIT_STALE_SUFFIX}")


def fingerprint_of(path: Path) -> PublishedFingerprint:
    stat = path.stat()
    return PublishedFingerprint(size=stat.st_size, modified_us=stat.st_mtime_ns // 1000)


def _read_record(media: Path) -> EditRecord | None:
    path = edit_spec_path(media)
    try:
        return EditRecord.model_validate_json(path.read_bytes())
    except OSError:
        return None
    except ValidationError:
        logger.warning("Ignoring unreadable edit record %s", path.name, exc_info=True)
        return None


def _write_record(media: Path, record: EditRecord) -> None:
    write_text_atomic(edit_spec_path(media), json.dumps(record.model_dump(), indent=2))


def _is_pending(media: Path, record: EditRecord) -> bool:
    """The record already names the temp file: a publish was cut off before the file landed."""
    try:
        return fingerprint_of(temp_path_for(media)) == record.published
    except OSError:
        return False


def _is_replaced(media: Path, record: EditRecord | None) -> bool:
    """Without a record the backup is trusted, and so is a publish the next sweep finishes."""
    if record is None:
        return False
    try:
        published = fingerprint_of(media) == record.published
    except OSError:
        return False
    return not published and not _is_pending(media, record)


def _kept_backup(media: Path) -> Path | None:
    """``None`` when it no longer belongs to the live file."""
    backup = backup_path_for(media)
    if not backup.is_file() or _is_replaced(media, _read_record(media)):
        return None
    return backup


def has_backup(media: Path) -> bool:
    return _kept_backup(media) is not None


def original_path_for(media: Path) -> Path:
    """The kept backup, else the live file."""
    return _kept_backup(media) or media


def read_spec[SpecT: BaseModel](media: Path, model: type[SpecT]) -> SpecT | None:
    """``None`` for an unedited, unreadable or externally replaced file."""
    record = _read_record(media)
    if record is None or _is_replaced(media, record):
        return None
    try:
        return model.model_validate(record.spec)
    except ValidationError:
        logger.warning("Ignoring an edit spec %s cannot read", model.__name__, exc_info=True)
        return None


def _require_claim(media: Path, claims: ClaimRegistry) -> None:
    if not claims.holds_claim(media):
        raise RuntimeError(f"{media.name} was written without claiming it")


def discard_edit_state(media: Path, *, trash: TrashService | None = None) -> None:
    """Send the backup, record and fill pixels to the bin."""
    for path in (backup_path_for(media), edit_spec_path(media), fill_assets_path(media)):
        if path.is_file():
            delete_path(path, trash=trash)


def adopt_if_replaced(
    media: Path, *, claims: ClaimRegistry, trash: TrashService | None = None
) -> bool:
    """Make an externally replaced live file the new original; True if it was replaced."""
    _require_claim(media, claims)
    if not backup_path_for(media).is_file() or not _is_replaced(media, _read_record(media)):
        return False
    logger.info("%s changed outside DataForge; adopting it as the original", media.name)
    discard_edit_state(media, trash=trash)
    return True


def _keep_creation_time(media: Path, temp_path: Path) -> None:
    """An edit rewrites the file the user already has, so only its modified date may move."""
    try:
        copy_creation_time(media, temp_path)
    except OSError:
        logger.warning("Could not keep the creation date of %s", media.name, exc_info=True)


def _publish_recorded(media: Path, record: EditRecord, *, change: FileChange | None = None) -> None:
    """Publish ``temp_path_for(media)``, whose fingerprint ``record`` holds.

    The record goes first, so a failure leaves either the old or the new pair, and a process
    killed in between leaves a temp file the record names, which the next sweep publishes.
    """
    temp_path = temp_path_for(media)
    spec_path = edit_spec_path(media)
    stale_path = stale_path_for(media)
    try:
        previous = spec_path.read_text(encoding="utf-8")
    except OSError, UnicodeDecodeError:
        previous = None

    encoded = json.dumps(record.model_dump(), indent=2)
    if change is not None:
        # Plan write then replace in execution order so crash recovery sees the full sequence.
        change.plan_write(spec_path, encoded, commit_point=True)
        change.plan_replace(media, temp_path, keep_created=True, stale_path=stale_path)
        change.write(spec_path, encoded, commit_point=True)
    else:
        _write_record(media, record)
    try:
        if change is not None:
            change.replace(
                media,
                temp_path,
                keep_created=True,
                stale_path=stale_path,
                publish=publish_replacing,
            )
        else:
            publish_replacing(temp_path, media, stale_path)
    except Exception:
        with suppress(OSError):
            if previous is None:
                spec_path.unlink(missing_ok=True)
            else:
                write_text_atomic(spec_path, previous)
        raise


def publish_with_spec(
    media: Path,
    spec: BaseModel,
    *,
    claims: ClaimRegistry,
    change: FileChange | None = None,
) -> None:
    """Publish the render waiting at ``temp_path_for(media)``, the name a sweep can finish."""
    _require_claim(media, claims)
    temp_path = temp_path_for(media)
    _keep_creation_time(media, temp_path)
    _publish_recorded(
        media,
        EditRecord(spec=spec.model_dump(), published=fingerprint_of(temp_path)),
        change=change,
    )


def publish_rewrite(rewritten: Path, media: Path, *, claims: ClaimRegistry) -> None:
    """Replace ``media`` with an in-app rewrite of it that keeps its edit lineage.

    A file with no edit state, or one replaced outside DataForge, has no lineage to keep:
    the rewrite simply replaces it, and an external replacement is adopted by the next edit.
    """
    _keep_creation_time(media, rewritten)
    record = _read_record(media)
    if record is None or _is_replaced(media, record):
        publish_replacing(rewritten, media, stale_path_for(media))
        return

    _require_claim(media, claims)
    temp_path = temp_path_for(media)
    os.replace(rewritten, temp_path)
    try:
        _publish_recorded(media, record.model_copy(update={"published": fingerprint_of(temp_path)}))
    finally:
        unlink_quietly(temp_path)


def _finish_cut_off_publish(temp_path: Path, claims: ClaimRegistry) -> None:
    """Publish a temp file its record already names; a busy file's temp is its owner's."""
    media = temp_path.with_name(temp_path.name.removesuffix(EDIT_TEMP_SUFFIX))
    try:
        with claims.claim([media], "render"):
            record = _read_record(media)
            if record is None or not _is_pending(media, record):
                return
            with suppress(OSError):
                if fingerprint_of(media) == record.published:
                    return
            logger.warning("Finishing the interrupted edit of %s", media.name)
            publish_replacing(temp_path, media, stale_path_for(media))
    except MediaBusyError:
        return
    except OSError:
        logger.warning("Could not finish the interrupted edit of %s", media.name, exc_info=True)


def sweep_edit_temp_files(folder: Path, *, claims: ClaimRegistry) -> None:
    """Finish publishes a killed process cut off, then drop the other leftovers."""
    with suppress(OSError):
        for temp_path in list(folder.glob(f"*{EDIT_TEMP_SUFFIX}")):
            _finish_cut_off_publish(temp_path, claims)
    sweep_publish_leftovers(
        folder,
        temp_suffix=EDIT_TEMP_SUFFIX,
        stale_suffix=EDIT_STALE_SUFFIX,
        is_busy=claims.is_claimed,
    )


@dataclass(frozen=True)
class EditStart:
    #: The file to render from.
    source: Path
    #: Replaced outside DataForge and now the original.
    adopted: bool
    #: True when this call created ``.bak`` for a previously unedited file.
    created_backup: bool = False


def begin_edit(
    media: Path, *, claims: ClaimRegistry, change: FileChange | None = None
) -> EditStart:
    """The backup is a copy, never a rename, so a streamed path never vanishes."""
    # Sweep first: a publish cut off by a crash is finished here, never adopted.
    sweep_edit_temp_files(media.parent, claims=claims)
    adopted = adopt_if_replaced(
        media, claims=claims, trash=change.trash_service if change is not None else None
    )

    backup = backup_path_for(media)
    created_backup = False
    if not backup.exists():
        pending = backup.with_name(f"{backup.name}-tmp")
        try:
            shutil.copy2(media, pending)
            if change is not None:
                change.create(backup, pending, rollback_on_abort=True)
            else:
                os.replace(pending, backup)
            created_backup = True
        finally:
            unlink_quietly(pending)

    return EditStart(source=backup, adopted=adopted, created_backup=created_backup)


def rollback_edit(media: Path, start: EditStart) -> None:
    """Remove a freshly created backup when a first-time edit fails before publishing."""
    if start.created_backup:
        unlink_quietly(backup_path_for(media))


@dataclass
class StagedEdit:
    """State for one claimed edit render; call ``publish(spec)`` once the temp file is ready."""

    media: Path
    source: Path
    temp_path: Path
    adopted: bool
    created_backup: bool
    claims: ClaimRegistry
    published: bool = False
    change: FileChange | None = None

    def publish(self, spec: BaseModel) -> None:
        publish_with_spec(self.media, spec, claims=self.claims, change=self.change)
        self.published = True


@contextmanager
def staged_edit(
    media: Path, *, claims: ClaimRegistry, change: FileChange | None = None
) -> Generator[StagedEdit]:
    """Own backup creation, temp cleanup, and first-edit rollback for one claimed edit."""
    start = begin_edit(media, claims=claims, change=change)
    edit = StagedEdit(
        media=media,
        source=start.source,
        temp_path=temp_path_for(media),
        adopted=start.adopted,
        created_backup=start.created_backup,
        claims=claims,
        change=change,
    )
    try:
        yield edit
    finally:
        unlink_quietly(edit.temp_path)
        if not edit.published:
            rollback_edit(media, start)


def restore_backup(media: Path, *, claims: ClaimRegistry, change: FileChange | None = None) -> bool:
    """False when the live file was replaced outside DataForge and adopted."""
    sweep_edit_temp_files(media.parent, claims=claims)
    if adopt_if_replaced(
        media, claims=claims, trash=change.trash_service if change is not None else None
    ):
        return False

    backup = backup_path_for(media)
    if not backup.is_file():
        raise ValueError(NO_BACKUP_MESSAGE)

    temp_path = temp_path_for(media)
    spec_path = edit_spec_path(media)
    fills_path = fill_assets_path(media)
    stale_path = stale_path_for(media)

    try:
        shutil.copy2(backup, temp_path)
        _keep_creation_time(media, temp_path)
        if change is not None:
            # Plan replace then post-replace removals in execution order before touching disk.
            cleanup = [path for path in (backup, spec_path, fills_path) if path.is_file()]
            change.plan_replace(media, temp_path, keep_created=True, stale_path=stale_path)
            change.plan_remove(*cleanup)
            change.replace(
                media,
                temp_path,
                keep_created=True,
                stale_path=stale_path,
                publish=publish_replacing,
            )
            for path in cleanup:
                change.remove(path)
            return True
        publish_replacing(temp_path, media, stale_path)
    finally:
        unlink_quietly(temp_path)

    unlink_quietly(backup)
    unlink_quietly(spec_path)
    unlink_quietly(fills_path)
    return True

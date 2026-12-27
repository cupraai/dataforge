"""Staged ComfyUI results and the accept/reject that settles them."""

from __future__ import annotations

import json
import logging
import os
import shutil
from pathlib import Path

from PIL import Image

from dataforge.assets.candidate_pairing import (
    candidate_name_for,
    candidate_path_for,
    candidate_sidecar_path,
)
from dataforge.assets.claims import claim, is_claimed
from dataforge.assets.companions import current_companions
from dataforge.assets.constants import (
    COMFY_CANDIDATE_SUFFIX,
    COMFY_CANDIDATE_SUFFIXES,
    COMFY_STALE_SUFFIX,
    MEDIA_EXTENSIONS,
    STAGING_DIR_NAME,
)
from dataforge.assets.edit_state import backup_path_for, discard_edit_state
from dataforge.assets.probe.dimensions import media_info
from dataforge.assets.probe.video_frames import validate_candidate_media
from dataforge.assets.scan import get_media_type
from dataforge.assets.stars import move_star
from dataforge.modules.generation.candidate_metadata import write_with_source_metadata
from dataforge.modules.generation.constants import COMFY_TEMP_SUFFIX
from dataforge.modules.generation.wire import (
    ComfyCandidateResponse,
    ComfyCandidateSidecar,
    ComfyCandidateStateResponse,
)
from dataforge.platform.files.publish import (
    publish_replacing,
    sweep_publish_leftovers,
    unlink_quietly,
)
from dataforge.platform.files.trash import delete_path
from dataforge.platform.files.write import write_text_atomic
from dataforge.platform.imaging.hashing import difference_hash, hamming_distance
from dataforge.platform.time_format import format_iso_timestamp

logger = logging.getLogger(__name__)

NO_CANDIDATE_MESSAGE = "There is no candidate for this file"
EDITED_MESSAGE = (
    "This file has an unreverted edit. Revert it in the editor, then accept the candidate."
)


#: Finer than the duplicate finder's 8, so a shifted subject changes cells.
CANDIDATE_HASH_SIZE = 16


class NoCandidateError(Exception):
    """The staging folder holds nothing for this file."""


def difference_percent(before: Image.Image, after: Image.Image) -> float:
    """Blind to sharpening; unrelated images sit near 50%."""
    bits = CANDIDATE_HASH_SIZE * CANDIDATE_HASH_SIZE
    distance = hamming_distance(
        difference_hash(before, CANDIDATE_HASH_SIZE),
        difference_hash(after, CANDIDATE_HASH_SIZE),
    )
    return round(distance / bits * 100, 1)


def staging_dir(folder: Path) -> Path:
    return folder / STAGING_DIR_NAME


def candidate_write_path(media: Path, suffix: str = COMFY_CANDIDATE_SUFFIX) -> Path:
    """The stem pairs it; it keeps ComfyUI's format."""
    name = media.name if media.suffix.lower() == suffix else f"{media.stem}{suffix}"
    return staging_dir(media.parent) / name


def validate_candidate_destination(media: Path, destination: Path) -> None:
    staging = staging_dir(media.parent)
    if staging.is_symlink():
        raise ValueError(f"{STAGING_DIR_NAME} cannot be a symbolic link")
    if destination.is_symlink():
        raise ValueError(f"Staged candidate {destination.name} cannot be a symbolic link")
    names = {path.name for path in media.parent.iterdir()}
    staged = {destination.name}
    owners = {
        name
        for name in names
        if Path(name).suffix.lower() in MEDIA_EXTENSIONS
        and candidate_name_for(name, staged, names) == destination.name
    }
    if owners != {media.name}:
        raise ValueError(
            f"The candidate name {destination.name} conflicts with another source. "
            "Rename files with the same stem before processing."
        )
    sidecar = read_candidate_sidecar(destination)
    if sidecar is not None and sidecar.source_name != media.name:
        raise ValueError(
            "This staged candidate belongs to another source. Reject it before processing."
        )


def discard_stale_candidate(media: Path, keeping: Path) -> None:
    """A re-run into a new container would leave two."""
    staging = staging_dir(media.parent)

    for suffix in COMFY_CANDIDATE_SUFFIXES:
        stale = staging / f"{media.stem}{suffix}"
        if stale == keeping or not stale.is_file():
            continue
        # That candidate is this file's by exact match.
        if stale.name != media.name and (media.parent / stale.name).exists():
            continue
        _discard_candidate(stale)


def temp_path_for(media: Path) -> Path:
    return media.with_name(f"{media.name}{COMFY_TEMP_SUFFIX}")


def stale_path_for(media: Path) -> Path:
    return media.with_name(f"{media.name}{COMFY_STALE_SUFFIX}")


def has_candidate(media: Path) -> bool:
    return candidate_path_for(media) is not None


def sweep_comfy_temp_files(folder: Path) -> None:
    sweep_publish_leftovers(
        folder, temp_suffix=COMFY_TEMP_SUFFIX, stale_suffix=COMFY_STALE_SUFFIX, is_busy=is_claimed
    )


def write_candidate_sidecar(candidate: Path, sidecar: ComfyCandidateSidecar) -> None:
    write_text_atomic(candidate_sidecar_path(candidate), json.dumps(sidecar.model_dump(), indent=2))


def read_candidate_sidecar(candidate: Path) -> ComfyCandidateSidecar | None:
    path = candidate_sidecar_path(candidate)
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError, UnicodeDecodeError:
        return None

    try:
        return ComfyCandidateSidecar.model_validate(json.loads(raw))
    except ValueError:
        logger.warning("Ignoring unreadable candidate record %s", path.name, exc_info=True)
        return None


def _describe(media: Path, *, accepted: bool, path: Path | None = None) -> ComfyCandidateResponse:
    stat = media.stat()
    info = media_info(media, get_media_type(media) or "image", stat.st_mtime_ns, stat.st_size)
    return ComfyCandidateResponse(
        path=str(path if path is not None else media),
        accepted=accepted,
        size=stat.st_size,
        modified_at=format_iso_timestamp(stat.st_mtime),
        width=info.width,
        height=info.height,
        duration=info.duration,
    )


def describe_candidate_state(media: Path) -> ComfyCandidateStateResponse:
    candidate = candidate_path_for(media)
    present = candidate is not None
    sidecar = read_candidate_sidecar(candidate) if candidate else None

    return ComfyCandidateStateResponse(
        path=str(media),
        candidate_path=str(candidate) if candidate else None,
        has_candidate=present,
        preset=sidecar.preset if sidecar else None,
        prompt_id=sidecar.prompt_id if sidecar else None,
        seed=sidecar.seed if sidecar else None,
        difference_percent=sidecar.difference_percent if sidecar else None,
        frame_rate=sidecar.frame_rate if sidecar else None,
        source_frame_rate=sidecar.source_frame_rate if sidecar else None,
        frame_count=sidecar.frame_count if sidecar else None,
        source_frame_count=sidecar.source_frame_count if sidecar else None,
        duration_seconds=sidecar.duration_seconds if sidecar else None,
        source_duration_seconds=sidecar.source_duration_seconds if sidecar else None,
        length_mismatch=sidecar.length_mismatch if sidecar else False,
        dropped_audio=sidecar.dropped_audio if sidecar else False,
        created_at=sidecar.created_at if sidecar else None,
    )


#: Companions whose replacement lifecycle is handled explicitly by ``accept_candidate``.
_MANAGED_REPLACE_COMPANIONS = frozenset(
    {
        "edit_backup",
        "edit_record",
        "edit_fills",
        "comfy_candidate",
        "comfy_candidate_record",
    }
)


def _drop_replaced_companions(media: Path) -> None:
    """Drop stale pixel findings; trash authored companions so nothing is lost silently."""
    for companion, path in current_companions().drop_on_replace(
        media, exclude_ids=_MANAGED_REPLACE_COMPANIONS
    ):
        try:
            if companion.in_fingerprint:
                path.unlink(missing_ok=True)
            else:
                delete_path(path)
        except OSError as error:
            logger.warning("Failed to drop %s after accept: %s", path.name, error)


def _migrate_finding_sidecars(media: Path, target: Path) -> None:
    """Carry ``on_replaced == "carry"`` companions (issues, duplicates); caption stays on stem."""
    for source_finding, target_finding in current_companions().carry_on_replace(media, target):
        try:
            os.replace(source_finding, target_finding)
        except OSError as error:
            logger.warning("Failed to move %s onto %s: %s", source_finding.name, target.name, error)


def _discard_candidate(candidate: Path) -> None:
    for path in (candidate, candidate_sidecar_path(candidate)):
        if not path.is_file():
            continue
        try:
            delete_path(path)
        except OSError as error:
            logger.warning("Failed to discard %s: %s", path.name, error)


def _discard_edit(media: Path) -> None:
    """Drop the edit state so the candidate becomes the new base; recycled, never deleted."""
    try:
        discard_edit_state(media)
    except OSError as error:
        raise ValueError(f"Could not discard the edit of {media.name}: {error}") from error


def accept_candidate(
    media: Path, *, discard_edit: bool = False, keep_metadata: bool = False
) -> ComfyCandidateResponse:
    """Refused while a ``.bak`` exists unless ``discard_edit``: edits render from that file."""
    candidate = candidate_path_for(media)
    if candidate is None:
        raise NoCandidateError(NO_CANDIDATE_MESSAGE)

    # ComfyUI writes PNG; the published file keeps that format.
    target = media.with_suffix(candidate.suffix)

    # A sweep must treat its temp file as in use.
    with claim([media, target], "settle"):
        # Inside the claim, so no render creates the backup after the check.
        if backup_path_for(media).is_file() and not discard_edit:
            raise ValueError(EDITED_MESSAGE)
        validate_candidate_destination(media, candidate)
        validate_candidate_media(candidate, complete=True)
        sweep_comfy_temp_files(media.parent)

        temp_path = temp_path_for(target)
        try:
            if keep_metadata:
                write_with_source_metadata(media, candidate, temp_path)
            else:
                shutil.copy2(candidate, temp_path)
            publish_replacing(temp_path, target, stale_path_for(target))
        finally:
            unlink_quietly(temp_path)

        # Discard edit state only after the replacement landed, so a failed publish keeps it.
        if discard_edit:
            _discard_edit(media)

        # Drop findings tied to the replaced pixels and trash obsolete authored companions.
        _drop_replaced_companions(media)
        if target != media:
            _migrate_finding_sidecars(media, target)
            move_star(media, target)
            try:
                delete_path(media)
            except OSError as error:
                logger.warning("Failed to remove replaced source %s: %s", media.name, error)

        _discard_candidate(candidate)

    return _describe(target, accepted=True)


def reject_candidate(media: Path) -> ComfyCandidateResponse:
    """The source may already be gone."""
    candidate = candidate_path_for(media)
    if candidate is None:
        raise NoCandidateError(NO_CANDIDATE_MESSAGE)

    with claim([media], "settle"):
        stats_from = media if media.is_file() else candidate
        described = _describe(stats_from, accepted=False, path=media)
        _discard_candidate(candidate)

    return described

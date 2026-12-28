"""Strip metadata from images and ISOBMFF videos."""

from __future__ import annotations

import json
import os
from collections.abc import Callable, Iterator
from contextlib import suppress
from io import BytesIO
from pathlib import Path

from PIL import Image, UnidentifiedImageError
from pydantic import ValidationError

from dataforge.assets.changes import Changes, FileChange, current_changes
from dataforge.assets.constants import ISOBMFF_EXTENSIONS, NATIVE_IMAGE_EXTENSIONS
from dataforge.assets.edit_state import (
    EditRecord,
    edit_spec_path,
    fingerprint_of,
    stale_path_for,
    temp_path_for,
)
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
    build_plan,
)
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES, finished_cleanly, warning_message
from dataforge.engine.runner import FileOutcome, ProgressCallback, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.editing.messages import ffmpeg_job_error_message
from dataforge.modules.editing.wire import StripMetadataJobSettings
from dataforge.platform.ffmpeg.binary import ffmpeg_path, require_ffmpeg
from dataforge.platform.ffmpeg.run import (
    FFMPEG_QUIET_ARGS,
    FfmpegCancelled,
    ShouldCancel,
    run_ffmpeg,
)
from dataforge.platform.files.publish import copy_creation_time, publish_replacing, unlink_quietly
from dataforge.platform.imaging.exif import _ORIENTATION_TAG, EXIF_HEADER, orientation_exif
from dataforge.platform.imaging.io import JPEG_SUFFIXES
from dataforge.platform.imaging.png_chunks import strip_png_chunks

# BMP is listed so the job does not skip it in silence.
STRIP_BMP_SUFFIX = ".bmp"
STRIP_METADATA_EXTENSIONS = NATIVE_IMAGE_EXTENSIONS | ISOBMFF_EXTENSIONS

# Before the suffix, so the watermark sweep still reaches it.
STRIP_TEMP_MARKER = ".strip-meta"

JPEG_SOI = b"\xff\xd8"
_JPEG_SOS = 0xDA
# TEM and restart markers carry no length field.
_JPEG_STANDALONE = frozenset({0x01, *range(0xD0, 0xD8)})
# These identify the source rather than describe the scan.
_JPEG_DROPPED = frozenset({*range(0xE0, 0xF0), 0xFE})
# JFIF, ICC and Adobe affect rendering, so they stay.
_JPEG_KEPT_APP = frozenset({0xE0, 0xE2, 0xEE})

_RIFF_SIGNATURE = b"RIFF"
_WEBP_SIGNATURE = b"WEBP"
_WEBP_METADATA_CHUNKS = frozenset({b"EXIF", b"XMP "})
_WEBP_VP8X_CHUNK = b"VP8X"
_WEBP_ICC_CHUNK = b"ICCP"
# VP8X feature flags; ICC (0x20) is kept.
_WEBP_VP8X_METADATA_FLAGS = 0x08 | 0x04
#: What a rewrite carries over, with the VP8X flag that announces each.
_WEBP_CARRIED_FLAGS = {_WEBP_ICC_CHUNK: 0x20, b"EXIF": 0x08, b"XMP ": 0x04}


_JPEG_APP0 = 0xE0
_JPEG_APP1 = 0xE1
_WEBP_VP8X_EXIF_FLAG = 0x08


def orientation_of(data: bytes) -> int:
    """1 when there is none or it cannot be read."""
    try:
        with Image.open(BytesIO(data)) as image:
            value = image.getexif().get(_ORIENTATION_TAG, 1)
    except OSError, ValueError, SyntaxError, Image.DecompressionBombError:
        return 1
    return value if isinstance(value, int) and 1 <= value <= 8 else 1


def list_strip_metadata_files(folder: Path) -> list[Path]:
    return list_folder_media(folder, STRIP_METADATA_EXTENSIONS, order="mtime")


def validate_strip_metadata_folder(folder: Path) -> None:
    require_folder(folder)

    if not list_strip_metadata_files(folder):
        raise ValueError("No JPG, PNG, WebP, BMP, MP4, MOV or M4V files found in folder")


def _strip_temp_path(path: Path) -> Path:
    return path.with_name(f"{path.stem}{STRIP_TEMP_MARKER}{path.suffix}")


def _live_edit_record(media: Path) -> EditRecord | None:
    """Return the edit record when it still matches ``media`` (or a pending publish)."""
    spec_path = edit_spec_path(media)
    try:
        record = EditRecord.model_validate_json(spec_path.read_bytes())
    except OSError, ValidationError:
        return None
    try:
        if fingerprint_of(media) == record.published:
            return record
    except OSError:
        return None
    try:
        if fingerprint_of(temp_path_for(media)) == record.published:
            return record
    except OSError:
        pass
    return None


def _publish_rewrite_with_changes(
    rewritten: Path,
    media: Path,
    *,
    change: FileChange,
) -> None:
    """Publish a stripped rewrite through ``change``, keeping live edit records valid."""
    with suppress(OSError):
        copy_creation_time(media, rewritten)
    stale_path = stale_path_for(media)
    record = _live_edit_record(media)
    if record is None:
        change.plan_replace(media, rewritten, keep_created=True, stale_path=stale_path)
        change.replace(
            media,
            rewritten,
            keep_created=True,
            stale_path=stale_path,
            publish=publish_replacing,
        )
        return

    edit_temp = temp_path_for(media)
    spec_path = edit_spec_path(media)
    os.replace(rewritten, edit_temp)
    try:
        updated = record.model_copy(update={"published": fingerprint_of(edit_temp)})
        encoded = json.dumps(updated.model_dump(), indent=2)
        # Write the record before replacing so recovery finishes a cut-off publish.
        change.plan_write(spec_path, encoded, commit_point=True)
        change.plan_replace(media, edit_temp, keep_created=True, stale_path=stale_path)
        change.write(spec_path, encoded, commit_point=True)
        change.replace(
            media,
            edit_temp,
            keep_created=True,
            stale_path=stale_path,
            publish=publish_replacing,
        )
    finally:
        unlink_quietly(edit_temp)


def _replace_with_bytes(
    path: Path,
    data: bytes,
    *,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> None:
    """A failed write leaves the original in place."""
    temp_path = _strip_temp_path(path)
    active_changes = changes if changes is not None else current_changes()
    # Open Changes before staging so a crash mid-write sweeps *.strip-meta.*.
    with active_changes.begin([path], "strip", run_id=run_id, direction="replace") as change:
        try:
            temp_path.write_bytes(data)
            _publish_rewrite_with_changes(temp_path, path, change=change)
        finally:
            temp_path.unlink(missing_ok=True)


def sweep_strip_leftovers(folder: Path) -> None:
    """Sweep interrupted strip writes and leftover temp markers in ``folder``."""
    current_changes().sweep(folder)


def strip_jpeg_segments(data: bytes, *, orientation: int = 1) -> bytes:
    """Drop APPn and COM segments; a Pillow round-trip would re-encode the scan."""
    if not data.startswith(JPEG_SOI):
        raise UnidentifiedImageError("Not a JPEG file")

    kept = [JPEG_SOI]
    pending: bytes | None = None
    if orientation != 1:
        payload = EXIF_HEADER + orientation_exif(orientation)
        pending = bytes([0xFF, _JPEG_APP1]) + (len(payload) + 2).to_bytes(2, "big") + payload

    def flush_pending() -> None:
        nonlocal pending
        if pending is not None:
            kept.append(pending)
            pending = None

    index = 2
    while index + 1 < len(data):
        if data[index] != 0xFF:
            raise UnidentifiedImageError("Malformed JPEG segment")

        marker = data[index + 1]
        # Any number of 0xFF bytes may pad the gap before a marker.
        if marker == 0xFF:
            index += 1
            continue

        if marker in _JPEG_STANDALONE:
            flush_pending()
            kept.append(data[index : index + 2])
            index += 2
            continue

        if marker == _JPEG_SOS:
            flush_pending()
            # Entropy-coded data has no length; copying the tail keeps this lossless.
            kept.append(data[index:])
            return b"".join(kept)

        length = int.from_bytes(data[index + 2 : index + 4], "big")
        end = index + 2 + length
        if length < 2 or end > len(data):
            raise UnidentifiedImageError("Truncated JPEG segment")

        if marker not in _JPEG_DROPPED or marker in _JPEG_KEPT_APP:
            if marker != _JPEG_APP0:
                flush_pending()
            kept.append(data[index:end])
        index = end

    raise UnidentifiedImageError("JPEG ended before the image scan")


def iter_webp_chunks(data: bytes) -> Iterator[tuple[bytes, bytes]]:
    """Each chunk's type and its bytes, header and pad byte included."""
    if len(data) < 12 or data[:4] != _RIFF_SIGNATURE or data[8:12] != _WEBP_SIGNATURE:
        raise UnidentifiedImageError("Not a WebP file")

    index = 12
    while index + 8 <= len(data):
        chunk_type = data[index : index + 4]
        size = int.from_bytes(data[index + 4 : index + 8], "little")
        # The pad byte is not counted in the size field.
        end = index + 8 + size + (size & 1)
        if end > len(data):
            raise UnidentifiedImageError("Truncated WebP chunk")

        yield chunk_type, data[index:end]
        index = end

    if index != len(data):
        raise UnidentifiedImageError("Truncated WebP chunk")


def _webp_from_chunks(chunks: list[bytes]) -> bytes:
    body = b"".join(chunks)
    return _RIFF_SIGNATURE + (len(body) + 4).to_bytes(4, "little") + _WEBP_SIGNATURE + body


def _with_vp8x_flags(chunk: bytes, flags: int) -> bytes:
    return chunk[:8] + bytes([flags]) + chunk[9:]


def strip_webp_chunks(data: bytes, *, orientation: int = 1) -> bytes:
    """Drop EXIF and XMP chunks; Pillow would re-compress. Only VP8X files carry EXIF."""
    kept: list[bytes] = []
    for chunk_type, chunk in iter_webp_chunks(data):
        if chunk_type in _WEBP_METADATA_CHUNKS:
            continue

        if chunk_type == _WEBP_VP8X_CHUNK and len(chunk) > 8:
            # Decoders look for EXIF the flags announce.
            flags = chunk[8] & ~_WEBP_VP8X_METADATA_FLAGS
            if orientation != 1:
                flags |= _WEBP_VP8X_EXIF_FLAG
            chunk = _with_vp8x_flags(chunk, flags)
        kept.append(chunk)

    if orientation != 1 and kept and kept[0][:4] == _WEBP_VP8X_CHUNK:
        # Where the stripped chunk sat.
        exif = orientation_exif(orientation)
        padding = b"\x00" * (len(exif) & 1)
        kept.append(b"EXIF" + len(exif).to_bytes(4, "little") + exif + padding)

    return _webp_from_chunks(kept)


def copy_webp_metadata(source: bytes, target: bytes) -> bytes:
    """``target`` with the ICC profile, EXIF and XMP of ``source``, which replace its own.

    Only an extended (VP8X) ``target`` can carry them, as every animated WebP is.
    """
    carried = {
        chunk_type: chunk
        for chunk_type, chunk in iter_webp_chunks(source)
        if chunk_type in _WEBP_CARRIED_FLAGS
    }
    chunks = list(iter_webp_chunks(target))
    if not chunks or chunks[0][0] != _WEBP_VP8X_CHUNK or len(chunks[0][1]) <= 8:
        raise UnidentifiedImageError("Only an extended WebP can carry metadata")

    vp8x = chunks[0][1]
    flags = vp8x[8]
    for chunk_type in carried:
        flags |= _WEBP_CARRIED_FLAGS[chunk_type]
    rest = [chunk for chunk_type, chunk in chunks[1:] if chunk_type not in carried]
    # The container's order: ICC straight after VP8X, EXIF and XMP after the image data.
    icc = [carried[_WEBP_ICC_CHUNK]] if _WEBP_ICC_CHUNK in carried else []
    metadata = [carried[name] for name in (b"EXIF", b"XMP ") if name in carried]
    return _webp_from_chunks([_with_vp8x_flags(vp8x, flags), *icc, *rest, *metadata])


_IMAGE_STRIPPERS: dict[str, Callable[..., bytes]] = {
    **dict.fromkeys(JPEG_SUFFIXES, strip_jpeg_segments),
    ".png": strip_png_chunks,
    ".webp": strip_webp_chunks,
}


def _strip_image_bytes(
    path: Path,
    strip: Callable[..., bytes],
    *,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> None:
    try:
        data = path.read_bytes()
    except OSError as exc:
        raise UnidentifiedImageError(str(exc)) from exc
    _replace_with_bytes(
        path, strip(data, orientation=orientation_of(data)), changes=changes, run_id=run_id
    )


def strip_isobmff_metadata(
    path: Path,
    *,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> None:
    """Without re-encoding any stream."""
    executable = require_ffmpeg(ffmpeg, "ffmpeg is required to strip video metadata")

    temp_path = _strip_temp_path(path)
    command = [
        executable,
        *FFMPEG_QUIET_ARGS,
        "-y",
        "-i",
        str(path),
        "-map",
        "0",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-c",
        "copy",
        # Otherwise the muxer stamps its own `encoder` tag on the stripped file.
        "-fflags",
        "+bitexact",
        # A stripped copy stays a streamable MP4.
        "-movflags",
        "+faststart",
        str(temp_path),
    ]

    active_changes = changes if changes is not None else current_changes()
    # Open Changes before ffmpeg so a crash mid-mux sweeps *.strip-meta.*.
    with active_changes.begin([path], "strip", run_id=run_id, direction="replace") as change:
        try:
            run_ffmpeg(command, should_cancel=should_cancel)
            _publish_rewrite_with_changes(temp_path, path, change=change)
        finally:
            temp_path.unlink(missing_ok=True)


def strip_file_metadata(
    path: Path,
    *,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> str:
    """Returns ``image`` or ``video``."""
    suffix = path.suffix.lower()

    if suffix in ISOBMFF_EXTENSIONS:
        strip_isobmff_metadata(
            path, ffmpeg=ffmpeg, should_cancel=should_cancel, changes=changes, run_id=run_id
        )
        return "video"

    strip = _IMAGE_STRIPPERS.get(suffix)
    if strip is not None:
        _strip_image_bytes(path, strip, changes=changes, run_id=run_id)
    elif suffix != STRIP_BMP_SUFFIX:
        raise UnidentifiedImageError(f"Cannot strip metadata from {suffix} files")

    # BMP has no metadata container.
    return "image"


def run_strip_metadata_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    ffmpeg: str | None = None,
    selected_paths: list[Path] | None = None,
    changes: Changes | None = None,
    run_id: str | None = None,
) -> dict[str, object]:
    validate_strip_metadata_folder(folder)
    (changes if changes is not None else current_changes()).sweep(folder)

    media_files = filter_media_list(list_strip_metadata_files(folder), selected_paths)
    resolved_ffmpeg = ffmpeg or ffmpeg_path()

    def process(media_path: Path) -> FileOutcome:
        try:
            kind = strip_file_metadata(
                media_path,
                ffmpeg=resolved_ffmpeg,
                should_cancel=should_cancel,
                changes=changes,
                run_id=run_id,
            )
            return FileOutcome(status="success", stats={"success": 1, f"{kind}_success": 1})
        except FfmpegCancelled:
            return FileOutcome.cancelled()
        except UnidentifiedImageError as exc:
            return FileOutcome.counted("read_error", exc)
        except RuntimeError as exc:
            status = "ffmpeg_error" if "ffmpeg" in str(exc).lower() else "write_error"
            return FileOutcome.counted(status, exc)
        except OSError as exc:
            return FileOutcome.counted("write_error", exc)

    return run_media_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "image_success": 0,
            "video_success": 0,
            "busy": 0,
            "read_error": 0,
            "write_error": 0,
            "ffmpeg_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        claim_activity="strip",
        # Sub-stats of success, which must not be counted twice.
        processed_stat_keys=("success", "busy", "read_error", "write_error", "ffmpeg_error"),
    )


def strip_metadata_error_message(stats: dict[str, int]) -> str | None:
    return ffmpeg_job_error_message(stats, "strip metadata from", kept_one="", kept_many="")


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES

_STRIP_EXT_SET = frozenset(STRIP_METADATA_EXTENSIONS)

_STRIP_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Strip", active=True),
    PlanOutcome(key="skip", tone="dim", label="Nothing to strip"),
)


def plan_strip_metadata(
    ctx: PlanContext, scope: Scope, _settings: StripMetadataJobSettings
) -> OperationPlan:
    """Classify scoped files into strippable formats and skipped formats."""
    items = ctx.folder_view.files(scope)

    def classify(item: FolderFile) -> str:
        name = item.name
        dot = name.rfind(".")
        return "write" if dot > 0 and name[dot:].lower() in _STRIP_EXT_SET else "skip"

    return build_plan(items, _STRIP_OUTCOMES, classify)


def _prepare_strip_metadata(
    _ctx: RunContext, scope: Scope, _settings: StripMetadataJobSettings
) -> str | None:
    validate_strip_metadata_folder(scope.folder)
    return ffmpeg_path()


def _run_strip_metadata(
    ctx: RunContext,
    scope: Scope,
    _settings: StripMetadataJobSettings,
    prepared: object,
) -> RunResult:
    resolved_ffmpeg = prepared if isinstance(prepared, str) else ffmpeg_path()
    raw = run_strip_metadata_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        ffmpeg=resolved_ffmpeg,
        selected_paths=scope.files,
        changes=ctx.changes,
        run_id=ctx.run_id,
    )
    raw_total = raw.get("total")
    raw_processed = raw.get("processed")
    raw_stats = raw.get("stats")
    raw_results = raw.get("results")
    return RunResult(
        total=raw_total if isinstance(raw_total, int) else 0,
        processed=raw_processed if isinstance(raw_processed, int) else 0,
        stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
        results=list(raw_results) if isinstance(raw_results, list) else [],
    )


def verdict_strip_metadata(stats: RunStats, _generates: bool) -> Verdict:
    error = strip_metadata_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    rule_map = {"strip_metadata": OUTCOME_RULES}
    clean = finished_cleanly("strip_metadata", "completed", stats, rules=rule_map)
    warning = warning_message("strip_metadata", "completed", stats, rules=rule_map)
    return Verdict(status="completed", warning=warning, lets_next_start=clean)


STRIP_METADATA_OPERATION: Operation[StripMetadataJobSettings] = Operation(
    id="strip_metadata",
    label="Strip metadata",
    settings=StripMetadataJobSettings,
    plan=plan_strip_metadata,
    prepare=_prepare_strip_metadata,
    run=_run_strip_metadata,
    verdict=verdict_strip_metadata,
    memory=None,
    step_settings=StripMetadataJobSettings,
    undo=None,
    undo_kind="irreversible",
    slot=None,
    recover=sweep_strip_leftovers,
    outcome_rules=OUTCOME_RULES,
    thread_prefix="strip-metadata",
)

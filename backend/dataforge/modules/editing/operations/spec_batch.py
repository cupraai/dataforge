"""Jobs that store an edit in the sidecar and render it from the original."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.edit_state import sweep_edit_temp_files
from dataforge.assets.media_cache import MediaCache
from dataforge.assets.probe.video import SourceProbe
from dataforge.engine.runner import FileOutcome, ProgressCallback, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.modules.editing.constants import IMAGE_EDIT_EXTENSIONS, VIDEO_EDIT_EXTENSIONS
from dataforge.modules.editing.image import apply_image_edit, revert_image_edit
from dataforge.modules.editing.image import is_identity_spec as is_identity_image_spec
from dataforge.modules.editing.video import apply_video_edit, is_identity_spec, revert_video_edit
from dataforge.modules.editing.wire import ImageEditSpec, VideoEditSpec
from dataforge.platform.ffmpeg.run import FfmpegCancelled, ShouldCancel
from dataforge.platform.imaging.io import ImageReadError

EDIT_EXTENSIONS = IMAGE_EDIT_EXTENSIONS | VIDEO_EDIT_EXTENSIONS
_NO_EDIT_FILES = "No JPG, PNG, WebP, BMP, MP4, MOV or M4V files found in folder"


def edit_job_files(
    folder: Path,
    selected_paths: list[Path] | None,
    *,
    extensions: set[str] = EDIT_EXTENSIONS,
    missing: str = _NO_EDIT_FILES,
) -> list[Path]:
    """Oldest first; raises ``ValueError`` when there is nothing to run on."""
    require_folder(folder)
    media_files = filter_media_list(
        list_folder_media(folder, extensions, order="mtime"), selected_paths
    )
    if not media_files:
        raise ValueError(missing)
    return media_files


def save_image_spec(media: Path, spec: ImageEditSpec, *, changes: Changes) -> None:
    """An identity spec restores the original, so the file no longer reads as edited."""
    if is_identity_image_spec(spec):
        revert_image_edit(media, changes=changes)
    else:
        apply_image_edit(media, spec, changes=changes)


def save_video_spec(
    media: Path,
    spec: VideoEditSpec,
    *,
    ffmpeg: str | None,
    should_cancel: ShouldCancel | None,
    probe: SourceProbe | None,
    changes: Changes,
    media_cache: MediaCache | None = None,
) -> None:
    """An identity spec restores the original, so the file no longer reads as edited."""
    if is_identity_spec(spec):
        revert_video_edit(media, changes=changes)
    else:
        apply_video_edit(
            media,
            spec,
            ffmpeg=ffmpeg,
            should_cancel=should_cancel,
            probe=probe,
            changes=changes,
            media_cache=media_cache,
        )


def run_edit_spec_job(
    folder: Path,
    media_files: list[Path],
    edit: Callable[[Path], str | None],
    *,
    unchanged: type[Exception],
    skipped: tuple[type[Exception], ...] = (),
    by_kind: bool = False,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    claims: ClaimRegistry,
) -> dict[str, object]:
    """``by_kind`` counts successes per kind; ``edit`` then returns ``image`` or ``video``."""
    # A file whose last publish a crash cut off would otherwise read as already done.
    sweep_edit_temp_files(folder, claims=claims)

    def process(media_path: Path) -> FileOutcome:
        try:
            kind = edit(media_path)
        except unchanged:
            return FileOutcome.counted("unchanged")
        except FfmpegCancelled:
            return FileOutcome.cancelled()
        except skipped as exc:
            return FileOutcome.counted("skipped", exc)
        except (ImageReadError, ValueError) as exc:
            return FileOutcome.counted("read_error", exc)
        except RuntimeError as exc:
            return FileOutcome.counted("ffmpeg_error", exc)
        except OSError as exc:
            return FileOutcome.counted("write_error", exc)
        success = {"success": 1, f"{kind}_success": 1} if kind else {"success": 1}
        return FileOutcome(status="success", stats=success)

    stats = {"total": len(media_files), "success": 0}
    if by_kind:
        stats |= {"image_success": 0, "video_success": 0}
    stats["unchanged"] = 0
    if skipped:
        stats["skipped"] = 0
    stats |= {"busy": 0, "read_error": 0, "write_error": 0, "ffmpeg_error": 0, "cancelled": 0}

    return run_media_job(
        folder,
        media_files,
        stats=stats,
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        claim_activity="render",
        # Sub-stats of success, which must not be counted twice.
        processed_stat_keys=(
            ("success", "unchanged", "skipped", "busy", "read_error", "write_error", "ffmpeg_error")
            if by_kind
            else None
        ),
        claims=claims,
    )

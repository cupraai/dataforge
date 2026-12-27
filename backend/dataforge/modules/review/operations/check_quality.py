"""Check quality: judges each image and video at the size and rate AI-Toolkit trains it at."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import numpy as np

from dataforge.assets.constants import MEDIA_EXTENSIONS, VIDEO_EXTENSIONS
from dataforge.assets.probe.video_frames import read_video_frames
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.modules.review.quality_checks import (
    VIDEO_SAMPLE_FRAMES,
    FrameRhythm,
    QualityTarget,
    check_image_file,
    check_video_parts,
)
from dataforge.modules.review.quality_findings import save_quality_findings
from dataforge.modules.review.quality_video import (
    SAMPLE_SPAN,
    ffmpeg_frames,
    open_clip,
    probe_video,
    read_timeline,
)
from dataforge.modules.review.wire import CheckQualityJobSettings, QualityFinding
from dataforge.platform.ffmpeg.binary import require_ffmpeg
from dataforge.platform.ffmpeg.run import FfmpegCancelled

FFMPEG_MISSING_MESSAGE = "FFmpeg was not found, so videos cannot be checked"


def list_check_quality_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def validate_check_quality_folder(folder: Path) -> None:
    require_folder(folder)
    if not list_check_quality_media(folder):
        raise ValueError("No supported images or videos found in folder")


def quality_target(settings: CheckQualityJobSettings) -> QualityTarget:
    return QualityTarget(
        resolution=settings.resolution,
        video_resolution=settings.video_resolution,
        fps=settings.fps,
        min_seconds=settings.min_seconds,
        max_seconds=settings.max_seconds,
    )


def _video_findings(
    media_path: Path, target: QualityTarget, ffmpeg: str, should_cancel: ShouldCancel | None
) -> list[QualityFinding]:
    probe = probe_video(ffmpeg, media_path)
    clip = open_clip(media_path, VIDEO_SAMPLE_FRAMES)
    if clip is None or clip.fps <= 0 or clip.frame_count <= 0:
        return check_video_parts(media_path, target, probe, None, None, None)
    if not clip.frames:
        start, end = SAMPLE_SPAN
        times = np.linspace(clip.seconds * start, clip.seconds * end, VIDEO_SAMPLE_FRAMES)
        clip = replace(clip, frames=ffmpeg_frames(ffmpeg, media_path, [float(t) for t in times]))
    try:
        timeline = read_timeline(ffmpeg, media_path, clip.fps, should_cancel)
    except RuntimeError:
        # A stream ffmpeg cannot finish decoding; the frames OpenCV read are still judged.
        timeline = None
    try:
        rhythm = FrameRhythm(read_video_frames(ffmpeg, media_path, should_cancel).starts)
    except RuntimeError, ValueError:
        rhythm = None
    return check_video_parts(media_path, target, probe, clip, timeline, rhythm)


def media_quality_findings(
    media_path: Path,
    target: QualityTarget,
    ffmpeg: str,
    should_cancel: ShouldCancel | None = None,
) -> list[QualityFinding]:
    """``ffmpeg`` is only read for a video."""
    if media_path.suffix.lower() in VIDEO_EXTENSIONS:
        return _video_findings(media_path, target, ffmpeg, should_cancel)
    return check_image_file(media_path, target)


def run_check_quality_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    ffmpeg: str | None = None,
    selected_paths: list[Path] | None = None,
    **settings: object,
) -> dict[str, object]:
    validate_check_quality_folder(folder)
    media_files = filter_media_list(list_check_quality_media(folder), selected_paths)
    target = quality_target(CheckQualityJobSettings.model_validate(settings))
    has_video = any(path.suffix.lower() in VIDEO_EXTENSIONS for path in media_files)
    resolved_ffmpeg = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE) if has_video else ""

    def process(media_path: Path) -> FileOutcome:
        try:
            stat = media_path.stat()
        except OSError as exc:
            return FileOutcome.counted("read_error", exc)
        try:
            findings = media_quality_findings(media_path, target, resolved_ffmpeg, should_cancel)
        except FfmpegCancelled:
            return FileOutcome.cancelled()
        try:
            save_quality_findings(
                media_path, findings, size=stat.st_size, mtime_ns=stat.st_mtime_ns
            )
        except OSError as exc:
            return FileOutcome.counted("write_error", exc)
        if not findings:
            return FileOutcome.counted("success")
        unusable = any(finding.severity == "error" for finding in findings)
        return FileOutcome(
            status="success",
            stats={"success": 1, "flagged": 1, "unusable": int(unusable)},
            fields={"description": "; ".join(finding.message for finding in findings)},
        )

    # ``flagged`` and ``unusable`` are sub-stats of success, so they must not count as processed.
    return run_media_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "flagged": 0,
            "unusable": 0,
            "read_error": 0,
            "write_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
    )


def check_quality_error_message(stats: dict[str, int]) -> str | None:
    """Flagged files are the job's result, never a failure."""
    write_errors = count_stats(stats, "write_error")
    if write_errors:
        return plural_message(
            write_errors,
            "Failed to save the quality findings for 1 file.",
            "Failed to save the quality findings for {n} files.",
        )

    read_errors = count_stats(stats, "read_error")
    if read_errors == 0:
        return None
    return plural_message(
        read_errors,
        "Failed to check 1 file. It could not be opened.",
        "Failed to check {n} files. They could not be opened.",
    )


OUTCOME_RULES = DEFAULT_OUTCOME_RULES

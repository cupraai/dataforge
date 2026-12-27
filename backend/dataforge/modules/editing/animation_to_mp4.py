"""Rate is an ``fps`` filter, so per-frame delays still set duration."""

from __future__ import annotations

from pathlib import Path

from dataforge.assets.claims import claim
from dataforge.assets.edit_state import (
    discard_edit_state,
    stale_path_for,
    sweep_edit_temp_files,
    temp_path_for,
)
from dataforge.modules.editing.constants import ANIMATION_MP4_EXTENSION, ANIMATION_MP4_FRAME_RATE
from dataforge.modules.editing.wire import AnimationToMp4Response, AnimationToMp4StateResponse
from dataforge.platform.ffmpeg.binary import require_ffmpeg
from dataforge.platform.ffmpeg.run import FFMPEG_QUIET_ARGS, ShouldCancel, run_ffmpeg
from dataforge.platform.files.publish import publish_replacing, unlink_quietly
from dataforge.platform.time_format import format_iso_timestamp

FFMPEG_MISSING_MESSAGE = "ffmpeg is required to convert an animation to MP4"

ANIMATION_TO_MP4_TIMEOUT_SECONDS = 900


def mp4_target_for(media: Path) -> Path:
    return media.with_suffix(ANIMATION_MP4_EXTENSION)


def read_animation_to_mp4_state(media: Path) -> AnimationToMp4StateResponse:
    target = mp4_target_for(media)

    return AnimationToMp4StateResponse(
        path=str(media),
        target=str(target),
        target_exists=target.is_file(),
    )


def build_animation_to_mp4_command(
    source: Path,
    destination: Path,
    *,
    executable: str,
    frame_rate: float = ANIMATION_MP4_FRAME_RATE,
) -> list[str]:
    """``yuv420p`` cannot express an odd dimension."""
    return [
        executable,
        *FFMPEG_QUIET_ARGS,
        "-y",
        "-i",
        str(source),
        "-vf",
        f"fps={frame_rate:.6f},scale=trunc(iw/2)*2:trunc(ih/2)*2",
        # `-an`, so a mislabelled file gains no audio track.
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        str(destination),
    ]


def convert_animation_to_mp4(
    media: Path,
    *,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
) -> AnimationToMp4Response:
    """Failure leaves an existing MP4 byte-identical."""
    executable = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE)

    target = mp4_target_for(media)
    # The target, not the source: a GIF and a WebP of one stem share it.
    with claim([target], "render") as held:
        sweep_edit_temp_files(target.parent)

        temp_path = temp_path_for(target)
        command = build_animation_to_mp4_command(media, temp_path, executable=executable)

        try:
            run_ffmpeg(
                command,
                should_cancel=held.cancel_check(should_cancel),
                timeout=ANIMATION_TO_MP4_TIMEOUT_SECONDS,
            )
            publish_replacing(temp_path, target, stale_path_for(target))
        finally:
            unlink_quietly(temp_path)

        # Otherwise the next edit would render from a gone file's backup.
        discard_edit_state(target)

    stat = target.stat()
    return AnimationToMp4Response(
        path=str(target),
        size=stat.st_size,
        modified_at=format_iso_timestamp(stat.st_mtime),
        frame_rate=ANIMATION_MP4_FRAME_RATE,
    )

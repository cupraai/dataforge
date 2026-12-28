"""Shared failure-message formatting for FFmpeg-backed editing operations."""

from __future__ import annotations

from dataforge.engine.messages import count_stats, plural_message


def ffmpeg_job_error_message(
    stats: dict[str, int], verb: str, *, kept_one: str, kept_many: str
) -> str | None:
    ffmpeg_errors = count_stats(stats, "ffmpeg_error")
    error_count = count_stats(stats, "ffmpeg_error", "write_error", "read_error", "busy")
    if error_count == 0:
        return None

    if ffmpeg_errors == error_count:
        return plural_message(
            ffmpeg_errors,
            f"Failed to {verb} 1 video. Check that ffmpeg is available.",
            f"Failed to {verb} {{n}} videos. Check that ffmpeg is available.",
        )
    return plural_message(
        error_count,
        f"Failed to {verb} 1 file.{kept_one}",
        f"Failed to {verb} {{n}} files.{kept_many}",
    )

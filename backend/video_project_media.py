"""Timeline pictures in tiles: frame strips and waveforms, cached by stat."""

from __future__ import annotations

import hashlib
import os
import tempfile
import threading
import zlib
from pathlib import Path

from ffmpeg_run import run_ffmpeg
from thumbnails import (
    PARTIAL_SUFFIX,
    THUMBNAIL_SUFFIX,
    ThumbnailUnavailableError,
    _prune_thumbnail_cache_periodically,
    get_thumbnail_cache_dir,
)

FILMSTRIP_MAX_FRAMES = 16
FILMSTRIP_MIN_HEIGHT = 24
FILMSTRIP_MAX_HEIGHT = 160
WAVEFORM_MIN_WIDTH = 16
WAVEFORM_MAX_WIDTH = 4000
#: Shared by the lanes: two channels draw half each. The timeline asks for its own pixel height.
WAVEFORM_HEIGHT = 96
WAVEFORM_MIN_HEIGHT = 8
WAVEFORM_MAX_HEIGHT = 400
#: Shorter stretches have no sound worth drawing at any zoom the timeline offers.
WAVEFORM_MIN_SECONDS = 0.01
TIMELINE_MEDIA_TIMEOUT_SECONDS = 120
#: Part of the cache key; bump it when either picture is drawn differently.
TIMELINE_MEDIA_VERSION = 2

#: Striped lock table so concurrent renders serialize without unbounded memory growth.
_LOCK_STRIPES = 256
_locks: tuple[threading.Lock, ...] = tuple(threading.Lock() for _ in range(_LOCK_STRIPES))


def _lock_for(key: str) -> threading.Lock:
    stripe = zlib.crc32(key.encode("utf-8", errors="surrogateescape")) % _LOCK_STRIPES
    return _locks[stripe]


def cache_path(source: Path, kind: str, *parts: object, suffix: str = THUMBNAIL_SUFFIX) -> Path:
    stat = source.stat()
    key = "|".join(
        [str(source.resolve()), kind, f"{stat.st_mtime_ns}:{stat.st_size}"]
        + [str(part) for part in parts]
        + [str(TIMELINE_MEDIA_VERSION)]
    )
    digest = hashlib.sha256(key.encode()).hexdigest()
    return get_thumbnail_cache_dir() / "timeline" / digest[:2] / f"{digest}{suffix}"


def cached_render(destination: Path, build) -> Path:
    if destination.is_file():
        return destination
    with _lock_for(str(destination)):
        if destination.is_file():
            return destination
        destination.parent.mkdir(parents=True, exist_ok=True)
        descriptor, name = tempfile.mkstemp(
            dir=destination.parent, prefix="timeline-", suffix=PARTIAL_SUFFIX
        )
        os.close(descriptor)
        partial = Path(name)
        try:
            build(partial)
            if not partial.is_file() or partial.stat().st_size == 0:
                raise ThumbnailUnavailableError("ffmpeg produced nothing")
            os.replace(partial, destination)
        finally:
            partial.unlink(missing_ok=True)
    _prune_thumbnail_cache_periodically()
    return destination


def filmstrip_times(start: float, end: float, count: int) -> list[float]:
    """The middle of each of ``count`` equal slices, so the strip never shows the cut frame."""
    span = max(0.0, end - start)
    return [start + span * (index + 0.5) / count for index in range(count)]


def filmstrip_command(
    executable: str, source: Path, destination: Path, times: list[float], height: int
) -> list[str]:
    """One fast seek per frame, scaled and laid side by side."""
    command = [executable, "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]
    for time in times:
        command += ["-ss", f"{time:.3f}", "-i", str(source)]
    scaled = "".join(
        f"[{index}:v]trim=end_frame=1,scale=-2:{height},setsar=1[f{index}];"
        for index in range(len(times))
    )
    if len(times) == 1:
        graph = f"{scaled}[f0]null[strip]"
    else:
        frames = "".join(f"[f{index}]" for index in range(len(times)))
        graph = f"{scaled}{frames}hstack=inputs={len(times)}[strip]"
    return [
        *command,
        "-filter_complex",
        graph,
        "-map",
        "[strip]",
        "-frames:v",
        "1",
        "-c:v",
        "libwebp",
        "-quality",
        "70",
        "-f",
        "webp",
        str(destination),
    ]


def filmstrip(
    executable: str, source: Path, start: float, end: float, count: int, height: int
) -> Path:
    count = max(1, min(FILMSTRIP_MAX_FRAMES, count))
    height = max(FILMSTRIP_MIN_HEIGHT, min(FILMSTRIP_MAX_HEIGHT, height)) // 2 * 2
    times = filmstrip_times(start, end, count)
    destination = cache_path(source, "filmstrip", f"{start:.2f}", f"{end:.2f}", count, height)
    return cached_render(
        destination,
        lambda partial: run_ffmpeg(
            filmstrip_command(executable, source, partial, times, height),
            timeout=TIMELINE_MEDIA_TIMEOUT_SECONDS,
        ),
    )


def waveform_command(
    executable: str,
    source: Path,
    destination: Path,
    start: float,
    duration: float,
    width: int,
    height: int = WAVEFORM_HEIGHT,
    *,
    combined: bool = False,
) -> list[str]:
    """White on clear, used as a mask; padded past the end.

    One lane per channel, of at most two; ``combined`` draws them over one another instead.
    """
    split = 0 if combined else 1
    graph = (
        "[0:a:0]aformat=channel_layouts=mono|stereo,"
        f"atrim=duration={duration:.6f},apad=whole_dur={duration:.6f},"
        f"showwavespic=s={width}x{height}:split_channels={split}:colors=white:scale=sqrt,"
        "format=yuva420p[wave]"
    )
    seek = ["-ss", f"{start:.6f}"] if start > 0 else []
    return [
        executable,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        *seek,
        "-i",
        str(source),
        "-filter_complex",
        graph,
        "-map",
        "[wave]",
        "-frames:v",
        "1",
        "-c:v",
        "libwebp",
        "-quality",
        "80",
        "-f",
        "webp",
        str(destination),
    ]


def waveform(
    executable: str,
    source: Path,
    start: float,
    duration: float,
    width: int,
    height: int = WAVEFORM_HEIGHT,
    *,
    combined: bool = False,
) -> Path:
    width = max(WAVEFORM_MIN_WIDTH, min(WAVEFORM_MAX_WIDTH, width))
    height = max(WAVEFORM_MIN_HEIGHT, min(WAVEFORM_MAX_HEIGHT, height))
    duration = max(WAVEFORM_MIN_SECONDS, duration)
    kind = "waveform-combined" if combined else "waveform"
    destination = cache_path(source, kind, f"{start:.6f}", f"{duration:.6f}", width, height)
    return cached_render(
        destination,
        lambda partial: run_ffmpeg(
            waveform_command(
                executable, source, partial, start, duration, width, height, combined=combined
            ),
            timeout=TIMELINE_MEDIA_TIMEOUT_SECONDS,
        ),
    )

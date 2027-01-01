"""Size and length from headers; non-MP4-family video returns empty."""

from __future__ import annotations

import logging
import math
import struct
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from PIL import Image, UnidentifiedImageError

from dataforge.assets.constants import ISOBMFF_EXTENSIONS
from dataforge.assets.probe.audio_info import audio_duration
from dataforge.assets.stat_cache import cached_by_stat
from dataforge.platform.imaging.io import displayed_size

__all__ = ["MediaInfo", "media_dimensions", "media_info"]

logger = logging.getLogger(__name__)

_NAMESPACE = "media-info"

#: A `moov` box past this is not a header.
_MAX_MOOV_BYTES = 8 << 20
#: Reject nonsensical container rates (mirrors ``assets/probe/video.py``).
_MAX_PLAUSIBLE_FPS = 1000.0

type Dimensions = tuple[int, int] | None


@dataclass(frozen=True, slots=True)
class MediaInfo:
    width: int | None = None
    height: int | None = None
    duration: float | None = None
    frame_rate: float | None = None
    #: None outside the MP4 family; never guessed from the extension.
    has_audio: bool | None = None


@dataclass(frozen=True)
class TrackInfo:
    dimensions: Dimensions = None
    duration: float | None = None
    frame_rate: float | None = None
    is_audio: bool = False


def _checked(width: int, height: int) -> Dimensions:
    return (width, height) if width > 0 and height > 0 else None


def _image_dimensions(path: Path) -> Dimensions:
    """Raises ``OSError`` when unreadable, even partway through."""
    try:
        with Image.open(path) as image:
            return _checked(*displayed_size(image))
    except UnidentifiedImageError, ValueError, Image.DecompressionBombError:
        logger.debug("No image dimensions for %s", path, exc_info=True)
        return None


def _read_moov(handle: BinaryIO, file_size: int) -> bytes | None:
    """Size 1 is 64-bit; 0 runs to the end."""
    position = 0

    while position + 8 <= file_size:
        handle.seek(position)
        header = handle.read(8)
        if len(header) < 8:
            return None

        size = struct.unpack(">I", header[:4])[0]
        box_type = header[4:8]
        header_size = 8
        payload = position + 8

        if size == 1:
            extended = handle.read(8)
            if len(extended) < 8:
                return None
            size = struct.unpack(">Q", extended)[0]
            header_size = 16
            payload = position + 16
        elif size == 0:
            size = file_size - position

        if size < header_size or position + size > file_size:
            return None

        if box_type == b"moov":
            if position + size - payload > _MAX_MOOV_BYTES:
                return None
            handle.seek(payload)
            return handle.read(position + size - payload)

        position += size

    return None


def _iter_boxes(data: bytes, start: int, end: int) -> Iterator[tuple[bytes, int, int]]:
    position = start

    while position + 8 <= end:
        size = struct.unpack(">I", data[position : position + 4])[0]
        box_type = data[position + 4 : position + 8]
        header_size = 8
        payload = position + 8

        if size == 1:
            if position + 16 > end:
                return
            size = struct.unpack(">Q", data[position + 8 : position + 16])[0]
            header_size = 16
            payload = position + 16
        elif size == 0:
            size = end - position

        if size < header_size or position + size > end:
            return

        yield box_type, payload, position + size
        position += size


def _find_box(data: bytes, start: int, end: int, box_type: bytes) -> tuple[int, int] | None:
    for kind, payload, box_end in _iter_boxes(data, start, end):
        if kind == box_type:
            return payload, box_end
    return None


def _track_dimensions(data: bytes, start: int, end: int) -> Dimensions:
    """A `tkhd` box's display size, in 16.16 fixed point, rotated by its display matrix."""
    if start >= end:
        return None
    version = data[start]
    # Version 1 widens the time fields to 64 bits.
    offset = start + 4 + (32 if version == 1 else 20) + 52
    if offset + 8 > end:
        return None

    matrix_offset = offset - 36
    a, b, _, c, d = struct.unpack(">iiiii", data[matrix_offset : matrix_offset + 20])
    width = struct.unpack(">I", data[offset : offset + 4])[0] >> 16
    height = struct.unpack(">I", data[offset + 4 : offset + 8])[0] >> 16
    if abs(a) < abs(b) and abs(d) < abs(c):
        width, height = height, width
    return _checked(width, height)


def _timescale_and_duration(data: bytes, start: int, end: int) -> tuple[int, int] | None:
    """``(timescale, duration_ticks)`` from an ``mvhd``/``mdhd`` box, or ``None``."""
    if start >= end:
        return None

    wide = data[start] == 1
    offset = start + (20 if wide else 12)
    size = 12 if wide else 8
    if offset + size > end:
        return None

    timescale, duration = (
        struct.unpack(">IQ", data[offset : offset + 12])
        if wide
        else struct.unpack(">II", data[offset : offset + 8])
    )
    if timescale <= 0:
        return None
    return timescale, duration


def _timescale_duration(data: bytes, start: int, end: int) -> float | None:
    """``None`` when unreadable."""
    parsed = _timescale_and_duration(data, start, end)
    if parsed is None or parsed[1] <= 0:
        return None
    return parsed[1] / parsed[0]


def _stts_frame_rate(data: bytes, start: int, end: int, timescale: int) -> float | None:
    """Average frame rate from a video track's time-to-sample (``stts``) table."""
    if timescale <= 0 or start + 8 > end:
        return None
    entry_count = struct.unpack(">I", data[start + 4 : start + 8])[0]
    table_end = start + 8 + entry_count * 8
    if entry_count <= 0 or table_end > end:
        return None
    samples = 0
    ticks = 0
    for count, delta in struct.iter_unpack(">II", data[start + 8 : table_end]):
        samples += count
        ticks += count * delta
    if samples <= 0 or ticks <= 0:
        return None
    fps = samples * timescale / ticks
    return fps if math.isfinite(fps) and 0 < fps <= _MAX_PLAUSIBLE_FPS else None


def _handler_type(data: bytes, start: int, end: int) -> bytes | None:
    """4 version/flags, 4 pre_defined, then the handler type."""
    offset = start + 8
    if offset + 4 > end:
        return None
    return data[offset : offset + 4]


def _track_info(data: bytes, start: int, end: int) -> TrackInfo:
    dimensions: Dimensions = None
    duration: float | None = None
    frame_rate: float | None = None
    sound = False
    for kind, payload, box_end in _iter_boxes(data, start, end):
        if kind == b"tkhd":
            dimensions = _track_dimensions(data, payload, box_end)
        elif kind == b"mdia":
            timescale = 0
            header = _find_box(data, payload, box_end, b"mdhd")
            if header is not None:
                parsed = _timescale_and_duration(data, *header)
                if parsed is not None:
                    timescale, raw_duration = parsed
                    if raw_duration > 0:
                        duration = raw_duration / timescale
            handler = _find_box(data, payload, box_end, b"hdlr")
            if handler is not None and _handler_type(data, *handler) == b"soun":
                sound = True
            elif timescale > 0:
                minf = _find_box(data, payload, box_end, b"minf")
                stbl = _find_box(data, *minf, b"stbl") if minf is not None else None
                stts = _find_box(data, *stbl, b"stts") if stbl is not None else None
                if stts is not None:
                    frame_rate = _stts_frame_rate(data, *stts, timescale)
    return TrackInfo(
        dimensions=dimensions,
        duration=duration,
        frame_rate=None if sound else frame_rate,
        is_audio=sound,
    )


def _video_info(path: Path, file_size: int) -> MediaInfo:
    if path.suffix.lower() not in ISOBMFF_EXTENSIONS:
        return MediaInfo()

    with path.open("rb") as handle:
        moov = _read_moov(handle, file_size)

    if moov is None:
        logger.debug("No video header for %s: no moov box", path)
        return MediaInfo()

    # Largest picture track: a sound track is 0x0.
    largest: Dimensions = None
    track_duration: float | None = None
    track_frame_rate: float | None = None
    movie_duration: float | None = None
    has_audio = False
    for kind, payload, box_end in _iter_boxes(moov, 0, len(moov)):
        if kind == b"mvhd":
            movie_duration = _timescale_duration(moov, payload, box_end)
        elif kind == b"trak":
            info = _track_info(moov, payload, box_end)
            has_audio = has_audio or info.is_audio
            track = info.dimensions
            if track is not None and (
                largest is None or track[0] * track[1] > largest[0] * largest[1]
            ):
                largest = track
                track_duration = info.duration
                track_frame_rate = info.frame_rate

    width, height = largest or (None, None)
    return MediaInfo(
        width=width,
        height=height,
        duration=track_duration if track_duration is not None else movie_duration,
        frame_rate=track_frame_rate,
        has_audio=has_audio,
    )


def _image_info(path: Path) -> MediaInfo:
    width, height = _image_dimensions(path) or (None, None)
    return MediaInfo(width=width, height=height)


def media_info(path: Path, media_type: str, mtime_ns: int, size: int) -> MediaInfo:
    """Pixel size and, for MP4-family media, length; missing facts are ``None``."""
    loaders: dict[str, Callable[[], MediaInfo]] = {
        "video": lambda: _video_info(path, size),
        "image": lambda: _image_info(path),
        "gif": lambda: _image_info(path),
        "audio": lambda: MediaInfo(duration=audio_duration(path)),
    }
    load = loaders.get(media_type)
    if load is None:
        return MediaInfo()
    return cached_by_stat(_NAMESPACE, path, mtime_ns, size, load, MediaInfo)


def media_dimensions(path: Path, media_type: str, mtime_ns: int, size: int) -> Dimensions:
    """``None`` when unreadable."""
    info = media_info(path, media_type, mtime_ns, size)
    if info.width is None or info.height is None:
        return None
    return (info.width, info.height)

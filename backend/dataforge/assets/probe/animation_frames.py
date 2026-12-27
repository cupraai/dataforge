"""GIF and animated WebP frames build on the ones before, so frames are cached.

Pillow locks the file on Windows, so it decodes from bytes.
"""

from __future__ import annotations

import io
import logging
import threading
from collections import OrderedDict
from pathlib import Path

from PIL import Image, ImageSequence, UnidentifiedImageError

logger = logging.getLogger(__name__)

#: Matches the frontend canvas JPEG quality.
ANIMATION_FRAME_JPEG_QUALITY = 95

#: One 300-frame 960x720 strip is roughly 30 MB.
ANIMATION_FRAME_CACHE_BUDGET_BYTES = 128 * 1024 * 1024

#: Pillow opens PNG and JPEG too, so the decoded format is checked.
_ANIMATED_FORMATS = frozenset({"GIF", "WEBP"})

_MAX_FRAME_COUNT_CACHE = 512
_frame_count_cache: dict[str, tuple[tuple[int, int], int | None]] = {}
_frame_count_cache_lock = threading.Lock()

_frame_strips: OrderedDict[str, tuple[tuple[int, int], list[bytes]]] = OrderedDict()
_frame_strips_bytes = 0
#: So they are not fully re-decoded every request.
_uncacheable_strips: set[tuple[str, tuple[int, int]]] = set()
_frame_strips_lock = threading.Lock()
#: So a scrub burst does not start N full decodes.
_decode_locks: dict[str, threading.Lock] = {}
_decode_locks_lock = threading.Lock()


_READ_FAILED = "Failed to read the animation"


class AnimationFrameError(Exception):
    """The animation could not be read at all."""


class AnimationFrameUnavailableError(AnimationFrameError):
    """The animation has no such frame."""


def _count_frames(path: Path) -> int | None:
    try:
        with Image.open(path) as image:
            if image.format not in _ANIMATED_FORMATS:
                return None

            frames = getattr(image, "n_frames", 1)
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        logger.debug("Frame count failed for %s", path, exc_info=exc)
        return None

    return frames or None


def _cache_token(path: Path) -> tuple[int, int] | None:
    try:
        stat = path.stat()
        return stat.st_mtime_ns, stat.st_size
    except OSError:
        return None


def animation_frame_count(path: Path) -> int | None:
    """``None`` if it cannot be read; a still WebP has 1."""
    resolved = str(path.resolve())
    token = _cache_token(path)
    if token is not None:
        with _frame_count_cache_lock:
            cached = _frame_count_cache.get(resolved)
            if cached is not None and cached[0] == token:
                return cached[1]

    frames = _count_frames(path)

    if token is not None:
        with _frame_count_cache_lock:
            if len(_frame_count_cache) >= _MAX_FRAME_COUNT_CACHE:
                _frame_count_cache.clear()
            _frame_count_cache[resolved] = (token, frames)

    return frames


def get_animation_frame_cache_bytes_for_tests() -> int:
    with _frame_strips_lock:
        return _frame_strips_bytes


def clear_animation_caches_for_tests() -> None:
    global _frame_strips_bytes

    with _frame_count_cache_lock:
        _frame_count_cache.clear()
    with _frame_strips_lock:
        _frame_strips.clear()
        _uncacheable_strips.clear()
        _frame_strips_bytes = 0
    with _decode_locks_lock:
        _decode_locks.clear()


def _flatten(frame: Image.Image) -> Image.Image:
    """Transparency composited over black; JPEG has no alpha."""
    converted = frame.convert("RGBA")
    background = Image.new("RGB", converted.size, (0, 0, 0))
    background.paste(converted, mask=converted.split()[-1])
    return background


def _encode_jpeg(frame: Image.Image) -> bytes:
    buffer = io.BytesIO()
    frame.save(buffer, format="JPEG", quality=ANIMATION_FRAME_JPEG_QUALITY)
    return buffer.getvalue()


def _read_animation_bytes(path: Path) -> bytes:
    """No decode holds the path, which would lock it on Windows."""
    try:
        return path.read_bytes()
    except OSError as exc:
        raise AnimationFrameError(_READ_FAILED) from exc


def _open_animation(data: bytes) -> Image.Image:
    try:
        image = Image.open(io.BytesIO(data))
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise AnimationFrameError(_READ_FAILED) from exc

    if image.format not in _ANIMATED_FORMATS:
        image.close()
        raise AnimationFrameError("Not a GIF or WebP")

    return image


def _walk_to_frame(path: Path, index: int) -> bytes:
    """O(index), so a last resort."""
    data = _read_animation_bytes(path)

    try:
        with _open_animation(data) as image:
            for position, frame in enumerate(ImageSequence.Iterator(image)):
                if position == index:
                    return _encode_jpeg(_flatten(frame))
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise AnimationFrameError(_READ_FAILED) from exc

    raise AnimationFrameUnavailableError("Frame index is out of range")


def _decode_strip(path: Path) -> list[bytes] | None:
    """``None`` if the strip outgrows the budget."""
    data = _read_animation_bytes(path)
    total = 0
    strip: list[bytes] = []

    try:
        with _open_animation(data) as image:
            for frame in ImageSequence.Iterator(image):
                encoded = _encode_jpeg(_flatten(frame))
                total += len(encoded)
                if total > ANIMATION_FRAME_CACHE_BUDGET_BYTES:
                    return None
                strip.append(encoded)
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise AnimationFrameError(_READ_FAILED) from exc

    return strip


def _strip_from_cache(key: str, token: tuple[int, int] | None) -> list[bytes] | None:
    if token is None:
        return None
    with _frame_strips_lock:
        cached = _frame_strips.get(key)
        if cached is None or cached[0] != token:
            return None
        _frame_strips.move_to_end(key)
        return cached[1]


def _store_strip(key: str, token: tuple[int, int], strip: list[bytes]) -> None:
    global _frame_strips_bytes

    size = sum(len(frame) for frame in strip)
    with _frame_strips_lock:
        previous = _frame_strips.pop(key, None)
        if previous is not None:
            _frame_strips_bytes -= sum(len(frame) for frame in previous[1])

        _frame_strips[key] = (token, strip)
        _frame_strips_bytes += size

        while _frame_strips_bytes > ANIMATION_FRAME_CACHE_BUDGET_BYTES and len(_frame_strips) > 1:
            _, evicted = _frame_strips.popitem(last=False)
            _frame_strips_bytes -= sum(len(frame) for frame in evicted[1])


def _decode_lock(key: str) -> threading.Lock:
    with _decode_locks_lock:
        lock = _decode_locks.get(key)
        if lock is None:
            # A held lock still works; a duplicate decode is only wasteful.
            if len(_decode_locks) >= _MAX_FRAME_COUNT_CACHE:
                _decode_locks.clear()
            lock = threading.Lock()
            _decode_locks[key] = lock
        return lock


def _is_uncacheable(key: str, token: tuple[int, int]) -> bool:
    with _frame_strips_lock:
        return (key, token) in _uncacheable_strips


def warm_animation_frames(path: Path) -> bool:
    """Returns whether a strip is now resident."""
    key = str(path.resolve())
    token = _cache_token(path)
    if token is None or _is_uncacheable(key, token):
        return False

    with _decode_lock(key):
        if _strip_from_cache(key, token) is not None:
            return True

        try:
            strip = _decode_strip(path)
        except AnimationFrameError:
            strip = None

        if strip is None:
            with _frame_strips_lock:
                _uncacheable_strips.add((key, token))
            return False

        _store_strip(key, token, strip)
        return True


def _schedule_warm(path: Path, key: str, token: tuple[int, int]) -> None:
    lock = _decode_lock(key)
    if not lock.acquire(blocking=False):
        return
    lock.release()

    thread = threading.Thread(
        target=warm_animation_frames,
        args=(path,),
        name=f"frames-warm-{Path(key).name}",
        daemon=True,
    )
    thread.start()


def extract_animation_frame(path: Path, index: int) -> bytes:
    """Raises AnimationFrameUnavailableError / AnimationFrameError."""
    if index < 0:
        raise AnimationFrameUnavailableError("Frame index is out of range")

    key = str(path.resolve())
    token = _cache_token(path)
    strip = _strip_from_cache(key, token)

    if strip is None:
        if token is not None and not _is_uncacheable(key, token):
            _schedule_warm(path, key, token)
        return _walk_to_frame(path, index)

    if index >= len(strip):
        raise AnimationFrameUnavailableError("Frame index is out of range")

    return strip[index]


def keyframe_indices(total_frames: int, count: int) -> list[int]:
    """Up to ``count`` evenly spaced indices, first and last included."""
    if total_frames <= 0 or count <= 0:
        return []
    if total_frames <= count:
        return list(range(total_frames))
    if count == 1:
        return [0]
    return sorted({round(index * (total_frames - 1) / (count - 1)) for index in range(count)})


def extract_animation_first_frame(path: Path) -> Image.Image | None:
    """Flatten, since convert("RGB") emits the transparent palette entry."""
    try:
        data = _read_animation_bytes(path)
        with _open_animation(data) as image:
            return _flatten(image)
    except (
        OSError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        AnimationFrameError,
    ) as exc:
        logger.error("First frame read failed for %s: %s", path.name, exc)
        return None

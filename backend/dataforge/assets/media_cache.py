from __future__ import annotations

import hashlib
import logging
import os
import tempfile
import threading
import zlib
from itertools import chain
from pathlib import Path

from dataforge.platform.context import current_service
from dataforge.platform.data_dir import data_path
from dataforge.platform.settings import effective_settings

logger = logging.getLogger(__name__)


#: A prune walks the whole cache tree; a gallery scrolling a new folder generates in bursts.
PRUNE_EVERY_N_THUMBNAILS = 200


THUMBNAIL_SUFFIX = ".webp"


#: Sound rendered for the preview to play (``audio_effects.audio_proxy``); evicted with the rest.
AUDIO_PROXY_SUFFIX = ".flac"


#: ADTS AAC remuxed to MP4 for accurate browser seeking; evicted with the rest.
ADTS_PLAYBACK_SUFFIX = ".m4a"


# In-progress renders share the shard folder; a different suffix keeps eviction off them.
PARTIAL_SUFFIX = ".partial"

#: Part of the cache key; bump it when either picture is drawn differently.
TIMELINE_MEDIA_VERSION = 2

#: Striped lock table so concurrent renders serialize without unbounded memory growth.
_LOCK_STRIPES = 256


class ThumbnailError(Exception):
    pass


class ThumbnailUnavailableError(ThumbnailError):
    """Raised when a thumbnail cannot be produced (for example, ffmpeg missing)."""


def get_thumbnail_cache_dir() -> Path:
    return data_path("thumbnails", "DATAFORGE_THUMBNAIL_CACHE")


def get_thumbnail_cache_budget_bytes() -> int:
    """``0`` turns pruning off."""
    return effective_settings().thumbnail_cache_max_mb * 1024 * 1024


def _cached_thumbnails() -> list[tuple[float, int, Path]]:
    """``(last use, size, path)``, oldest first; max(atime, mtime), as mounts may be noatime."""
    entries: list[tuple[float, int, Path]] = []

    root = get_thumbnail_cache_dir()
    for path in chain(
        root.rglob(f"*{THUMBNAIL_SUFFIX}"),
        root.rglob(f"*{AUDIO_PROXY_SUFFIX}"),
        root.rglob(f"*{ADTS_PLAYBACK_SUFFIX}"),
    ):
        try:
            stat = path.stat()
        except OSError:
            continue
        entries.append((max(stat.st_atime, stat.st_mtime), stat.st_size, path))

    entries.sort(key=lambda entry: entry[0])
    return entries


def _evict(entries: list[tuple[float, int, Path]], keep_bytes: int) -> tuple[int, int]:
    """Deletes oldest first until at most ``keep_bytes`` remain; returns ``(files, bytes)``."""
    remaining = sum(size for _, size, _ in entries)
    removed = 0
    freed = 0
    for _, size, path in entries:
        if remaining - freed <= keep_bytes:
            break
        try:
            path.unlink()
        except OSError:
            continue
        removed += 1
        freed += size
    return removed, freed


def prune_thumbnail_cache(budget_bytes: int | None = None) -> int:
    """Returns bytes reclaimed."""
    budget = get_thumbnail_cache_budget_bytes() if budget_bytes is None else budget_bytes
    if budget <= 0:
        return 0

    _, reclaimed = _evict(_cached_thumbnails(), budget)
    if reclaimed:
        logger.info(
            "Pruned %.1f MB from the thumbnail cache (budget %.0f MB)",
            reclaimed / (1024 * 1024),
            budget / (1024 * 1024),
        )
    return reclaimed


class MediaCache:
    """Owns striped render locks and periodic thumbnail cache pruning state."""

    def __init__(self, *, lock_stripes: int = _LOCK_STRIPES) -> None:
        self._prune_guard = threading.Lock()
        self._thumbnails_since_prune = 0
        self._lock_stripes = lock_stripes
        self._locks: tuple[threading.Lock, ...] = tuple(
            threading.Lock() for _ in range(lock_stripes)
        )

    def _lock_for(self, key: str) -> threading.Lock:
        stripe = zlib.crc32(key.encode("utf-8", errors="surrogateescape")) % self._lock_stripes
        return self._locks[stripe]

    def prune(self, budget_bytes: int | None = None) -> int:
        return prune_thumbnail_cache(budget_bytes)

    def prune_periodically(self) -> None:
        with self._prune_guard:
            self._thumbnails_since_prune += 1
            if self._thumbnails_since_prune < PRUNE_EVERY_N_THUMBNAILS:
                return
            self._thumbnails_since_prune = 0

        try:
            prune_thumbnail_cache()
        except OSError:
            logger.debug("Thumbnail cache prune failed", exc_info=True)

    def cached_render(self, destination: Path, build) -> Path:
        if destination.is_file():
            return destination
        with self._lock_for(str(destination)):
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
        self.prune_periodically()
        return destination


_default_media_cache: MediaCache | None = None


def set_default_media_cache(cache: MediaCache | None) -> None:
    global _default_media_cache
    _default_media_cache = cache


def _fallback_media_cache() -> MediaCache:
    global _default_media_cache
    if _default_media_cache is None:
        _default_media_cache = MediaCache()
    return _default_media_cache


def current_media_cache() -> MediaCache:
    """Return the active :class:`MediaCache` (from context, else lazy default)."""
    return current_service("media_cache", _fallback_media_cache)


def _prune_thumbnail_cache_periodically() -> None:
    current_media_cache().prune_periodically()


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
    return current_media_cache().cached_render(destination, build)

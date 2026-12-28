from __future__ import annotations

import logging
import threading
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import cast

logger = logging.getLogger(__name__)

#: Default per-bucket limit; kept under this name for callers that inspect it.
MAX_CACHE_ENTRIES = 20_000

CAPTION_CACHE_LIMIT = 20_000
FINDING_CACHE_LIMIT = 20_000
SIZE_CACHE_LIMIT = 20_000

#: Separate limits so captions, findings, and media dimensions never evict one another.
BUCKET_LIMITS: dict[str, int] = {
    "captions": CAPTION_CACHE_LIMIT,
    "findings": FINDING_CACHE_LIMIT,
    "sizes": SIZE_CACHE_LIMIT,
}

_NAMESPACE_BUCKETS: dict[str, str] = {
    "caption": "captions",
    "issue": "findings",
    "duplicate": "findings",
    "quality": "findings",
    "candidate": "findings",
    "media-info": "sizes",
    "resize-source": "sizes",
    "safetensors-header": "sizes",
}

_CacheKey = tuple[str, str, int, int]

_buckets: dict[str, OrderedDict[_CacheKey, object]] = {
    name: OrderedDict() for name in BUCKET_LIMITS
}
_lock = threading.Lock()
_MISS = object()


def cache_bucket_for(namespace: str) -> str:
    return _NAMESPACE_BUCKETS.get(namespace, namespace)


def cache_limit_for(namespace: str) -> int:
    bucket = cache_bucket_for(namespace)
    return BUCKET_LIMITS.get(bucket, MAX_CACHE_ENTRIES)


def cache_bucket_size(bucket: str) -> int:
    with _lock:
        store = _buckets.get(bucket)
        return len(store) if store is not None else 0


def clear_caption_cache_for_tests() -> None:
    with _lock:
        for store in _buckets.values():
            store.clear()


def cached_by_stat[T](
    namespace: str,
    path: str | Path,
    mtime_ns: int,
    size: int,
    load: Callable[[], T],
    unreadable: Callable[[], T],
) -> T:
    """``namespace`` routes to an isolated bucket; an ``OSError`` is not cached."""
    bucket_name = cache_bucket_for(namespace)
    limit = BUCKET_LIMITS.get(bucket_name, MAX_CACHE_ENTRIES)
    path_str = path if isinstance(path, str) else str(path)
    key: _CacheKey = (namespace, path_str, mtime_ns, size)

    with _lock:
        store = _buckets.get(bucket_name)
        if store is not None:
            hit = store.get(key, _MISS)
            if hit is not _MISS:
                store.move_to_end(key)
                return cast(T, hit)

    try:
        value = load()
    except OSError:
        logger.debug("Could not read %s", path, exc_info=True)
        return unreadable()

    with _lock:
        store = _buckets.setdefault(bucket_name, OrderedDict())
        store[key] = value
        store.move_to_end(key)
        while len(store) > limit:
            store.popitem(last=False)

    return value

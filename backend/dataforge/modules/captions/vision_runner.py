"""Bounded, prompt-grouped, media-aware concurrent runner for vision LLM caption jobs."""

from __future__ import annotations

import logging
import math
import queue
import threading
from collections.abc import Callable, Generator, Sequence
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Literal

from dataforge.assets.probe.stills import (
    VIDEO_FRAME_SCALE_START_SECONDS,
    VIDEO_MAX_SECONDS,
    get_qwen_min_side_px,
    keyframe_count_for_seconds,
)
from dataforge.engine.runner import CANCELLED, FileOutcome, ProgressCallback, ShouldCancel
from dataforge.platform.model_server.client import (
    CANCEL_POLL_SECONDS,
    ModelSettings,
    close_model_client,
)
from dataforge.platform.settings import EffectiveSettings

logger = logging.getLogger(__name__)

type VisionWorkload = Literal["text", "image", "video"]
type SlotAcquirer = Callable[[], AbstractContextManager[bool]]

AUTO_MAX_TEXT_IMAGE_CONCURRENCY = 8
AUTO_MAX_VIDEO_CONCURRENCY = 4

# Conservative per-request token overheads for auto-sizing concurrency against /props n_ctx.
_PIXELS_PER_VISION_TOKEN = 1024
_TEXT_TOKENS_THINKING = 4000
_TEXT_TOKENS_DIRECT = 1500
_IMAGE_OVERHEAD_THINKING = 4500
_IMAGE_OVERHEAD_DIRECT = 1500
_VIDEO_OVERHEAD_THINKING = 5000
_VIDEO_OVERHEAD_DIRECT = 2000

_WORKLOAD_ORDER: dict[VisionWorkload, int] = {"text": 0, "image": 1, "video": 2}
_CANCEL_JOIN_GRACE_SECONDS = 0.2


@contextmanager
def always_acquired() -> Generator[bool]:
    """Default slot acquirer for single-item callers outside ``run_vision_job``."""
    yield True


def estimated_request_tokens(
    workload: VisionWorkload,
    *,
    thinking: str,
    app_settings: EffectiveSettings,
) -> int:
    """Conservative token estimate per request so auto concurrency never overflows ``n_ctx``."""
    thinking_on = thinking != "off"
    if workload == "text":
        return _TEXT_TOKENS_THINKING if thinking_on else _TEXT_TOKENS_DIRECT

    if workload == "image":
        vision_tokens = math.ceil(app_settings.image_max_pixels / _PIXELS_PER_VISION_TOKEN)
        overhead = _IMAGE_OVERHEAD_THINKING if thinking_on else _IMAGE_OVERHEAD_DIRECT
        return vision_tokens + overhead

    short_frames = keyframe_count_for_seconds(
        VIDEO_FRAME_SCALE_START_SECONDS, settings=app_settings
    )
    long_frames = keyframe_count_for_seconds(VIDEO_MAX_SECONDS, settings=app_settings)
    short_px = app_settings.video_frame_max_pixels
    floor_side = get_qwen_min_side_px(app_settings)
    # 16:9 frame clamped by the short-side floor (e.g. 896x512 at the 512px default floor).
    floor_16_9_px = round(floor_side * floor_side * 16 / 9)
    long_px = max(
        min(app_settings.video_frame_max_pixels, app_settings.video_frame_min_pixels),
        floor_16_9_px,
    )
    vision_tokens = max(
        short_frames * math.ceil(short_px / _PIXELS_PER_VISION_TOKEN),
        long_frames * math.ceil(long_px / _PIXELS_PER_VISION_TOKEN),
    )
    overhead = _VIDEO_OVERHEAD_THINKING if thinking_on else _VIDEO_OVERHEAD_DIRECT
    return vision_tokens + overhead


def resolve_vision_concurrency(
    workload: VisionWorkload,
    *,
    settings: ModelSettings,
    item_count: int,
) -> int:
    """Effective parallel requests for one workload phase (``0`` = Auto from ``/props``)."""
    if item_count <= 1:
        return 1

    app = settings.app_settings
    configured = app.vision_video_concurrency if workload == "video" else app.vision_concurrency
    if configured >= 1:
        return max(1, min(configured, item_count))

    slots = settings.total_slots
    if slots is None or slots <= 1:
        return 1

    hard_cap = (
        AUTO_MAX_VIDEO_CONCURRENCY if workload == "video" else AUTO_MAX_TEXT_IMAGE_CONCURRENCY
    )
    limit = min(slots, hard_cap)
    if settings.n_ctx is not None:
        estimated = estimated_request_tokens(workload, thinking=settings.thinking, app_settings=app)
        limit = min(limit, max(1, settings.n_ctx // max(1, estimated)))
    return max(1, min(limit, item_count))


def prefetch_depth_for(workload: VisionWorkload, *, concurrency: int, item_count: int) -> int:
    """How many decoded items may wait ahead of inference; 0 disables background prefetch."""
    if workload == "text" or item_count <= 1:
        return 0
    if workload == "video":
        return 2
    return min(4, max(2, concurrency))


class ConcurrencyGate:
    """Bounded in-flight request gate that halves on HTTP 400 context overflow."""

    def __init__(self, limit: int) -> None:
        self._limit = max(1, limit)
        self._active = 0
        self._cond = threading.Condition()

    @property
    def limit(self) -> int:
        with self._cond:
            return self._limit

    def backoff(self) -> int:
        """Halve the allowed concurrent requests down to 1 after a context-overflow 400."""
        with self._cond:
            if self._limit > 1:
                self._limit = max(1, self._limit // 2)
                logger.warning(
                    "Vision server hit context limit under parallel requests; "
                    "lowering concurrency to %s",
                    self._limit,
                )
                self._cond.notify_all()
            return self._limit

    @contextmanager
    def acquire(self, should_cancel: ShouldCancel) -> Generator[bool]:
        acquired = False
        with self._cond:
            while self._active >= self._limit:
                if should_cancel():
                    break
                self._cond.wait(CANCEL_POLL_SECONDS)
            else:
                self._active += 1
                acquired = True
        try:
            yield acquired
        finally:
            if acquired:
                with self._cond:
                    self._active -= 1
                    self._cond.notify_all()


@dataclass(frozen=True)
class VisionItem[T]:
    """One unit of work in a vision job, carrying its grouping key and workload class."""

    item: T
    media_path: Path
    workload: VisionWorkload
    group_key: tuple[object, ...]
    shared_with: tuple[str, ...] = ()


@dataclass(frozen=True)
class _IndexedItem[T]:
    index: int
    entry: VisionItem[T]


class _StopSentinel:
    pass


_STOP = _StopSentinel()


def group_vision_phases[T](
    items: Sequence[VisionItem[T]],
) -> list[tuple[VisionWorkload, list[_IndexedItem[T]]]]:
    """Stable-sort into contiguous workload phases, grouped by prompt key within each phase."""
    indexed = [_IndexedItem(index, entry) for index, entry in enumerate(items)]
    indexed.sort(key=lambda row: (_WORKLOAD_ORDER[row.entry.workload], row.entry.group_key))
    phases: list[tuple[VisionWorkload, list[_IndexedItem[T]]]] = []
    for row in indexed:
        if not phases or phases[-1][0] != row.entry.workload:
            phases.append((row.entry.workload, [row]))
        else:
            phases[-1][1].append(row)
    return phases


def _record_result_row[T](
    entry: VisionItem[T],
    outcome: FileOutcome,
) -> dict[str, object]:
    fields = dict(outcome.fields)
    if entry.shared_with:
        fields["shared_with"] = list(entry.shared_with)
    return {
        "path": str(entry.media_path),
        "name": entry.media_path.name,
        "status": outcome.status,
        **fields,
    }


def run_vision_job[T, PreparedT, InferredT](
    folder: Path,
    items: Sequence[VisionItem[T]],
    *,
    stats: dict[str, int],
    prepare: Callable[[T], PreparedT | FileOutcome],
    infer: Callable[
        [
            T,
            PreparedT,
            ModelSettings,
            SlotAcquirer,
            ShouldCancel | None,
            Callable[[], None],
        ],
        tuple[InferredT | None, FileOutcome | None],
    ],
    commit: Callable[[T, PreparedT, InferredT], FileOutcome],
    settings: ModelSettings,
    client: object,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    processed_stat_keys: tuple[str, ...] | None = None,
) -> dict[str, object]:
    """Run ``prepare -> infer -> commit`` with prompt grouping, prefetching, and bounded slots."""
    total = len(items)
    stats["total"] = total
    if total == 0:
        return {
            "folder": str(folder),
            "total": 0,
            "processed": 0,
            "stats": stats,
            "results": [],
        }

    cancel_flag = threading.Event()
    abandon_lock = threading.Lock()
    client_abandoned = False
    commit_lock = threading.Lock()
    results_by_index: list[dict[str, object] | None] = [None] * total
    completed_count = 0
    errors: list[BaseException] = []

    def is_cancelled() -> bool:
        return cancel_flag.is_set() or bool(should_cancel and should_cancel())

    def abandon_client() -> None:
        nonlocal client_abandoned
        cancel_flag.set()
        with abandon_lock:
            if client_abandoned:
                return
            client_abandoned = True
        close_model_client(client)

    def record_outcome(index: int, entry: VisionItem[T], outcome: FileOutcome) -> None:
        nonlocal completed_count
        if outcome.status == CANCELLED:
            cancel_flag.set()
        for key, delta in outcome.stats.items():
            stats[key] = stats.get(key, 0) + delta
        results_by_index[index] = _record_result_row(entry, outcome)
        completed_count += 1
        if on_progress is not None:
            on_progress(
                str(entry.media_path),
                entry.media_path.name,
                completed_count,
                total,
                dict(stats),
            )

    def announce_starting(entry: VisionItem[T]) -> None:
        if on_progress is None:
            return
        with commit_lock:
            if not is_cancelled():
                on_progress(
                    str(entry.media_path),
                    entry.media_path.name,
                    completed_count,
                    total,
                    dict(stats),
                )

    def finish_item(
        index: int,
        entry: VisionItem[T],
        prepared: PreparedT,
        phase_settings: ModelSettings,
        slot_acquirer: SlotAcquirer,
    ) -> None:
        if is_cancelled():
            return
        inferred, early_outcome = infer(
            entry.item,
            prepared,
            phase_settings,
            slot_acquirer,
            is_cancelled if should_cancel is not None else None,
            abandon_client,
        )
        with commit_lock:
            if early_outcome is not None:
                if early_outcome.status == CANCELLED:
                    cancel_flag.set()
                    if results_by_index[index] is None:
                        record_outcome(index, entry, early_outcome)
                    return
                if is_cancelled():
                    return
                record_outcome(index, entry, early_outcome)
                return

            if is_cancelled() or inferred is None:
                return
            outcome = commit(entry.item, prepared, inferred)
            record_outcome(index, entry, outcome)

    def run_phase(workload: VisionWorkload, phase_entries: list[_IndexedItem[T]]) -> None:
        concurrency = resolve_vision_concurrency(
            workload, settings=settings, item_count=len(phase_entries)
        )
        prefetch_depth = prefetch_depth_for(
            workload, concurrency=concurrency, item_count=len(phase_entries)
        )
        gate = ConcurrencyGate(concurrency)
        phase_settings = replace(settings, on_context_overflow=gate.backoff)

        def slot_acquirer() -> AbstractContextManager[bool]:
            return gate.acquire(is_cancelled)

        # Inline path when a single worker runs without prefetch (text-only or 1-item phase).
        if concurrency == 1 and prefetch_depth == 0:
            for row in phase_entries:
                if is_cancelled():
                    return
                announce_starting(row.entry)
                prepared_or_outcome = prepare(row.entry.item)
                if isinstance(prepared_or_outcome, FileOutcome):
                    with commit_lock:
                        if not is_cancelled():
                            record_outcome(row.index, row.entry, prepared_or_outcome)
                    continue
                finish_item(
                    row.index,
                    row.entry,
                    prepared_or_outcome,
                    phase_settings,
                    slot_acquirer,
                )
            return

        work_queue: queue.Queue[tuple[_IndexedItem[T], PreparedT | None] | _StopSentinel] = (
            queue.Queue(maxsize=prefetch_depth) if prefetch_depth > 0 else queue.Queue()
        )
        workers_done = threading.Event()
        remaining_workers = concurrency
        remaining_lock = threading.Lock()
        has_error = threading.Event()

        def put_item(value: tuple[_IndexedItem[T], PreparedT | None] | _StopSentinel) -> bool:
            while True:
                if is_cancelled() or has_error.is_set():
                    return False
                try:
                    work_queue.put(value, timeout=CANCEL_POLL_SECONDS)
                    return True
                except queue.Full:
                    continue

        def producer() -> None:
            try:
                for row in phase_entries:
                    if is_cancelled() or has_error.is_set():
                        break
                    if prefetch_depth > 0:
                        prepared_or_outcome = prepare(row.entry.item)
                        if isinstance(prepared_or_outcome, FileOutcome):
                            with commit_lock:
                                if not is_cancelled():
                                    record_outcome(row.index, row.entry, prepared_or_outcome)
                            continue
                        if not put_item((row, prepared_or_outcome)):
                            break
                    else:
                        if not put_item((row, None)):
                            break
            except BaseException as exc:
                with commit_lock:
                    errors.append(exc)
                has_error.set()
            finally:
                for _ in range(concurrency):
                    while True:
                        try:
                            work_queue.put(_STOP, timeout=CANCEL_POLL_SECONDS)
                            break
                        except queue.Full:
                            if is_cancelled() or has_error.is_set():
                                break

        def worker() -> None:
            nonlocal remaining_workers
            try:
                while not is_cancelled() and not has_error.is_set():
                    try:
                        payload = work_queue.get(timeout=CANCEL_POLL_SECONDS)
                    except queue.Empty:
                        continue
                    if isinstance(payload, _StopSentinel):
                        break
                    row, prefetched = payload
                    if is_cancelled() or has_error.is_set():
                        break
                    announce_starting(row.entry)
                    if prefetched is None:
                        prepared_or_outcome = prepare(row.entry.item)
                        if isinstance(prepared_or_outcome, FileOutcome):
                            with commit_lock:
                                if not is_cancelled():
                                    record_outcome(row.index, row.entry, prepared_or_outcome)
                            continue
                        prepared = prepared_or_outcome
                    else:
                        prepared = prefetched
                    finish_item(
                        row.index,
                        row.entry,
                        prepared,
                        phase_settings,
                        slot_acquirer,
                    )
            except BaseException as exc:
                with commit_lock:
                    errors.append(exc)
                has_error.set()
            finally:
                with remaining_lock:
                    remaining_workers -= 1
                    if remaining_workers == 0:
                        workers_done.set()

        threads: list[threading.Thread] = []
        if prefetch_depth > 0:
            prod_thread = threading.Thread(
                target=producer, name=f"vision-prefetch-{workload}", daemon=True
            )
            prod_thread.start()
            threads.append(prod_thread)
        else:
            for row in phase_entries:
                work_queue.put((row, None))
            for _ in range(concurrency):
                work_queue.put(_STOP)

        for idx in range(concurrency):
            w_thread = threading.Thread(
                target=worker, name=f"vision-worker-{workload}-{idx}", daemon=True
            )
            w_thread.start()
            threads.append(w_thread)

        while not workers_done.wait(CANCEL_POLL_SECONDS):
            if is_cancelled():
                abandon_client()
                workers_done.wait(_CANCEL_JOIN_GRACE_SECONDS)
                break
            if has_error.is_set():
                workers_done.wait(_CANCEL_JOIN_GRACE_SECONDS)
                break

        if not is_cancelled():
            for thread in threads:
                thread.join(timeout=_CANCEL_JOIN_GRACE_SECONDS)

    if is_cancelled():
        stats[CANCELLED] = total
    else:
        for workload, phase_entries in group_vision_phases(items):
            if is_cancelled() or errors:
                break
            run_phase(workload, phase_entries)

        if errors:
            raise errors[0]

        if is_cancelled():
            with commit_lock:
                unrecorded = sum(1 for row in results_by_index if row is None)
                if unrecorded:
                    stats[CANCELLED] = stats.get(CANCELLED, 0) + unrecorded

    file_results = [row for row in results_by_index if row is not None]
    if processed_stat_keys is None:
        processed = len(file_results)
    else:
        processed = sum(stats.get(key, 0) for key in processed_stat_keys)

    return {
        "folder": str(folder),
        "total": stats["total"],
        "processed": processed,
        "stats": stats,
        "results": file_results,
    }

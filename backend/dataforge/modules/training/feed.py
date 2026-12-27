"""Polls the external trainers while anyone listens and pushes changes."""

from __future__ import annotations

import asyncio
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from time import monotonic

from dataforge.modules.training.port import ExternalTrainerAdapter, TrainerSnapshot
from dataforge.modules.training.trainers import TRAINERS
from dataforge.modules.training.wire import ExternalJobsEvent, ExternalTrainerState
from dataforge.platform import events
from dataforge.platform.revisions import next_revision

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 2.0
IDLE_INTERVAL_SECONDS = 5.0

_lock = threading.Lock()
_snapshot: dict[str, object] | None = None
_observed_at = 0.0


def observe_external_jobs(snapshots: list[TrainerSnapshot]) -> dict[str, object]:
    """REST reads and the feed both land here, so a change is announced once."""
    global _snapshot, _observed_at

    jobs = [job for snapshot in snapshots for job in snapshot.jobs]
    content = ExternalJobsEvent(
        jobs=jobs,
        trainers=[
            ExternalTrainerState(provider=snapshot.provider, available=snapshot.available)
            for snapshot in snapshots
        ],
        active_count=len(jobs),
    ).model_dump()

    with _lock:
        _observed_at = monotonic()
        previous = _snapshot
        if previous is not None and {**previous, "revision": 0} == content:
            return previous

        snapshot = {**content, "revision": next_revision()}
        _snapshot = snapshot
        # So concurrent changes go out in revision order.
        events.publish(snapshot)
        return snapshot


def read_external_jobs() -> dict[str, object]:
    """Asks the trainers again only when older than one poll."""
    with _lock:
        if _snapshot is not None and monotonic() - _observed_at < POLL_INTERVAL_SECONDS:
            return _snapshot

    return _poll_external_jobs()


def reset_external_jobs_for_tests() -> None:
    global _snapshot, _observed_at
    with _lock:
        _snapshot = None
        _observed_at = 0.0


def _fetch(trainer: ExternalTrainerAdapter) -> TrainerSnapshot:
    try:
        return trainer.fetch_active_jobs()
    except Exception:
        logger.debug("%s poll failed", trainer.provider, exc_info=True)
        return TrainerSnapshot(trainer.provider, available=False)


def _poll_external_jobs() -> dict[str, object]:
    # In parallel, so a trainer that is slow to refuse does not hold up the others. The pool
    # ends with the poll, so no request outlives it.
    trainers = list(TRAINERS.values())
    with ThreadPoolExecutor(max_workers=len(trainers)) as pool:
        snapshots = list(pool.map(_fetch, trainers))
    return observe_external_jobs(snapshots)


async def run_external_jobs_feed() -> None:
    while True:
        if events.subscriber_count() == 0:
            await asyncio.sleep(IDLE_INTERVAL_SECONDS)
            continue

        try:
            await asyncio.to_thread(_poll_external_jobs)
        except Exception:
            logger.debug("External trainer poll failed", exc_info=True)

        await asyncio.sleep(POLL_INTERVAL_SECONDS)

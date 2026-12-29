"""Polls external trainers while anyone listens and pushes changes."""

from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from time import monotonic

import httpx

from dataforge.modules.training.fizgig_client import FizgigTokenStore, probe_fizgig
from dataforge.modules.training.port import ExternalTrainerAdapter, TrainerSnapshot
from dataforge.modules.training.trainers import create_trainers
from dataforge.modules.training.wire import (
    ExternalJobsEvent,
    ExternalJobStopResponse,
    ExternalTrainer,
    ExternalTrainerState,
    TrainingLossResponse,
    TrainingSamplesResponse,
)
from dataforge.platform.events import EventHub
from dataforge.platform.revisions import RevisionCounter
from dataforge.platform.settings import SettingsStore

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 2.0
IDLE_INTERVAL_SECONDS = 5.0


def _fetch(trainer: ExternalTrainerAdapter) -> TrainerSnapshot:
    try:
        return trainer.fetch_active_jobs()
    except Exception:
        logger.debug("%s poll failed", trainer.provider, exc_info=True)
        return TrainerSnapshot(trainer.provider, available=False)


class TrainingService:
    """Owns external trainer adapters, Fizgig token cache, and the live jobs snapshot."""

    def __init__(
        self,
        *,
        trainers: Mapping[ExternalTrainer, ExternalTrainerAdapter] | None = None,
        fizgig_tokens: FizgigTokenStore | None = None,
        events: EventHub,
        revisions: RevisionCounter,
        settings: SettingsStore,
    ) -> None:
        self.fizgig_tokens = fizgig_tokens if fizgig_tokens is not None else FizgigTokenStore()
        self.trainers: dict[ExternalTrainer, ExternalTrainerAdapter] = (
            dict(trainers)
            if trainers is not None
            else create_trainers(self.fizgig_tokens, settings=settings)
        )
        self._events = events
        self._revisions = revisions
        self._lock = threading.Lock()
        self._snapshot: dict[str, object] | None = None
        self._observed_at = 0.0
        self._feed_loop: asyncio.AbstractEventLoop | None = None
        self._feed_wake: asyncio.Event | None = None

    def observe(self, snapshots: list[TrainerSnapshot]) -> dict[str, object]:
        """REST reads and the feed both land here, so a change is announced once."""
        jobs = [job for snapshot in snapshots for job in snapshot.jobs]
        content = ExternalJobsEvent(
            jobs=jobs,
            trainers=[
                ExternalTrainerState(provider=snapshot.provider, available=snapshot.available)
                for snapshot in snapshots
            ],
            active_count=len(jobs),
        ).model_dump()

        with self._lock:
            self._observed_at = monotonic()
            previous = self._snapshot
            if previous is not None and {**previous, "revision": 0} == content:
                return previous

            snapshot = {**content, "revision": self._revisions.next()}
            self._snapshot = snapshot
            # So concurrent changes go out in revision order.
            self._events.publish(snapshot)
            return snapshot

    def read_jobs(self) -> dict[str, object]:
        """Asks the trainers again only when older than one poll."""
        with self._lock:
            if (
                self._snapshot is not None
                and monotonic() - self._observed_at < POLL_INTERVAL_SECONDS
            ):
                return self._snapshot

        return self.poll_jobs()

    def poll_jobs(self) -> dict[str, object]:
        # In parallel, so a trainer that is slow to refuse does not hold up the others. The pool
        # ends with the poll, so no request outlives it.
        trainers = list(self.trainers.values())
        if not trainers:
            return self.observe([])
        with ThreadPoolExecutor(max_workers=len(trainers)) as pool:
            snapshots = list(pool.map(_fetch, trainers))
        return self.observe(snapshots)

    def wake_feed(self) -> None:
        """Interrupt the background trainer poll sleep after settings or probes change."""
        with self._lock:
            loop = self._feed_loop
            wake = self._feed_wake
        if loop is not None and wake is not None:
            with suppress(RuntimeError):
                loop.call_soon_threadsafe(wake.set)

    def reset_snapshot(self) -> None:
        with self._lock:
            self._snapshot = None
            self._observed_at = 0.0
        self.wake_feed()

    def stop_job(self, provider: ExternalTrainer, job_id: str) -> ExternalJobStopResponse:
        return self.trainers[provider].stop_job(job_id)

    def list_samples(self, provider: ExternalTrainer, name: str) -> TrainingSamplesResponse:
        return self.trainers[provider].list_samples(name)

    def loss_history(self, provider: ExternalTrainer, name: str) -> TrainingLossResponse:
        return self.trainers[provider].loss_history(name)

    def probe_fizgig(self, base_url: str, *, transport: httpx.BaseTransport | None = None) -> None:
        probe_fizgig(base_url, tokens=self.fizgig_tokens, transport=transport)

    async def run_feed(self) -> None:
        loop = asyncio.get_running_loop()
        wake = asyncio.Event()
        with self._lock:
            self._feed_loop = loop
            self._feed_wake = wake
        try:
            while True:
                wake.clear()
                if self._events.subscriber_count() == 0:
                    with suppress(TimeoutError):
                        await asyncio.wait_for(wake.wait(), timeout=IDLE_INTERVAL_SECONDS)
                    continue

                try:
                    await asyncio.to_thread(self.poll_jobs)
                except Exception:
                    logger.debug("External trainer poll failed", exc_info=True)

                with suppress(TimeoutError):
                    await asyncio.wait_for(wake.wait(), timeout=POLL_INTERVAL_SECONDS)
        finally:
            with self._lock:
                if self._feed_wake is wake:
                    self._feed_loop = None
                    self._feed_wake = None

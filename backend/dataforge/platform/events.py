"""SSE fan-out; a full queue drops the oldest event and the reader gets ``resync``."""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Generator, Iterable
from contextlib import AbstractContextManager, contextmanager, suppress

from dataforge.platform.context import current_service

MAX_QUEUED_EVENTS = 100

Event = dict[str, object]

RESYNC_EVENT: Event = {"type": "resync"}


class Subscriber:
    def __init__(self, loop: asyncio.AbstractEventLoop, tab_id: str = "") -> None:
        self._loop = loop
        self._queue: asyncio.Queue[Event] = asyncio.Queue(maxsize=MAX_QUEUED_EVENTS)
        self._dropped = False
        self.tab_id = tab_id
        self.closed = False

    def offer(self, event: Event) -> None:
        """Safe from any thread."""
        with suppress(RuntimeError):
            # The loop is gone when the client disconnected mid-publish.
            self._loop.call_soon_threadsafe(self._enqueue, event)

    def close(self) -> None:
        """Wake the reader with no event; safe from any thread."""
        with suppress(RuntimeError):
            self._loop.call_soon_threadsafe(self._close)

    def _close(self) -> None:
        self.closed = True
        self._queue.shutdown(immediate=True)

    def _enqueue(self, event: Event) -> None:
        if self.closed:
            return
        if self._queue.full():
            with suppress(asyncio.QueueEmpty):
                self._queue.get_nowait()
                self._dropped = True
        with suppress(asyncio.QueueFull):
            self._queue.put_nowait(event)

    async def next_event(self, timeout: float) -> Event | None:
        """None on a timeout, or once closed: check ``closed`` to tell them apart."""
        if self.closed:
            return None
        if self._dropped:
            self._dropped = False
            return dict(RESYNC_EVENT)
        try:
            return await asyncio.wait_for(self._queue.get(), timeout=timeout)
        except TimeoutError, asyncio.QueueShutDown:
            return None


class EventHub:
    """In-process SSE fan-out hub constructed by ``dataforge.app.context``."""

    def __init__(self) -> None:
        self._subscribers: set[Subscriber] = set()
        self._lock = threading.Lock()
        self._closing = False

    def publish(self, event: Event) -> None:
        """Safe from any thread."""
        with self._lock:
            targets = list(self._subscribers)

        for subscriber in targets:
            subscriber.offer(event)

    def publish_to_tabs(self, tab_ids: Iterable[str], event: Event) -> None:
        """Send ``event`` only to ``tab_ids``' streams. Safe from any thread."""
        wanted = set(tab_ids)
        if not wanted:
            return

        with self._lock:
            targets = [
                subscriber for subscriber in self._subscribers if subscriber.tab_id in wanted
            ]

        for subscriber in targets:
            subscriber.offer(event)

    def subscriber_count(self) -> int:
        with self._lock:
            return len(self._subscribers)

    def connected_tab_ids(self) -> set[str]:
        with self._lock:
            return {subscriber.tab_id for subscriber in self._subscribers if subscriber.tab_id}

    def close_streams(self) -> None:
        """End every stream, and any opened from now on, so shutdown need not wait for them."""
        with self._lock:
            self._closing = True
            targets = list(self._subscribers)

        for subscriber in targets:
            subscriber.close()

    @contextmanager
    def subscribe(self, tab_id: str = "") -> Generator[Subscriber]:
        subscriber = Subscriber(asyncio.get_running_loop(), tab_id)

        with self._lock:
            if self._closing:
                subscriber._close()
            self._subscribers.add(subscriber)
        try:
            yield subscriber
        finally:
            with self._lock:
                self._subscribers.discard(subscriber)

    def clear_subscribers_for_tests(self) -> None:
        with self._lock:
            self._subscribers.clear()
            self._closing = False


def current_event_hub() -> EventHub:
    return current_service("events", EventHub)


def publish(event: Event) -> None:
    """Safe from any thread."""
    current_event_hub().publish(event)


def publish_to_tabs(tab_ids: Iterable[str], event: Event) -> None:
    """Send ``event`` only to ``tab_ids``' streams. Safe from any thread."""
    current_event_hub().publish_to_tabs(tab_ids, event)


def subscriber_count() -> int:
    return current_event_hub().subscriber_count()


def connected_tab_ids() -> set[str]:
    return current_event_hub().connected_tab_ids()


def close_streams() -> None:
    """End every stream, and any opened from now on, so a server shutdown need not wait for them."""
    current_event_hub().close_streams()


def subscribe(tab_id: str = "") -> AbstractContextManager[Subscriber]:
    return current_event_hub().subscribe(tab_id)


def clear_subscribers_for_tests() -> None:
    current_event_hub().clear_subscribers_for_tests()

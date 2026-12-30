from __future__ import annotations

import asyncio
import logging
import os
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from dataforge.library.snapshots import SnapshotService
from dataforge.library.wire import FolderEvent
from dataforge.platform.events import EventHub
from dataforge.platform.files.paths import looks_like_windows_path, preference_folder_key

logger = logging.getLogger(__name__)

#: Must outlast a hidden tab's safety poll.
WATCH_TTL_SECONDS = 120.0

#: Floor bounds detection latency; ceiling stops back-to-back slow scans.
MIN_INTERVAL_SECONDS = 1.0
MAX_INTERVAL_SECONDS = 10.0

#: So a big folder does not spend a core on watching.
INTERVAL_SCAN_RATIO = 4.0

IDLE_INTERVAL_SECONDS = 5.0

#: Well under ``MIN_INTERVAL_SECONDS``.
TICK_SECONDS = 0.25

#: A folder on a dead drive delays only itself.
WATCH_WORKERS = 4

#: A dead network drive blocks for the SMB timeout; only an unreadable folder backs off.
SLOW_SCAN_SECONDS = 1.0
BACKOFF_SECONDS = 30.0

#: Distinct from ``None`` (unreadable), so a missing folder reports once on first check.
_UNSEEN = object()

#: A navigation briefly leaves the previous folder watched.
MAX_FOLDERS_PER_TAB = 3
#: Bounds total tracked tabs so churned tab ids cannot grow memory without bound.
MAX_WATCHED_TABS = 200


def watch_key(path: str) -> str:
    """Windows folds with ``lower``, not ``casefold``."""
    key = preference_folder_key(path)
    if os.name == "nt" or looks_like_windows_path(key):
        return key.lower()
    return key


class FolderWatchService:
    """Tracks implicit per-tab folder watches and pushes snapshot revision updates."""

    def __init__(
        self,
        *,
        snapshots: SnapshotService,
        events: EventHub,
        busy_folders: Callable[[], Iterable[str]] | None = None,
    ) -> None:
        self._snapshots = snapshots
        self._events = events
        self._busy_folders_fn = busy_folders
        self._lock = threading.Lock()
        self._watches: OrderedDict[str, dict[str, float]] = OrderedDict()

    def _busy_folders(self) -> set[str]:
        if self._busy_folders_fn is None:
            return set()
        return {key for folder in self._busy_folders_fn() if (key := watch_key(folder))}

    def _scan(self, folder: str) -> int | None:
        # Runs on an executor thread using this service's explicit snapshots instance.
        snap = self._snapshots.refresh(Path(folder))
        return None if snap is None else snap.revision

    def touch(self, tab_id: str, path: str) -> None:
        """Record that ``tab_id`` is looking at ``path``."""
        key = watch_key(path)
        # A blank path would scan the process cwd.
        if not tab_id or not key:
            return

        with self._lock:
            folders = self._watches.setdefault(tab_id, {})
            folders[key] = time.monotonic()
            self._watches.move_to_end(tab_id)

            if len(folders) > MAX_FOLDERS_PER_TAB:
                for folder in sorted(folders, key=folders.__getitem__)[:-MAX_FOLDERS_PER_TAB]:
                    del folders[folder]
            while len(self._watches) > MAX_WATCHED_TABS:
                self._watches.popitem(last=False)

    def watchers_by_folder(self, *, busy: set[str] | None = None) -> dict[str, set[str]]:
        """Only tabs holding a live stream count."""
        connected = self._events.connected_tab_ids()
        now = time.monotonic()
        cutoff = now - WATCH_TTL_SECONDS
        active = self._busy_folders() if busy is None else busy

        watchers: dict[str, set[str]] = {}
        with self._lock:
            for tab_id, folders in list(self._watches.items()):
                for folder, seen in list(folders.items()):
                    if tab_id in connected and folder in active:
                        # Tabs pause folder polling while a job runs, so keep the watch alive.
                        folders[folder] = now
                        watchers.setdefault(folder, set()).add(tab_id)
                    elif seen < cutoff:
                        del folders[folder]
                    elif tab_id in connected:
                        watchers.setdefault(folder, set()).add(tab_id)

                if not folders:
                    del self._watches[tab_id]

        return watchers

    def clear(self) -> None:
        with self._lock:
            self._watches.clear()

    async def run_feed(self) -> None:
        seen: dict[str, int | object | None] = {}
        #: Each folder is paced by its own scan.
        due: dict[str, float] = {}
        scanning: dict[str, asyncio.Task[None]] = {}

        # ``os.scandir`` on a dead drive would block the default executor.
        executor = ThreadPoolExecutor(max_workers=WATCH_WORKERS, thread_name_prefix="folder-watch")
        loop = asyncio.get_running_loop()

        async def scan(folder: str) -> None:
            started = time.monotonic()
            try:
                revision = await loop.run_in_executor(executor, self._scan, folder)
            except Exception:
                logger.debug("Folder scan failed for %s", folder, exc_info=True)
                due[folder] = time.monotonic() + BACKOFF_SECONDS
                return

            if folder in self._busy_folders():
                # A job started while this scan ran; drop it without advancing ``seen``.
                due[folder] = time.monotonic() + MIN_INTERVAL_SECONDS
                return

            elapsed = time.monotonic() - started
            if elapsed >= SLOW_SCAN_SECONDS and revision is None:
                pause = BACKOFF_SECONDS
            else:
                pause = min(
                    max(elapsed * INTERVAL_SCAN_RATIO, MIN_INTERVAL_SECONDS),
                    MAX_INTERVAL_SECONDS,
                )
            due[folder] = time.monotonic() + pause

            # A slow scan outlives navigations and tabs.
            tab_ids = self.watchers_by_folder().get(folder)
            if not tab_ids or seen.get(folder, _UNSEEN) == revision:
                return

            seen[folder] = revision
            self._events.publish_to_tabs(
                tab_ids,
                FolderEvent(path=folder, revision=revision).model_dump(),
            )

        def finished(folder: str, task: asyncio.Task[None]) -> None:
            scanning.pop(folder, None)
            if not task.cancelled() and task.exception() is not None:
                logger.error("Folder watch failed for %s", folder, exc_info=task.exception())

        try:
            while True:
                busy = self._busy_folders()
                watchers = self.watchers_by_folder(busy=busy)
                self._snapshots.set_watched_folders(set(watchers.keys()))
                if not watchers:
                    # The next watcher hydrates over REST.
                    seen.clear()
                    due.clear()
                    await asyncio.sleep(IDLE_INTERVAL_SECONDS)
                    continue

                now = time.monotonic()
                for folder in watchers:
                    if folder in busy:
                        # Give the client's job-completion reload a short head start after finish.
                        due[folder] = now + MIN_INTERVAL_SECONDS
                        continue
                    # A blocked scan holds a worker, never a queue.
                    if folder in scanning or due.get(folder, 0.0) > now:
                        continue
                    task = asyncio.create_task(scan(folder))
                    scanning[folder] = task
                    task.add_done_callback(lambda done, folder=folder: finished(folder, done))

                for folder in [name for name in seen.keys() | due.keys() if name not in watchers]:
                    seen.pop(folder, None)
                    due.pop(folder, None)

                await asyncio.sleep(TICK_SECONDS)
        finally:
            for task in scanning.values():
                task.cancel()
            executor.shutdown(wait=False)

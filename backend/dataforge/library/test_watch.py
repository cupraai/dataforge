import asyncio
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import create_test_context, isolate_test_database

isolate_test_database()

from dataforge.library import watch as folder_watch
from dataforge.platform.events import EventHub


class WatchRegistryTests(unittest.IsolatedAsyncioTestCase):
    """`events.subscribe` binds to the running loop, so these need one too."""

    async def asyncSetUp(self) -> None:
        self.events = EventHub()
        self.ctx = create_test_context(events=self.events)
        self.watch = folder_watch.FolderWatchService(
            snapshots=self.ctx.snapshots, events=self.events
        )
        self.addCleanup(self.watch.clear)

    async def test_a_tab_without_a_live_stream_watches_nothing(self) -> None:
        self.watch.touch("tab-a", "C:\\Photos")

        # No live stream: scanning would be work nobody can receive.
        self.assertEqual(self.watch.watchers_by_folder(), {})

    async def test_a_folder_opened_before_the_stream_connects_is_watched_once_it_does(
        self,
    ) -> None:
        self.watch.touch("tab-a", "C:\\Photos")
        self.watch.watchers_by_folder()

        with self.events.subscribe("tab-a"):
            self.assertEqual(
                list(self.watch.watchers_by_folder().values()),
                [{"tab-a"}],
            )

    async def test_a_dropped_stream_resumes_its_watch_on_reconnect(self) -> None:
        with self.events.subscribe("tab-a"):
            self.watch.touch("tab-a", "C:\\Photos")
        self.watch.watchers_by_folder()

        with self.events.subscribe("tab-a"):
            self.assertEqual(
                list(self.watch.watchers_by_folder().values()),
                [{"tab-a"}],
            )

    async def test_a_disconnected_tab_is_forgotten_once_its_folders_expire(self) -> None:
        self.watch.touch("tab-a", "C:\\Photos")

        with patch("dataforge.library.watch.WATCH_TTL_SECONDS", -1.0):
            self.watch.watchers_by_folder()

        self.assertNotIn("tab-a", self.watch._watches)

    async def test_paths_differing_only_in_case_or_separator_are_one_folder(self) -> None:
        with self.events.subscribe("tab-a"), self.events.subscribe("tab-b"):
            self.watch.touch("tab-a", "C:\\Photos")
            self.watch.touch("tab-b", "c:/photos")

            watchers = self.watch.watchers_by_folder()

            # One entry, or the same directory would be scanned twice a tick.
            self.assertEqual(len(watchers), 1)
            self.assertEqual(next(iter(watchers.values())), {"tab-a", "tab-b"})

    async def test_folders_differing_by_more_than_case_stay_separate(self) -> None:
        # Full case folding maps "ß" onto "ss", which would make these one key.
        with self.events.subscribe("tab-a"), self.events.subscribe("tab-b"):
            self.watch.touch("tab-a", "C:\\Stra\u00dfe")
            self.watch.touch("tab-b", "C:\\Strasse")

            self.assertEqual(len(self.watch.watchers_by_folder()), 2)

    async def test_keying_an_already_keyed_path_changes_nothing(self) -> None:
        # The published path is the key, and a client may well send it back.
        key = folder_watch.watch_key("C:/Photos/")
        self.assertEqual(folder_watch.watch_key(key), key)

    async def test_a_blank_path_is_not_watched(self) -> None:
        with self.events.subscribe("tab-a"):
            self.watch.touch("tab-a", "   ")

            self.assertEqual(self.watch.watchers_by_folder(), {})

    async def test_an_entry_expires_once_its_tab_stops_mentioning_it(self) -> None:
        with self.events.subscribe("tab-a"):
            self.watch.touch("tab-a", "C:\\Photos")

            with patch("dataforge.library.watch.WATCH_TTL_SECONDS", -1.0):
                self.assertEqual(self.watch.watchers_by_folder(), {})

    async def test_a_tab_keeps_only_its_most_recent_folders(self) -> None:
        with self.events.subscribe("tab-a"):
            for index in range(folder_watch.MAX_FOLDERS_PER_TAB + 2):
                self.watch.touch("tab-a", f"C:\\Photos\\{index}")

            self.assertEqual(len(self.watch.watchers_by_folder()), folder_watch.MAX_FOLDERS_PER_TAB)

    async def test_a_connected_tab_keeps_its_watch_alive_while_a_folder_is_busy(self) -> None:
        busy = {"C:\\Photos"}
        watch = folder_watch.FolderWatchService(
            snapshots=self.ctx.snapshots,
            events=self.events,
            busy_folders=lambda: busy,
        )
        with self.events.subscribe("tab-a"):
            watch.touch("tab-a", "C:\\Photos")

            with patch("dataforge.library.watch.WATCH_TTL_SECONDS", -1.0):
                watchers = watch.watchers_by_folder()
                self.assertEqual(list(watchers.values()), [{"tab-a"}])

        # Once disconnected, the watch expires normally even while the folder stays busy.
        with patch("dataforge.library.watch.WATCH_TTL_SECONDS", -1.0):
            self.assertEqual(watch.watchers_by_folder(), {})
        self.assertNotIn("tab-a", watch._watches)


class FolderWatchFeedTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.events = EventHub()
        self.ctx = create_test_context(events=self.events)
        self.watch = folder_watch.FolderWatchService(
            snapshots=self.ctx.snapshots, events=self.events
        )
        self.addCleanup(self.watch.clear)

    async def _run_feed(self):
        task = asyncio.create_task(self.watch.run_feed())
        self.addCleanup(task.cancel)
        return task

    async def test_publishes_a_change_once_and_stays_quiet_after(self) -> None:
        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(folder_watch.FolderWatchService, "_scan", return_value=101),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            self.watch.touch("tab-a", "C:\\Photos")
            await self._run_feed()

            event = await subscriber.next_event(2.0)
            self.assertIsNotNone(event)
            self.assertEqual(event["type"], "folder")
            self.assertEqual(event["revision"], 101)

            # The revision has not moved, so there is nothing more to say.
            self.assertIsNone(await subscriber.next_event(0.2))

    async def test_a_new_file_keeps_the_folders_own_spelling(self) -> None:
        """The feed keys folders in lower case on Windows, but its scan feeds the listing."""
        from testing_fixtures import TempMediaFolder, write_media

        with TempMediaFolder() as root:
            folder = (root / "Harbor").resolve()
            folder.mkdir()
            write_media(folder, "alpha.png")
            opened = self.ctx.snapshots.refresh(folder)
            assert opened is not None
            with (
                self.events.subscribe("tab-a") as subscriber,
                patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            ):
                self.watch.touch("tab-a", str(folder))
                await self._run_feed()
                self.assertIsNotNone(await subscriber.next_event(2.0))
                beta = write_media(folder, "beta.png")
                self.assertIsNotNone(await subscriber.next_event(5.0))

            delta = self.ctx.snapshots.changes_since(folder, opened.revision)
            assert delta is not None
            self.assertEqual([item["file"]["path"] for item in delta.added], [str(beta)])

    async def test_does_not_scan_while_nothing_is_watched(self) -> None:
        with (
            patch.object(folder_watch.FolderWatchService, "_scan") as scan,
            patch("dataforge.library.watch.IDLE_INTERVAL_SECONDS", 0.01),
        ):
            await self._run_feed()
            await asyncio.sleep(0.1)

            scan.assert_not_called()

    async def test_an_unreadable_folder_is_reported_once_not_every_pass(self) -> None:
        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(folder_watch.FolderWatchService, "_scan", return_value=None),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            self.watch.touch("tab-a", "C:\\Gone")
            await self._run_feed()

            event = await subscriber.next_event(2.0)
            self.assertIsNotNone(event)
            self.assertIsNone(event["revision"])

            self.assertIsNone(await subscriber.next_event(0.2))

    async def test_unreadable_folder_recovers_when_readable_again(self) -> None:
        revisions = iter([None, 42])

        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(
                folder_watch.FolderWatchService,
                "_scan",
                side_effect=lambda _folder: next(revisions, 42),
            ),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.MAX_INTERVAL_SECONDS", 0.01),
        ):
            self.watch.touch("tab-a", "C:\\Recovering")
            await self._run_feed()

            first = await subscriber.next_event(2.0)
            second = await subscriber.next_event(2.0)

            self.assertIsNotNone(first)
            self.assertIsNone(first["revision"])
            self.assertIsNotNone(second)
            self.assertEqual(second["revision"], 42)

    async def test_a_failing_scan_does_not_kill_the_feed(self) -> None:
        revisions: list[Exception | int] = [OSError("drive gone"), 7]

        def scan(_folder):
            result = revisions.pop(0) if revisions else 7
            if isinstance(result, Exception):
                raise result
            return result

        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(folder_watch.FolderWatchService, "_scan", side_effect=scan),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.BACKOFF_SECONDS", 0.01),
        ):
            self.watch.touch("tab-a", "C:\\Photos")
            await self._run_feed()

            event = await subscriber.next_event(2.0)
            self.assertIsNotNone(event)
            self.assertEqual(event["revision"], 7)

    async def test_a_slow_but_readable_folder_keeps_being_watched(self) -> None:
        """A big folder on a slow drive is still there; only its own scan time paces it."""
        revisions = iter([10, 20])

        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(
                folder_watch.FolderWatchService,
                "_scan",
                side_effect=lambda _folder: next(revisions, 20),
            ),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.MAX_INTERVAL_SECONDS", 0.01),
            # Every scan counts as slow.
            patch("dataforge.library.watch.SLOW_SCAN_SECONDS", 0.0),
            patch("dataforge.library.watch.BACKOFF_SECONDS", 60.0),
        ):
            self.watch.touch("tab-a", "C:\\Photos")
            await self._run_feed()

            first = await subscriber.next_event(2.0)
            second = await subscriber.next_event(2.0)

            self.assertEqual(first and first["revision"], 10)
            self.assertEqual(second and second["revision"], 20)

    async def test_a_slow_unreadable_folder_backs_off(self) -> None:
        """A disconnected drive blocks for the SMB timeout on every try."""
        revisions = iter([None, 99])

        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(
                folder_watch.FolderWatchService,
                "_scan",
                side_effect=lambda _folder: next(revisions, 99),
            ),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.MAX_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.SLOW_SCAN_SECONDS", 0.0),
            patch("dataforge.library.watch.BACKOFF_SECONDS", 60.0),
        ):
            self.watch.touch("tab-a", "C:\\Gone")
            await self._run_feed()

            event = await subscriber.next_event(2.0)
            self.assertIsNotNone(event)
            self.assertIsNone(event["revision"])
            self.assertIsNone(await subscriber.next_event(0.3))

    async def test_a_blocked_scan_does_not_hold_up_other_folders(self) -> None:
        """A dead network drive blocks for the SMB timeout; healthy folders keep their pushes."""
        release = threading.Event()
        self.addCleanup(release.set)
        blocked_scans = 0

        def scan(folder):
            nonlocal blocked_scans
            if "dead" in str(folder).lower():
                blocked_scans += 1
                release.wait(5.0)
                return 1
            return 2

        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(folder_watch.FolderWatchService, "_scan", side_effect=scan),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.MAX_INTERVAL_SECONDS", 0.01),
        ):
            self.watch.touch("tab-a", "D:\\Dead")
            self.watch.touch("tab-a", "C:\\Photos")
            await self._run_feed()

            event = await subscriber.next_event(2.0)
            self.assertTrue(event and event["path"].endswith("photos"))

            await asyncio.sleep(0.3)
            # Still blocked, and never queued a second time behind itself.
            self.assertEqual(blocked_scans, 1)

    async def test_two_tabs_on_different_folders_each_get_only_their_own(self) -> None:
        def scan(folder):
            return 101 if "photos" in folder else 202

        with (
            self.events.subscribe("tab-a") as first,
            self.events.subscribe("tab-b") as second,
            patch.object(folder_watch.FolderWatchService, "_scan", side_effect=scan),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            self.watch.touch("tab-a", "C:\\Photos")
            self.watch.touch("tab-b", "C:\\Videos")
            await self._run_feed()

            first_event = await first.next_event(2.0)
            second_event = await second.next_event(2.0)

            self.assertIsNotNone(first_event)
            self.assertIsNotNone(second_event)
            # Paths are published in the folded form the watcher keys on.
            self.assertTrue(first_event["path"].endswith("photos"))
            self.assertTrue(second_event["path"].endswith("videos"))

            # Neither tab is told about the other's folder.
            self.assertIsNone(await first.next_event(0.2))
            self.assertIsNone(await second.next_event(0.2))

    async def test_two_tabs_on_one_folder_share_a_single_scan(self) -> None:
        with (
            self.events.subscribe("tab-a") as first,
            self.events.subscribe("tab-b") as second,
            patch.object(folder_watch.FolderWatchService, "_scan", return_value=11) as scan,
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            self.watch.touch("tab-a", "C:\\Photos")
            self.watch.touch("tab-b", "C:\\Photos")
            await self._run_feed()

            self.assertIsNotNone(await first.next_event(2.0))
            self.assertIsNotNone(await second.next_event(2.0))

            # Both were told, but the directory was read once.
            self.assertEqual(scan.call_count, 1)

    async def test_job_events_still_reach_every_tab(self) -> None:
        with self.events.subscribe("tab-a") as first, self.events.subscribe("tab-b") as second:
            self.events.publish({"type": "job", "job": {"id": "job-1"}})

            self.assertIsNotNone(await first.next_event(1.0))
            self.assertIsNotNone(await second.next_event(1.0))

    async def test_tracked_tabs_are_capped(self) -> None:
        from testing_fixtures import TempMediaFolder

        with TempMediaFolder() as root:
            for index in range(folder_watch.MAX_WATCHED_TABS + 25):
                self.watch.touch(f"tab-{index}", str(root))
            self.assertLessEqual(len(self.watch._watches), folder_watch.MAX_WATCHED_TABS)

    async def test_isolated_watch_scans_its_own_snapshot_service(self) -> None:
        from types import SimpleNamespace

        seen_paths: list[Path] = []

        class FakeSnapshots:
            def __init__(self) -> None:
                self.watched: set[str] = set()

            def set_watched_folders(self, folders: set[str]) -> None:
                self.watched = folders

            def refresh(self, folder: Path):
                seen_paths.append(folder)
                return SimpleNamespace(revision=77)

        fake = FakeSnapshots()
        service = folder_watch.FolderWatchService(
            snapshots=fake,  # type: ignore[arg-type]
            events=self.events,
        )
        with (
            self.events.subscribe("tab-iso") as subscriber,
            patch.object(self.ctx.snapshots, "refresh") as global_refresh,
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            service.touch("tab-iso", "C:\\Isolated")
            task = asyncio.create_task(service.run_feed())
            self.addCleanup(task.cancel)

            event = await subscriber.next_event(2.0)

        self.assertEqual(event and event["revision"], 77)
        self.assertEqual(len(seen_paths), 1)
        global_refresh.assert_not_called()

    async def test_skips_scanning_a_busy_folder_until_its_job_finishes(self) -> None:
        busy: set[str] = {"C:\\Photos"}
        scanned: list[str] = []

        def scan(folder: str) -> int:
            scanned.append(folder)
            return 202 if "videos" in folder else 101

        service = folder_watch.FolderWatchService(
            snapshots=self.ctx.snapshots,
            events=self.events,
            busy_folders=lambda: busy,
        )
        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(service, "_scan", side_effect=scan),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.TICK_SECONDS", 0.01),
        ):
            service.touch("tab-a", "C:\\Photos")
            service.touch("tab-a", "C:\\Videos")
            task = asyncio.create_task(service.run_feed())
            self.addCleanup(task.cancel)

            first = await subscriber.next_event(2.0)
            self.assertIsNotNone(first)
            self.assertTrue(first["path"].endswith("videos"))
            self.assertIsNone(await subscriber.next_event(0.15))
            self.assertFalse(any("photos" in folder for folder in scanned))

            busy.clear()
            second = await subscriber.next_event(2.0)
            self.assertIsNotNone(second)
            self.assertTrue(second["path"].endswith("photos"))
            self.assertEqual(second["revision"], 101)

    async def test_in_flight_scan_does_not_publish_or_advance_seen_if_folder_becomes_busy(
        self,
    ) -> None:
        busy: set[str] = set()
        scan_started = threading.Event()
        release_scan = threading.Event()
        self.addCleanup(release_scan.set)
        calls = 0

        def scan(_folder: str) -> int:
            nonlocal calls
            calls += 1
            if calls == 1:
                scan_started.set()
                release_scan.wait(5.0)
            return 55

        service = folder_watch.FolderWatchService(
            snapshots=self.ctx.snapshots,
            events=self.events,
            busy_folders=lambda: busy,
        )
        with (
            self.events.subscribe("tab-a") as subscriber,
            patch.object(service, "_scan", side_effect=scan),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.TICK_SECONDS", 0.01),
        ):
            service.touch("tab-a", "C:\\Photos")
            task = asyncio.create_task(service.run_feed())
            self.addCleanup(task.cancel)

            self.assertTrue(await asyncio.to_thread(scan_started.wait, 2.0))
            busy.add("C:\\Photos")
            release_scan.set()

            # The in-flight scan's revision must be dropped, not published or cached as seen.
            self.assertIsNone(await subscriber.next_event(0.15))

            busy.clear()
            event = await subscriber.next_event(2.0)
            self.assertIsNotNone(event)
            self.assertEqual(event["revision"], 55)


if __name__ == "__main__":
    unittest.main()

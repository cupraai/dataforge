import asyncio
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.library import watch as folder_watch
from dataforge.library.watch import run_folder_watch_feed
from dataforge.platform import events


class WatchRegistryTests(unittest.IsolatedAsyncioTestCase):
    """`events.subscribe` binds to the running loop, so these need one too."""

    async def asyncSetUp(self) -> None:
        folder_watch.current_watch().clear()
        events.clear_subscribers_for_tests()
        self.addCleanup(folder_watch.current_watch().clear)

    async def test_a_tab_without_a_live_stream_watches_nothing(self) -> None:
        folder_watch.touch("tab-a", "C:\\Photos")

        # No live stream: scanning would be work nobody can receive.
        self.assertEqual(folder_watch.watchers_by_folder(), {})

    async def test_a_folder_opened_before_the_stream_connects_is_watched_once_it_does(
        self,
    ) -> None:
        folder_watch.touch("tab-a", "C:\\Photos")
        folder_watch.watchers_by_folder()

        with _fake_subscriber("tab-a"):
            self.assertEqual(
                list(folder_watch.watchers_by_folder().values()),
                [{"tab-a"}],
            )

    async def test_a_dropped_stream_resumes_its_watch_on_reconnect(self) -> None:
        with _fake_subscriber("tab-a"):
            folder_watch.touch("tab-a", "C:\\Photos")
        folder_watch.watchers_by_folder()

        with _fake_subscriber("tab-a"):
            self.assertEqual(
                list(folder_watch.watchers_by_folder().values()),
                [{"tab-a"}],
            )

    async def test_a_disconnected_tab_is_forgotten_once_its_folders_expire(self) -> None:
        folder_watch.touch("tab-a", "C:\\Photos")

        with patch("dataforge.library.watch.WATCH_TTL_SECONDS", -1.0):
            folder_watch.watchers_by_folder()

        self.assertNotIn("tab-a", folder_watch.current_watch()._watches)

    async def test_paths_differing_only_in_case_or_separator_are_one_folder(self) -> None:
        with _fake_subscriber("tab-a"), _fake_subscriber("tab-b"):
            folder_watch.touch("tab-a", "C:\\Photos")
            folder_watch.touch("tab-b", "c:/photos")

            watchers = folder_watch.watchers_by_folder()

            # One entry, or the same directory would be scanned twice a tick.
            self.assertEqual(len(watchers), 1)
            self.assertEqual(next(iter(watchers.values())), {"tab-a", "tab-b"})

    async def test_folders_differing_by_more_than_case_stay_separate(self) -> None:
        # Full case folding maps "ß" onto "ss", which would make these one key.
        with _fake_subscriber("tab-a"), _fake_subscriber("tab-b"):
            folder_watch.touch("tab-a", "C:\\Stra\u00dfe")
            folder_watch.touch("tab-b", "C:\\Strasse")

            self.assertEqual(len(folder_watch.watchers_by_folder()), 2)

    async def test_keying_an_already_keyed_path_changes_nothing(self) -> None:
        # The published path is the key, and a client may well send it back.
        key = folder_watch.watch_key("C:/Photos/")
        self.assertEqual(folder_watch.watch_key(key), key)

    async def test_a_blank_path_is_not_watched(self) -> None:
        with _fake_subscriber("tab-a"):
            folder_watch.touch("tab-a", "   ")

            self.assertEqual(folder_watch.watchers_by_folder(), {})

    async def test_an_entry_expires_once_its_tab_stops_mentioning_it(self) -> None:
        with _fake_subscriber("tab-a"):
            folder_watch.touch("tab-a", "C:\\Photos")

            with patch("dataforge.library.watch.WATCH_TTL_SECONDS", -1.0):
                self.assertEqual(folder_watch.watchers_by_folder(), {})

    async def test_a_tab_keeps_only_its_most_recent_folders(self) -> None:
        with _fake_subscriber("tab-a"):
            for index in range(folder_watch.MAX_FOLDERS_PER_TAB + 2):
                folder_watch.touch("tab-a", f"C:\\Photos\\{index}")

            self.assertEqual(
                len(folder_watch.watchers_by_folder()), folder_watch.MAX_FOLDERS_PER_TAB
            )


class FolderWatchFeedTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        events.clear_subscribers_for_tests()
        folder_watch.current_watch().clear()
        self.addCleanup(folder_watch.current_watch().clear)

    async def _run_feed(self):
        task = asyncio.create_task(run_folder_watch_feed())
        self.addCleanup(task.cancel)
        return task

    async def test_publishes_a_change_once_and_stays_quiet_after(self) -> None:
        with (
            events.subscribe("tab-a") as subscriber,
            patch.object(folder_watch.FolderWatchService, "_scan", return_value=101),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            folder_watch.touch("tab-a", "C:\\Photos")
            await self._run_feed()

            event = await subscriber.next_event(2.0)
            self.assertIsNotNone(event)
            self.assertEqual(event["type"], "folder")
            self.assertEqual(event["revision"], 101)

            # The revision has not moved, so there is nothing more to say.
            self.assertIsNone(await subscriber.next_event(0.2))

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
            events.subscribe("tab-a") as subscriber,
            patch.object(folder_watch.FolderWatchService, "_scan", return_value=None),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            folder_watch.touch("tab-a", "C:\\Gone")
            await self._run_feed()

            event = await subscriber.next_event(2.0)
            self.assertIsNotNone(event)
            self.assertIsNone(event["revision"])

            self.assertIsNone(await subscriber.next_event(0.2))

    async def test_unreadable_folder_recovers_when_readable_again(self) -> None:
        revisions = iter([None, 42])

        with (
            events.subscribe("tab-a") as subscriber,
            patch.object(
                folder_watch.FolderWatchService,
                "_scan",
                side_effect=lambda _folder: next(revisions, 42),
            ),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.MAX_INTERVAL_SECONDS", 0.01),
        ):
            folder_watch.touch("tab-a", "C:\\Recovering")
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
            events.subscribe("tab-a") as subscriber,
            patch.object(folder_watch.FolderWatchService, "_scan", side_effect=scan),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.BACKOFF_SECONDS", 0.01),
        ):
            folder_watch.touch("tab-a", "C:\\Photos")
            await self._run_feed()

            event = await subscriber.next_event(2.0)
            self.assertIsNotNone(event)
            self.assertEqual(event["revision"], 7)

    async def test_a_slow_but_readable_folder_keeps_being_watched(self) -> None:
        """A big folder on a slow drive is still there; only its own scan time paces it."""
        revisions = iter([10, 20])

        with (
            events.subscribe("tab-a") as subscriber,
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
            folder_watch.touch("tab-a", "C:\\Photos")
            await self._run_feed()

            first = await subscriber.next_event(2.0)
            second = await subscriber.next_event(2.0)

            self.assertEqual(first and first["revision"], 10)
            self.assertEqual(second and second["revision"], 20)

    async def test_a_slow_unreadable_folder_backs_off(self) -> None:
        """A disconnected drive blocks for the SMB timeout on every try."""
        revisions = iter([None, 99])

        with (
            events.subscribe("tab-a") as subscriber,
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
            folder_watch.touch("tab-a", "C:\\Gone")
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
            events.subscribe("tab-a") as subscriber,
            patch.object(folder_watch.FolderWatchService, "_scan", side_effect=scan),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
            patch("dataforge.library.watch.MAX_INTERVAL_SECONDS", 0.01),
        ):
            folder_watch.touch("tab-a", "D:\\Dead")
            folder_watch.touch("tab-a", "C:\\Photos")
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
            events.subscribe("tab-a") as first,
            events.subscribe("tab-b") as second,
            patch.object(folder_watch.FolderWatchService, "_scan", side_effect=scan),
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            folder_watch.touch("tab-a", "C:\\Photos")
            folder_watch.touch("tab-b", "C:\\Videos")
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
            events.subscribe("tab-a") as first,
            events.subscribe("tab-b") as second,
            patch.object(folder_watch.FolderWatchService, "_scan", return_value=11) as scan,
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            folder_watch.touch("tab-a", "C:\\Photos")
            folder_watch.touch("tab-b", "C:\\Photos")
            await self._run_feed()

            self.assertIsNotNone(await first.next_event(2.0))
            self.assertIsNotNone(await second.next_event(2.0))

            # Both were told, but the directory was read once.
            self.assertEqual(scan.call_count, 1)

    async def test_job_events_still_reach_every_tab(self) -> None:
        with events.subscribe("tab-a") as first, events.subscribe("tab-b") as second:
            events.publish({"type": "job", "job": {"id": "job-1"}})

            self.assertIsNotNone(await first.next_event(1.0))
            self.assertIsNotNone(await second.next_event(1.0))

    async def test_tracked_tabs_are_capped(self) -> None:
        from testing_fixtures import TempMediaFolder

        with TempMediaFolder() as root:
            for index in range(folder_watch.MAX_WATCHED_TABS + 25):
                folder_watch.touch(f"tab-{index}", str(root))
            self.assertLessEqual(
                len(folder_watch.current_watch()._watches), folder_watch.MAX_WATCHED_TABS
            )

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
        service = folder_watch.FolderWatchService(snapshots=fake)  # type: ignore[arg-type]
        with (
            events.subscribe("tab-iso") as subscriber,
            patch("dataforge.library.watch.current_snapshots") as global_snapshots,
            patch("dataforge.library.watch.MIN_INTERVAL_SECONDS", 0.01),
        ):
            service.touch("tab-iso", "C:\\Isolated")
            task = asyncio.create_task(service.run_feed())
            self.addCleanup(task.cancel)

            event = await subscriber.next_event(2.0)

        self.assertEqual(event and event["revision"], 77)
        self.assertEqual(len(seen_paths), 1)
        global_snapshots.assert_not_called()


def _fake_subscriber(tab_id: str):
    """A live stream for ``tab_id``, so the registry counts it as connected."""
    return events.subscribe(tab_id)


if __name__ == "__main__":
    unittest.main()

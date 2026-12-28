from __future__ import annotations

import asyncio
import unittest
from contextlib import asynccontextmanager
from typing import cast
from unittest.mock import patch

from dataforge.modules.training._test_trainers import fake_trainer, trainers_replaced
from dataforge.modules.training.feed import TrainingService
from dataforge.modules.training.port import TrainerSnapshot
from dataforge.modules.training.wire import ExternalJobResponse, ExternalTrainer
from dataforge.platform.events import MAX_QUEUED_EVENTS, EventHub
from testing_fixtures import get_test_context

events = EventHub()


class EventFanOutTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        events.clear_subscribers()

    async def test_publish_reaches_every_subscriber(self) -> None:
        with events.subscribe() as first, events.subscribe() as second:
            events.publish({"type": "job", "job": {"id": "job-1"}})

            self.assertEqual(await first.next_event(1.0), {"type": "job", "job": {"id": "job-1"}})
            self.assertEqual(await second.next_event(1.0), {"type": "job", "job": {"id": "job-1"}})

    async def test_publish_from_a_worker_thread_reaches_the_loop(self) -> None:
        """Jobs run on threads; the stream lives on the loop."""
        with events.subscribe() as subscriber:
            await asyncio.to_thread(events.publish, {"type": "job", "job": {"id": "job-1"}})

            event = await subscriber.next_event(1.0)
            self.assertEqual(event, {"type": "job", "job": {"id": "job-1"}})

    async def test_a_stalled_subscriber_drops_its_oldest_events(self) -> None:
        """A client that stops reading must never hold up a worker."""
        overflow = 10

        with events.subscribe() as subscriber:
            for index in range(MAX_QUEUED_EVENTS + overflow):
                events.publish({"type": "job", "index": index})
            await asyncio.sleep(0.05)

            # The loss is announced first, then the queue resumes at the overflow point.
            self.assertEqual(await subscriber.next_event(1.0), {"type": "resync"})
            event = await subscriber.next_event(1.0)
            self.assertIsNotNone(event)
            self.assertEqual(event["index"], overflow)

    async def test_resync_is_announced_once_per_loss(self) -> None:
        with events.subscribe() as subscriber:
            for index in range(MAX_QUEUED_EVENTS + 1):
                events.publish({"type": "job", "index": index})
            await asyncio.sleep(0.05)

            frames = [await subscriber.next_event(0.1) for _ in range(MAX_QUEUED_EVENTS + 1)]
            self.assertEqual(sum(frame == {"type": "resync"} for frame in frames), 1)
            self.assertIsNone(await subscriber.next_event(0.01))

    async def test_a_subscriber_that_keeps_up_never_sees_a_resync(self) -> None:
        with events.subscribe() as subscriber:
            events.publish({"type": "job", "index": 0})
            self.assertEqual(await subscriber.next_event(1.0), {"type": "job", "index": 0})
            self.assertIsNone(await subscriber.next_event(0.01))

    async def test_next_event_gives_up_so_the_stream_can_send_a_heartbeat(self) -> None:
        with events.subscribe() as subscriber:
            self.assertIsNone(await subscriber.next_event(0.01))

    async def test_publishing_with_nobody_listening_is_a_no_op(self) -> None:
        events.publish({"type": "job", "job": {"id": "job-1"}})
        self.assertEqual(events.subscriber_count(), 0)

    async def test_a_closed_subscription_stops_receiving(self) -> None:
        with events.subscribe() as subscriber:
            pass

        events.publish({"type": "job", "job": {"id": "job-1"}})
        self.assertIsNone(await subscriber.next_event(0.01))

    async def test_closing_streams_wakes_a_waiting_reader(self) -> None:
        with events.subscribe() as subscriber:
            waiting = asyncio.create_task(subscriber.next_event(30.0))
            await asyncio.sleep(0)
            events.close_streams()

            self.assertIsNone(await asyncio.wait_for(waiting, 1.0))
            self.assertTrue(subscriber.closed)
            # Publishing to a closed stream is quietly dropped.
            events.publish({"type": "job", "job": {"id": "job-1"}})
            self.assertIsNone(await subscriber.next_event(0.01))

    async def test_a_stream_opened_while_closing_starts_closed(self) -> None:
        events.close_streams()
        with events.subscribe() as subscriber:
            self.assertTrue(subscriber.closed)


class ExternalJobsFeedTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        events.clear_subscribers()
        self.service = TrainingService(
            events=events,
            revisions=get_test_context().revisions,
            settings=get_test_context().settings,
        )

    @asynccontextmanager
    async def _running_feed(self):
        task = asyncio.create_task(self.service.run_feed())
        try:
            yield
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            # A cancelled poll runs on in its thread; it must finish while the test's patches hold.
            await asyncio.get_running_loop().shutdown_default_executor()

    async def test_publishes_a_change_once_and_stays_quiet_after(self) -> None:
        with (
            events.subscribe() as subscriber,
            trainers_replaced(fake_trainer("ai_toolkit"), service=self.service),
            patch("dataforge.modules.training.feed.POLL_INTERVAL_SECONDS", 0.01),
        ):
            async with self._running_feed():
                event = await subscriber.next_event(2.0)
                self.assertIsNotNone(event)
                self.assertEqual(event["type"], "external_jobs")
                self.assertEqual(event["trainers"], [{"provider": "ai_toolkit", "available": True}])

                # Nothing changed, so the feed has nothing more to say.
                self.assertIsNone(await subscriber.next_event(0.2))

    async def test_does_not_poll_while_nobody_is_listening(self) -> None:
        trainer = fake_trainer("ai_toolkit")
        with (
            trainers_replaced(trainer, service=self.service),
            patch("dataforge.modules.training.feed.IDLE_INTERVAL_SECONDS", 0.01),
        ):
            async with self._running_feed():
                await asyncio.sleep(0.1)

            trainer.fetch_active_jobs.assert_not_called()


def _job(provider: ExternalTrainer, name: str) -> ExternalJobResponse:
    return ExternalJobResponse(provider=provider, id=f"{name}-id", name=name, status="running")


class ExternalJobsSnapshotTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        events.clear_subscribers()
        self.service = TrainingService(
            events=events,
            revisions=get_test_context().revisions,
            settings=get_test_context().settings,
        )

    async def test_the_revision_moves_only_when_the_content_changes(self) -> None:
        first = self.service.observe([TrainerSnapshot("ai_toolkit", available=True)])
        same = self.service.observe([TrainerSnapshot("ai_toolkit", available=True)])
        changed = self.service.observe([TrainerSnapshot("ai_toolkit", available=False)])

        self.assertEqual(same["revision"], first["revision"])
        self.assertGreater(cast(int, changed["revision"]), cast(int, first["revision"]))

    async def test_lists_every_trainers_jobs_in_trainer_order(self) -> None:
        with trainers_replaced(
            fake_trainer("ai_toolkit", jobs=[_job("ai_toolkit", "toolkit_run")]),
            fake_trainer("fizgig", jobs=[_job("fizgig", "fizgig_run")]),
            service=self.service,
        ):
            snapshot = self.service.read_jobs()

        self.assertEqual([job["name"] for job in snapshot["jobs"]], ["toolkit_run", "fizgig_run"])
        self.assertEqual(snapshot["active_count"], 2)

    async def test_an_offline_trainer_does_not_hide_the_others(self) -> None:
        broken = fake_trainer("fizgig")
        broken.fetch_active_jobs.side_effect = RuntimeError("unexpected payload")
        with trainers_replaced(
            fake_trainer("ai_toolkit", jobs=[_job("ai_toolkit", "toolkit_run")]),
            broken,
            service=self.service,
        ):
            snapshot = self.service.read_jobs()

        self.assertEqual([job["name"] for job in snapshot["jobs"]], ["toolkit_run"])
        self.assertEqual(
            snapshot["trainers"],
            [
                {"provider": "ai_toolkit", "available": True},
                {"provider": "fizgig", "available": False},
            ],
        )

    async def test_a_change_seen_by_a_rest_read_is_pushed_to_listeners(self) -> None:
        """Otherwise the feed's next poll matches the snapshot and nobody else hears of it."""
        with (
            events.subscribe() as subscriber,
            trainers_replaced(fake_trainer("ai_toolkit"), service=self.service),
        ):
            snapshot = await asyncio.to_thread(self.service.read_jobs)

            self.assertEqual(await subscriber.next_event(1.0), snapshot)

    async def test_a_fresh_snapshot_is_served_without_asking_again(self) -> None:
        trainer = fake_trainer("ai_toolkit")
        with trainers_replaced(trainer, service=self.service):
            first = self.service.read_jobs()
            second = self.service.read_jobs()

        self.assertEqual(trainer.fetch_active_jobs.call_count, 1)
        self.assertIs(second, first)

    async def test_a_stale_snapshot_is_read_again(self) -> None:
        trainer = fake_trainer("ai_toolkit")
        with (
            trainers_replaced(trainer, service=self.service),
            patch("dataforge.modules.training.feed.POLL_INTERVAL_SECONDS", 0),
        ):
            self.service.read_jobs()
            self.service.read_jobs()

        self.assertEqual(trainer.fetch_active_jobs.call_count, 2)


if __name__ == "__main__":
    unittest.main()

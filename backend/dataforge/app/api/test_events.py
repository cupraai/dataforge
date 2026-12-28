from __future__ import annotations

import asyncio
import json
import unittest
from functools import partial
from time import monotonic
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client, context
from dataforge.app.api.events import stream_events as _stream_events
from dataforge.app.wire import RunProgressEvent
from dataforge.engine.notifications_store import (
    delete_all_notifications,
)
from dataforge.engine.notifications_store import (
    init_notifications_table as _init_notifications_table,
)
from dataforge.engine.notifications_store import (
    list_notifications as _list_notifications,
)
from testing_fixtures import (
    TempMediaFolder,
    reset_job_manager,
    stub_served_model,
    write_media,
    write_sysprompt,
    write_txt_caption,
)

events = context.events
init_notifications_table = partial(_init_notifications_table, context.db)
list_notifications = partial(_list_notifications, context.db)


def clear_notifications_for_tests() -> None:
    delete_all_notifications(context.db)


def stream_events(*args, **kwargs):
    return _stream_events(context, *args, **kwargs)


CAPTION = (
    "A red car is parked on a gravel driveway beside a low stone wall, with a row of "
    "birch trees behind it and a wooden gate standing open at the far end. Late "
    "afternoon light rakes across the gravel and throws long shadows toward the "
    "camera, and a bicycle leans against the wall on the left."
)


async def _await_terminal_job_event(subscriber, job_id: str, timeout: float = 10.0):
    deadline = monotonic() + timeout

    while monotonic() < deadline:
        event = await subscriber.next_event(1.0)
        if event is None or event.get("type") != "run_progress" or event.get("kind") != "job":
            continue

        RunProgressEvent.model_validate(event)
        job = event["job"]
        if job["id"] == job_id and job["status"] not in {"queued", "running"}:
            return job

    return None


async def _await_notification_event(subscriber, timeout: float = 10.0):
    deadline = monotonic() + timeout

    while monotonic() < deadline:
        event = await subscriber.next_event(1.0)
        if event is not None and event.get("type") == "notification":
            return event["notification"]

    return None


def setUpModule() -> None:
    stub_served_model()


class JobEventTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        reset_job_manager()
        events.clear_subscribers_for_tests()

    async def test_a_job_pushes_its_progress_without_being_polled(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            write_txt_caption(write_media(root, "photo.png"), "Draft.")

            with (
                events.subscribe() as subscriber,
                patch(
                    "dataforge.modules.captions.operations.auto_caption.complete_caption",
                    return_value=CAPTION,
                ),
            ):
                started = await asyncio.to_thread(
                    client.post,
                    f"/api/operations/auto_caption/start?path={quote(str(root))}",
                    json={},
                )
                job_id = started.json()["id"]

                job = await _await_terminal_job_event(subscriber, job_id)

            self.assertIsNotNone(job)
            self.assertEqual(job["status"], "completed")
            self.assertEqual(job["processed"], 1)
            # Results ride their own endpoint.
            self.assertNotIn("results", job)


class JobNotificationEventTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        reset_job_manager()
        events.clear_subscribers_for_tests()
        init_notifications_table()
        clear_notifications_for_tests()

    async def test_a_finished_job_pushes_its_outcome_to_every_tab(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe the scene.")
            write_txt_caption(write_media(root, "photo.png"), "Draft.")

            with (
                events.subscribe() as subscriber,
                patch(
                    "dataforge.modules.captions.operations.auto_caption.complete_caption",
                    return_value=CAPTION,
                ),
            ):
                await asyncio.to_thread(
                    client.post,
                    f"/api/operations/auto_caption/start?path={quote(str(root))}",
                    json={},
                )

                notification = await _await_notification_event(subscriber)

        self.assertIsNotNone(notification)
        assert notification is not None
        self.assertEqual(notification["source"], "job")
        self.assertEqual(notification["variant"], "success")
        self.assertIn("Auto-caption completed in", notification["message"])
        self.assertEqual(len(list_notifications()), 1)


class EventStreamTests(unittest.IsolatedAsyncioTestCase):
    """A test client would hang on the infinite stream."""

    async def asyncSetUp(self) -> None:
        events.clear_subscribers_for_tests()

    async def test_stream_announces_itself_then_carries_events(self) -> None:
        response = await stream_events()
        self.assertTrue(response.media_type.startswith("text/event-stream"))
        self.assertEqual(response.headers["cache-control"], "no-store")

        frames = response.body_iterator
        self.addCleanup(lambda: asyncio.ensure_future(frames.aclose()))

        # So a client knows the stream is live.
        self.assertEqual(await anext(frames), ": connected\n\n")

        sample = {
            "type": "run_progress",
            "kind": "job",
            "id": "job-1",
            "operation": "auto_caption",
            "revision": 1,
            "status": "running",
            "folder": "",
            "job": {
                "id": "job-1",
                "folder": "",
                "folder_name": "",
                "job_type": "auto_caption",
                "status": "running",
                "total": 1,
                "processed": 0,
                "created_at": "2026-01-01T00:00:00Z",
                "revision": 1,
            },
        }
        RunProgressEvent.model_validate(sample)
        events.publish(sample)
        frame = await anext(frames)
        self.assertEqual(json.loads(frame.removeprefix("data: ")), sample)

    async def test_an_idle_stream_sends_a_heartbeat_instead_of_closing(self) -> None:
        with patch("dataforge.app.api.events.HEARTBEAT_SECONDS", 0.01):
            response = await stream_events()
            frames = response.body_iterator
            self.addCleanup(lambda: asyncio.ensure_future(frames.aclose()))

            self.assertEqual(await anext(frames), ": connected\n\n")
            # Comments never reach ``onmessage``.
            frame = await anext(frames)
            self.assertEqual(json.loads(frame.removeprefix("data: ")), {"type": "heartbeat"})

    async def test_the_stream_ends_when_the_server_closes_streams(self) -> None:
        self.addCleanup(events.clear_subscribers_for_tests)
        frames = (await stream_events()).body_iterator
        self.assertEqual(await anext(frames), ": connected\n\n")

        events.close_streams()
        with self.assertRaises(StopAsyncIteration):
            await asyncio.wait_for(anext(frames), 1.0)

    async def test_folder_events_only_reach_the_tab_that_asked_for_that_folder(self) -> None:
        response = await stream_events(tab="tab-a")
        frames = response.body_iterator
        self.addCleanup(lambda: asyncio.ensure_future(frames.aclose()))
        self.assertEqual(await anext(frames), ": connected\n\n")

        events.publish_to_tabs(["tab-b"], {"type": "folder", "path": "C:\\Other"})
        events.publish_to_tabs(["tab-a"], {"type": "folder", "path": "C:\\Photos"})

        # The other tab's event was never queued.
        frame = await anext(frames)
        self.assertEqual(
            json.loads(frame.removeprefix("data: ")),
            {"type": "folder", "path": "C:\\Photos"},
        )


if __name__ == "__main__":
    unittest.main()

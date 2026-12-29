from __future__ import annotations

import json
import threading
import time
import unittest
from contextlib import suppress
from unittest.mock import patch

from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect
from websockets.sync.server import ServerConnection, serve

from dataforge.platform.comfy.progress import (
    StepMeter,
    StepProgress,
    StepSession,
    step_progress,
    watch_step_progress,
)
from dataforge.platform.comfy.sampling_plan import SamplingPass, SamplingPlan
from testing_fixtures import get_test_context


class StepMeterTests(unittest.TestCase):
    def test_measures_pace_from_first_step_and_always_emits_key_transitions(self) -> None:
        meter = StepMeter(min_interval=0.5)

        first = meter.record(1, 20, now=100.0, now_utc="2026-01-01T00:00:01Z")
        assert first is not None
        self.assertEqual(first, StepProgress(1, 20, None, "2026-01-01T00:00:01Z", None, None))

        # Even inside min_interval, the first step that establishes pace emits immediately.
        second = meter.record(2, 20, now=100.2, now_utc="2026-01-01T00:00:01.2Z")
        assert second is not None
        self.assertEqual(second.step, 2)
        self.assertEqual(second.seconds_per_step, 0.2)
        self.assertAlmostEqual(second.remaining_seconds or 0.0, 3.6, places=4)
        self.assertAlmostEqual(second.item_seconds or 0.0, 4.0, places=4)

        # Intermediate bursts within min_interval are thinned.
        self.assertIsNone(meter.record(3, 20, now=100.4))
        self.assertIsNone(meter.record(3, 20, now=101.0))

        # After min_interval, the next step reports cumulative average pace.
        fourth = meter.record(4, 20, now=100.8, now_utc="2026-01-01T00:00:01.8Z")
        assert fourth is not None
        self.assertEqual(fourth.step, 4)
        self.assertAlmostEqual(fourth.seconds_per_step or 0.0, 0.8 / 3, places=4)

        # The final step always emits, even within min_interval.
        final = meter.record(20, 20, now=100.9, now_utc="2026-01-01T00:00:01.9Z")
        assert final is not None
        self.assertEqual((final.step, final.steps), (20, 20))
        self.assertEqual(final.remaining_seconds, 0.0)

    def test_two_pass_same_speed_stays_cumulative_without_resetting(self) -> None:
        plan = SamplingPlan(
            passes=(SamplingPass("3", 10), SamplingPass("5", 10)),
            prompt_nodes=frozenset({"1", "3", "4", "5", "6"}),
        )
        meter = StepMeter(min_interval=0.0, plan=plan)

        p1_s1 = meter.record(1, 10, node="3", now=10.0)
        assert p1_s1 is not None
        self.assertEqual((p1_s1.step, p1_s1.steps, p1_s1.seconds_per_step), (1, 20, None))

        p1_s2 = meter.record(2, 10, node="3", now=12.0)
        assert p1_s2 is not None
        self.assertEqual((p1_s2.step, p1_s2.steps), (2, 20))
        self.assertEqual(p1_s2.seconds_per_step, 2.0)
        self.assertEqual(p1_s2.remaining_seconds, 36.0)
        self.assertEqual(p1_s2.item_seconds, 40.0)

        p1_end = meter.record(10, 10, node="3", now=28.0)
        assert p1_end is not None
        self.assertEqual((p1_end.step, p1_end.steps), (10, 20))
        self.assertEqual(p1_end.remaining_seconds, 20.0)

        # Non-sampler progress nodes between passes (e.g. ImageUpscaleWithModel) are ignored.
        self.assertIsNone(meter.record(1, 4, node="4", now=29.0))

        # Pass 2 continues cumulatively and carries Pass 1's pace on step 1 instead of flashing None.
        p2_s1 = meter.record(1, 10, node="5", now=32.0)
        assert p2_s1 is not None
        self.assertEqual((p2_s1.step, p2_s1.steps), (11, 20))
        self.assertEqual(p2_s1.seconds_per_step, 2.0)
        self.assertEqual(p2_s1.remaining_seconds, 18.0)

        p2_end = meter.record(10, 10, node="5", now=50.0)
        assert p2_end is not None
        self.assertEqual((p2_end.step, p2_end.steps), (20, 20))
        self.assertEqual(p2_end.remaining_seconds, 0.0)

    def test_two_pass_different_speeds_uses_pass_paces_and_remembers_across_items(self) -> None:
        plan = SamplingPlan(
            passes=(SamplingPass("3", 20), SamplingPass("5", 10)),
            prompt_nodes=frozenset({"3", "5"}),
        )
        session = StepSession()

        # Item 1: Pass 1 = 20 steps @ 0.5s (10s), Pass 2 = 10 steps @ 3.0s (30s) -> total 40s.
        item1 = StepMeter(min_interval=0.25, plan=plan, session=session)
        item1.record(1, 20, node="3", now=0.0)
        item1.record(20, 20, node="3", now=9.5)

        p2_s1 = item1.record(1, 10, node="5", now=12.0)
        assert p2_s1 is not None
        self.assertEqual((p2_s1.step, p2_s1.steps, p2_s1.seconds_per_step), (21, 30, 0.5))

        # Even if Pass 2's step 2 arrives inside min_interval, first live pace emits immediately.
        p2_s2 = item1.record(2, 10, node="5", now=15.0)
        assert p2_s2 is not None
        self.assertEqual((p2_s2.step, p2_s2.steps), (22, 30))
        self.assertEqual(p2_s2.seconds_per_step, 3.0)
        self.assertEqual(p2_s2.remaining_seconds, 24.0)
        self.assertEqual(p2_s2.item_seconds, 40.0)

        item1.record(10, 10, node="5", now=39.0)
        item1.finish()

        # Item 2 knows BOTH passes' paces from StepSession on the very first step.
        item2 = StepMeter(min_interval=0.25, plan=plan, session=session)
        item2_s1 = item2.record(1, 20, node="3", now=100.0)
        assert item2_s1 is not None
        self.assertEqual((item2_s1.step, item2_s1.steps), (1, 30))
        self.assertEqual(item2_s1.seconds_per_step, 0.5)
        self.assertEqual(item2_s1.remaining_seconds, 39.5)
        self.assertEqual(item2_s1.item_seconds, 40.0)

        item2.record(20, 20, node="3", now=109.5)
        item2_p2_s1 = item2.record(1, 10, node="5", now=112.0)
        assert item2_p2_s1 is not None
        self.assertEqual((item2_p2_s1.step, item2_p2_s1.steps), (21, 30))
        self.assertEqual(item2_p2_s1.seconds_per_step, 3.0)
        self.assertEqual(item2_p2_s1.remaining_seconds, 27.0)
        self.assertEqual(item2_p2_s1.item_seconds, 40.0)

    def test_repeated_detailer_loops_expand_monotonically_without_resetting(self) -> None:
        plan = SamplingPlan(
            passes=(SamplingPass("3", 40), SamplingPass("8", 40)),
            prompt_nodes=frozenset({"3", "8"}),
        )
        meter = StepMeter(min_interval=0.0, plan=plan)
        meter.record(1, 40, node="3", now=0.0)
        meter.record(40, 40, node="3", now=39.0)
        meter.record(1, 40, node="8", now=40.0)
        face1_end = meter.record(40, 40, node="8", now=49.75)
        assert face1_end is not None
        self.assertEqual((face1_end.step, face1_end.steps), (80, 80))

        # A second detected face restarts node "8" at step 1; cumulative count grows to 81 of 120.
        face2_start = meter.record(1, 40, node="8", now=50.0)
        assert face2_start is not None
        self.assertEqual((face2_start.step, face2_start.steps), (81, 120))
        self.assertEqual(face2_start.seconds_per_step, 0.25)

    def test_split_sigmas_denoise_reconciles_sibling_and_unknown_pass_waits_for_eta(self) -> None:
        split_plan = SamplingPlan(
            passes=(
                SamplingPass("4", 12, split_group=("2", 20)),
                SamplingPass("5", 8, split_group=("2", 20)),
            ),
            prompt_nodes=frozenset({"4", "5"}),
        )
        meter = StepMeter(min_interval=0.0, plan=split_plan)
        # Runtime sigma split actually allocated 14 steps to pass 1, leaving 6 for pass 2.
        update = meter.record(1, 14, node="4", now=0.0)
        assert update is not None
        self.assertEqual((update.step, update.steps), (1, 20))

        unknown_plan = SamplingPlan(
            passes=(SamplingPass("4", 10), SamplingPass("5", None)),
            prompt_nodes=frozenset({"4", "5"}),
        )
        session = StepSession()
        item1 = StepMeter(min_interval=0.0, plan=unknown_plan, session=session)
        item1.record(1, 10, node="4", now=0.0)
        s2 = item1.record(2, 10, node="4", now=1.0)
        assert s2 is not None
        # Total reserves placeholder steps so pass 1 never hits 100%, while ETA stays honest None.
        self.assertGreater(s2.steps, 10)
        self.assertIsNone(s2.remaining_seconds)
        self.assertIsNone(s2.seconds_per_step)
        item1.record(10, 10, node="4", now=9.0)
        p2 = item1.record(1, 6, node="5", now=10.0)
        assert p2 is not None
        self.assertEqual((p2.step, p2.steps), (11, 16))
        self.assertEqual(p2.remaining_seconds, 5.0)
        item1.record(6, 6, node="5", now=15.0)
        item1.finish()

        # Item 2 has learned node "5"'s 6 steps from Item 1.
        item2 = StepMeter(min_interval=0.0, plan=unknown_plan, session=session)
        item2_s1 = item2.record(1, 10, node="4", now=20.0)
        assert item2_s1 is not None
        self.assertEqual((item2_s1.step, item2_s1.steps), (1, 16))
        self.assertEqual(item2_s1.remaining_seconds, 15.0)

    def test_clamps_out_of_range_steps_and_measures_from_zero(self) -> None:
        meter = StepMeter(min_interval=0.0)
        zero = meter.record(0, 4, now=1.0)
        assert zero is not None
        self.assertEqual((zero.step, zero.seconds_per_step), (0, None))

        one = meter.record(1, 4, now=2.5)
        assert one is not None
        self.assertEqual(one.seconds_per_step, 1.5)

        over = meter.record(6, 4, now=7.0)
        assert over is not None
        self.assertEqual((over.step, over.steps), (4, 4))


class StepProgressTests(unittest.TestCase):
    def test_steps_are_reported_until_the_block_ends(self) -> None:
        paths: list[str] = []

        def comfy(connection: ServerConnection) -> None:
            request = connection.request
            paths.append(request.path if request else "")
            connection.send(json.dumps({"type": "status", "data": {"exec_info": {}}}))
            connection.send(b"a preview image")
            for step in (1, 2):
                connection.send(
                    json.dumps({"type": "progress", "data": {"value": step, "max": 20}})
                )
            with suppress(ConnectionClosed):
                connection.recv()

        steps: list[tuple[int, int]] = []
        both = threading.Event()

        def on_step(step: int, total: int) -> None:
            steps.append((step, total))
            if len(steps) == 2:
                both.set()

        with serve(comfy, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            port = server.socket.getsockname()[1]
            settings = get_test_context().settings.effective()
            with (
                patch("dataforge.platform.comfy.progress.connect", connect),
                patch(
                    "dataforge.platform.comfy.progress.get_comfy_base_url",
                    return_value=f"http://127.0.0.1:{port}",
                ),
                step_progress("tab one", on_step, settings=settings),
            ):
                self.assertTrue(both.wait(5))
            server.shutdown()

        self.assertEqual(steps, [(1, 20), (2, 20)])
        self.assertEqual(paths, ["/ws?clientId=tab%20one"])

    def test_watch_step_progress_uses_executing_and_cached_messages_for_multipass(self) -> None:
        plan = SamplingPlan(
            passes=(
                SamplingPass("1", 10),
                SamplingPass("52:32", 4),
                SamplingPass("52:38", 4),
            ),
            prompt_nodes=frozenset({"1", "52:32", "52:38", "9"}),
        )

        def comfy(connection: ServerConnection) -> None:
            # Node "1" is cached so only 4 + 4 = 8 steps will execute.
            connection.send(json.dumps({"type": "execution_cached", "data": {"nodes": ["1"]}}))
            connection.send(
                json.dumps({"type": "executing", "data": {"node": "52:32", "display_node": "52"}})
            )
            # Progress omits node (older ComfyUI) or uses subgraph display_node ("52").
            connection.send(json.dumps({"type": "progress", "data": {"value": 1, "max": 4}}))
            time.sleep(0.02)
            connection.send(
                json.dumps({"type": "progress", "data": {"value": 4, "max": 4, "node": "52"}})
            )
            # Non-sampler node "9" emits progress and must be ignored.
            connection.send(json.dumps({"type": "executing", "data": {"node": "9"}}))
            connection.send(
                json.dumps({"type": "progress", "data": {"value": 1, "max": 2, "node": "9"}})
            )
            connection.send(json.dumps({"type": "executing", "data": {"node": "52:38"}}))
            connection.send(
                json.dumps({"type": "progress", "data": {"value": 1, "max": 4, "node": "52:38"}})
            )
            time.sleep(0.02)
            connection.send(
                json.dumps({"type": "progress", "data": {"value": 4, "max": 4, "node": "52:38"}})
            )
            with suppress(ConnectionClosed):
                connection.recv()

        updates: list[StepProgress] = []
        done = threading.Event()

        def on_update(update: StepProgress) -> None:
            updates.append(update)
            if update.step == 8 and update.steps == 8:
                done.set()

        with serve(comfy, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            port = server.socket.getsockname()[1]
            settings = get_test_context().settings.effective()
            with (
                patch("dataforge.platform.comfy.progress.connect", connect),
                patch(
                    "dataforge.platform.comfy.progress.get_comfy_base_url",
                    return_value=f"http://127.0.0.1:{port}",
                ),
                watch_step_progress("multi-1", on_update, settings=settings, plan=plan),
            ):
                self.assertTrue(done.wait(5))
            server.shutdown()

        self.assertEqual([(u.step, u.steps) for u in updates], [(1, 8), (4, 8), (5, 8), (8, 8)])
        self.assertIsNone(updates[0].seconds_per_step)
        self.assertIsNotNone(updates[1].seconds_per_step)
        self.assertIsNotNone(updates[2].seconds_per_step)
        self.assertEqual(updates[3].remaining_seconds, 0.0)

    def test_step_progress_reports_cumulative_steps_for_studio_multipass(self) -> None:
        plan = SamplingPlan(
            passes=(SamplingPass("3", 4), SamplingPass("5", 6)),
            prompt_nodes=frozenset({"3", "5"}),
        )

        def comfy(connection: ServerConnection) -> None:
            connection.send(
                json.dumps({"type": "progress", "data": {"value": 2, "max": 4, "node": "3"}})
            )
            connection.send(
                json.dumps({"type": "progress", "data": {"value": 3, "max": 6, "node": "5"}})
            )
            with suppress(ConnectionClosed):
                connection.recv()

        seen: list[tuple[int, int]] = []
        done = threading.Event()

        def on_step(step: int, total: int) -> None:
            seen.append((step, total))
            if len(seen) == 2:
                done.set()

        with serve(comfy, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            port = server.socket.getsockname()[1]
            settings = get_test_context().settings.effective()
            with (
                patch("dataforge.platform.comfy.progress.connect", connect),
                patch(
                    "dataforge.platform.comfy.progress.get_comfy_base_url",
                    return_value=f"http://127.0.0.1:{port}",
                ),
                step_progress("studio-1", on_step, settings=settings, plan=plan),
            ):
                self.assertTrue(done.wait(5))
            server.shutdown()

        self.assertEqual(seen, [(2, 10), (7, 10)])

    def test_the_block_runs_without_a_connection(self) -> None:
        ran = False
        settings = get_test_context().settings.effective()
        with step_progress("tab", lambda *_step: self.fail("no steps"), settings=settings):
            ran = True
        self.assertTrue(ran)

    def test_waits_for_websocket_connection_and_closes_promptly_on_exit(self) -> None:
        connected = threading.Event()
        closed = threading.Event()
        handshake_done = threading.Event()

        def tracked_connect(*args, **kwargs):
            socket = connect(*args, **kwargs)
            handshake_done.set()
            return socket

        def comfy(connection: ServerConnection) -> None:
            connected.set()
            try:
                with suppress(ConnectionClosed):
                    connection.recv()
            finally:
                closed.set()

        with serve(comfy, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            port = server.socket.getsockname()[1]
            settings = get_test_context().settings.effective()
            with (
                patch("dataforge.platform.comfy.progress.connect", tracked_connect),
                patch(
                    "dataforge.platform.comfy.progress.get_comfy_base_url",
                    return_value=f"http://127.0.0.1:{port}",
                ),
                watch_step_progress("prompt-2", lambda _u: None, settings=settings),
            ):
                # Socket must already be connected before submit_prompt executes inside the block.
                self.assertTrue(handshake_done.is_set())
                self.assertTrue(connected.wait(0.5))
            # Exiting the block closes the socket immediately instead of waiting out _POLL_SECONDS.
            self.assertTrue(closed.wait(0.25))
            server.shutdown()


if __name__ == "__main__":
    unittest.main()

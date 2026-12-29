from __future__ import annotations

import asyncio
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress

from dataforge.app.service_status import ServiceStatusCache, same_endpoint
from dataforge.app.wire import ServiceStatusEvent
from dataforge.platform.events import EventHub
from dataforge.platform.model_server.served_model import ServedModel
from dataforge.platform.revisions import RevisionCounter
from dataforge.platform.settings import EffectiveSettings


def _settings(**overrides: object) -> EffectiveSettings:
    return EffectiveSettings().model_copy(update=overrides)


class _FakeSettingsStore:
    def __init__(self, current: EffectiveSettings) -> None:
        self.current = current

    def effective(self) -> EffectiveSettings:
        return self.current


class ServiceStatusCacheTests(unittest.TestCase):
    def test_unconfigured_returns_immediately_without_probing(self) -> None:
        calls: list[str] = []
        cache = ServiceStatusCache(
            vision_probe=lambda _s: (calls.append("vision"), ServedModel("m"))[1],
            comfy_probe=lambda _s: calls.append("comfy") or True,
        )
        eff = _settings(vision_base_url="", comfy_base_url="   ")

        self.assertEqual(cache.status("vision", eff), "unconfigured")
        self.assertEqual(cache.status("comfy", eff), "unconfigured")
        self.assertEqual(calls, [])

    def test_cold_probe_never_blocks_and_caches_result_once_settled(self) -> None:
        started = threading.Event()
        release = threading.Event()
        calls = 0

        def slow_offline_probe(_s: EffectiveSettings) -> ServedModel:
            nonlocal calls
            calls += 1
            started.set()
            release.wait(timeout=5.0)
            return ServedModel(problem="The server did not answer", reachable=False, loaded=False)

        now = [100.0]
        cache = ServiceStatusCache(vision_probe=slow_offline_probe, clock=lambda: now[0])
        eff = _settings(vision_base_url="http://127.0.0.1:1234/v1", vision_model="qwen")

        t0 = time.perf_counter()
        first = cache.status("vision", eff)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(first, "checking")
        self.assertLess(elapsed_ms, 50.0)
        self.assertTrue(started.wait(timeout=2.0))
        # Repeated calls while the probe is still running reuse the same background check.
        self.assertEqual(cache.status("vision", eff), "checking")
        self.assertEqual(calls, 1)

        release.set()
        self.assertTrue(cache.wait("vision", timeout=2.0))

        self.assertEqual(cache.status("vision", eff), "offline")
        self.assertEqual(calls, 1)

    def test_ttl_expiry_uses_stale_while_revalidate_and_shorter_offline_ttl(self) -> None:
        now = [10.0]
        answers = iter([False, True])
        started = threading.Event()
        release = threading.Event()
        calls = 0

        def probe(_s: EffectiveSettings) -> bool:
            nonlocal calls
            calls += 1
            if calls == 2:
                started.set()
                release.wait(timeout=5.0)
            return next(answers)

        cache = ServiceStatusCache(
            comfy_probe=probe,
            clock=lambda: now[0],
            ready_ttl_seconds=15.0,
            offline_ttl_seconds=5.0,
        )
        eff = _settings(comfy_base_url="http://127.0.0.1:8188")

        self.assertEqual(cache.refresh("comfy", eff), "offline")
        self.assertEqual(calls, 1)

        # Within offline TTL: returns cached value without launching a probe.
        now[0] = 14.0
        self.assertEqual(cache.status("comfy", eff), "offline")
        self.assertEqual(calls, 1)

        # Past offline TTL: returns stale value immediately and refreshes off-thread.
        now[0] = 16.0
        self.assertEqual(cache.status("comfy", eff), "offline")
        self.assertTrue(started.wait(timeout=2.0))
        release.set()
        self.assertTrue(cache.wait("comfy", timeout=2.0))

        self.assertEqual(cache.status("comfy", eff), "ready")
        self.assertEqual(calls, 2)

        # Within ready TTL (15 s): no extra probe.
        now[0] = 28.0
        self.assertEqual(cache.status("comfy", eff), "ready")
        self.assertEqual(calls, 2)

    def test_record_and_invalidate_supersede_older_in_flight_probes(self) -> None:
        started = threading.Event()
        release = threading.Event()

        def stale_probe(_s: EffectiveSettings) -> ServedModel:
            started.set()
            release.wait(timeout=5.0)
            return ServedModel(problem="The server did not answer", reachable=False, loaded=False)

        cache = ServiceStatusCache(vision_probe=stale_probe)
        eff = _settings(vision_base_url="http://127.0.0.1:1234/v1", vision_model="qwen")

        self.assertEqual(cache.status("vision", eff), "checking")
        self.assertTrue(started.wait(timeout=2.0))

        # An explicit probe succeeds while the background probe is still running.
        self.assertEqual(cache.record("vision", eff, reachable=True), "ready")
        release.set()
        self.assertTrue(cache.wait("vision", timeout=2.0))

        # The older probe's False result must not overwrite the newer explicit record.
        self.assertEqual(cache.status("vision", eff), "ready")

        # Changing config key immediately drops the stale entry.
        changed = _settings(vision_base_url="http://127.0.0.1:1234/v1", vision_model="other")
        self.assertEqual(cache.status("vision", changed), "checking")
        cache.invalidate("vision")
        self.assertTrue(cache.wait("vision", timeout=2.0))

    def test_read_vision_and_comfy_cache_and_deduplicate_concurrent_probes(self) -> None:
        now = [50.0]
        started = threading.Event()
        release = threading.Event()
        vision_calls = 0
        comfy_calls = 0

        def slow_vision(_s: EffectiveSettings) -> ServedModel:
            nonlocal vision_calls
            vision_calls += 1
            started.set()
            release.wait(timeout=5.0)
            return ServedModel(model="Qwen4.gguf", thinking=("off", "on"), reachable=True)

        def count_comfy(_s: EffectiveSettings) -> bool:
            nonlocal comfy_calls
            comfy_calls += 1
            return True

        cache = ServiceStatusCache(
            vision_probe=slow_vision,
            comfy_probe=count_comfy,
            clock=lambda: now[0],
            read_freshness_seconds=4.0,
        )
        eff = _settings(
            vision_base_url="http://127.0.0.1:8888/v1",
            vision_model="qwen",
            comfy_base_url="http://127.0.0.1:9000",
        )

        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(cache.read_vision, eff)
            self.assertTrue(started.wait(timeout=2.0))
            second = pool.submit(cache.read_vision, eff)
            time.sleep(0.05)
            release.set()
            info_a = first.result(timeout=2.0)
            info_b = second.result(timeout=2.0)

        self.assertEqual(vision_calls, 1)
        self.assertEqual(info_a, info_b)
        self.assertEqual(info_a.served_model, "Qwen4.gguf")
        self.assertTrue(info_a.loaded)

        # Within freshness window: serves directly from cache.
        now[0] = 52.0
        self.assertEqual(cache.read_vision(eff), info_a)
        self.assertEqual(vision_calls, 1)

        # Same caching for ComfyUI.
        self.assertTrue(cache.read_comfy(eff).available)
        self.assertTrue(cache.read_comfy(eff).available)
        self.assertEqual(comfy_calls, 1)

        # Past freshness window: probes again.
        now[0] = 57.0
        self.assertTrue(cache.read_comfy(eff).available)
        self.assertEqual(comfy_calls, 2)

    def test_probe_exception_records_offline_without_crashing(self) -> None:
        def exploding(_s: EffectiveSettings) -> bool:
            raise RuntimeError("boom")

        cache = ServiceStatusCache(comfy_probe=exploding)
        eff = _settings(comfy_base_url="http://127.0.0.1:8188")

        self.assertEqual(cache.status("comfy", eff), "checking")
        self.assertTrue(cache.wait("comfy", timeout=2.0))
        self.assertEqual(cache.status("comfy", eff), "offline")
        self.assertEqual(cache.refresh("comfy", eff), "offline")

    def test_same_endpoint_matches_origin_and_normalized_path(self) -> None:
        self.assertTrue(same_endpoint("http://127.0.0.1:1234/v1/", "http://127.0.0.1:1234/v1"))
        self.assertFalse(same_endpoint("http://127.0.0.1:1234/v2", "http://127.0.0.1:1234/v1"))
        self.assertFalse(same_endpoint("http://127.0.0.1:9999/v1", "http://127.0.0.1:1234/v1"))
        self.assertFalse(same_endpoint("", "http://127.0.0.1:1234/v1"))
        self.assertFalse(same_endpoint("not-a-url", "http://127.0.0.1:1234/v1"))


class ServiceStatusFeedTests(unittest.IsolatedAsyncioTestCase):
    async def test_feed_polls_while_subscribed_pushes_changes_only_and_wakes_on_invalidate(
        self,
    ) -> None:
        hub = EventHub()
        revisions = RevisionCounter()
        eff = _settings(
            vision_base_url="http://127.0.0.1:8888/v1",
            vision_model="qwen38",
            comfy_base_url="http://127.0.0.1:9000",
        )
        store = _FakeSettingsStore(eff)
        vision_state = [
            ServedModel(problem="The server did not answer", reachable=False, loaded=False)
        ]
        comfy_state = [False]
        vision_calls = 0

        def probe_vision(_s: EffectiveSettings) -> ServedModel:
            nonlocal vision_calls
            vision_calls += 1
            return vision_state[0]

        cache = ServiceStatusCache(
            settings=store,  # type: ignore[arg-type]
            events=hub,
            revisions=revisions,
            vision_probe=probe_vision,
            comfy_probe=lambda _s: comfy_state[0],
            poll_interval_seconds=60.0,
            idle_interval_seconds=0.05,
        )

        feed_task = asyncio.create_task(cache.run_feed())
        try:
            # No subscribers yet -> zero probes.
            await asyncio.sleep(0.1)
            self.assertEqual(vision_calls, 0)

            with hub.subscribe("tab-1") as sub:
                first_events: list[ServiceStatusEvent] = []
                while len(first_events) < 2:
                    raw = await sub.next_event(2.0)
                    if raw is None:
                        break
                    ev = ServiceStatusEvent.model_validate(raw)
                    first_events.append(ev)
                    if ev.vision is not None and ev.comfy is not None:
                        break

                latest = first_events[-1]
                assert latest.vision is not None and latest.comfy is not None
                self.assertFalse(latest.vision.reachable)
                self.assertFalse(latest.vision.loaded)
                self.assertFalse(latest.comfy.available)

                # Unchanged refresh pushes nothing.
                cache.poll_service("vision", eff)
                cache.poll_service("comfy", eff)
                self.assertIsNone(await sub.next_event(0.1))

                # Flip both services and wake immediately via invalidate().
                vision_state[0] = ServedModel(model="Qwen4-35B.gguf", thinking=("off", "low"))
                comfy_state[0] = True
                cache.invalidate()

                updated: ServiceStatusEvent | None = None
                for _ in range(4):
                    raw = await sub.next_event(2.0)
                    if raw is None:
                        break
                    ev = ServiceStatusEvent.model_validate(raw)
                    if (
                        ev.vision is not None
                        and ev.vision.reachable
                        and ev.comfy is not None
                        and ev.comfy.available
                    ):
                        updated = ev
                        break

                self.assertIsNotNone(updated)
                assert (
                    updated is not None and updated.vision is not None and updated.comfy is not None
                )
                self.assertEqual(updated.vision.served_model, "Qwen4-35B.gguf")
                self.assertTrue(updated.vision.loaded)
                self.assertTrue(updated.comfy.available)
                self.assertGreater(updated.revision, latest.revision)
        finally:
            feed_task.cancel()
            with suppress(asyncio.CancelledError):
                await feed_task


if __name__ == "__main__":
    unittest.main()

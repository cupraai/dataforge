from __future__ import annotations

import threading
import time
import unittest

from dataforge.app.service_status import ServiceStatusCache, same_endpoint
from dataforge.platform.settings import EffectiveSettings


def _settings(**overrides: object) -> EffectiveSettings:
    return EffectiveSettings().model_copy(update=overrides)


class ServiceStatusCacheTests(unittest.TestCase):
    def test_unconfigured_returns_immediately_without_probing(self) -> None:
        calls: list[str] = []
        cache = ServiceStatusCache(
            vision_probe=lambda _s: calls.append("vision") or True,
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

        def slow_offline_probe(_s: EffectiveSettings) -> bool:
            nonlocal calls
            calls += 1
            started.set()
            release.wait(timeout=5.0)
            return False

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

        def stale_probe(_s: EffectiveSettings) -> bool:
            started.set()
            release.wait(timeout=5.0)
            return False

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


if __name__ == "__main__":
    unittest.main()

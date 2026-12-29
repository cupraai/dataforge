from __future__ import annotations

import asyncio
import json
import os
import unittest
from unittest.mock import patch

import httpx

from dataforge.app.api._test_client import client, context
from dataforge.app.wire import ServiceProbeResponse, ServiceStatusEvent
from testing_fixtures import CacheFolderTestCase, forget_saved_settings

effective_settings = context.settings.effective


class AppSettingsEndpointTests(unittest.TestCase):
    def tearDown(self) -> None:
        forget_saved_settings()

    def test_reads_every_setting_with_its_source(self) -> None:
        with patch.dict(os.environ, {"COMFY_BASE_URL": "http://gpu-box:8188"}):
            body = client.get("/api/settings").json()

        self.assertEqual(body["comfy_base_url"]["source"], "env")
        self.assertEqual(body["ai_toolkit_base_url"]["value"], "http://127.0.0.1:8675")
        self.assertNotIn("database_path", body)

    def test_saves_and_resets_a_setting(self) -> None:
        saved = client.put("/api/settings", json={"vision_model": "model-b"})

        self.assertEqual(saved.status_code, 200)
        self.assertEqual(
            saved.json()["vision_model"],
            {
                "value": "model-b",
                "source": "saved",
                "fallback": "Qwen/Qwen4-35B-A3B",
                "fallback_source": "default",
            },
        )

        reset = client.put("/api/settings", json={"reset": ["vision_model"]})

        self.assertEqual(reset.json()["vision_model"]["source"], "default")

    def test_whole_number_settings_stay_whole_on_the_wire(self) -> None:
        body = client.put("/api/settings", json={"draft_caption_threshold": 300}).json()

        self.assertEqual(json.dumps(body["draft_caption_threshold"]["value"]), "300")
        self.assertEqual(json.dumps(body["thumbnail_cache_max_mb"]["fallback"]), "2048")
        self.assertEqual(json.dumps(body["thinking_top_p"]["value"]), "0.95")

    def test_number_settings_carry_the_range_they_accept(self) -> None:
        body = client.get("/api/settings").json()

        self.assertEqual(body["thinking_temperature"]["minimum"], 0)
        self.assertEqual(body["thinking_temperature"]["maximum"], 2)
        self.assertEqual(body["instruct_top_p"]["minimum"], 0.01)
        self.assertEqual(body["vision_max_tokens"]["maximum"], 1_000_000)
        self.assertNotIn("minimum", body["vision_model"])

    def test_an_unusable_value_is_refused_with_a_readable_reason(self) -> None:
        response = client.put("/api/settings", json={"comfy_base_url": "gpu-box:8188"})

        self.assertEqual(response.status_code, 422)
        self.assertIn("ComfyUI URL", response.json()["detail"])

    def test_a_probe_of_an_unusable_url_is_refused(self) -> None:
        response = client.post(
            "/api/settings/probe", json={"service": "comfy", "base_url": "localhost:9000"}
        )

        self.assertEqual(response.status_code, 422)
        self.assertIn("URL must be", response.json()["detail"])

    def test_a_probe_reports_an_unreachable_service(self) -> None:
        def refuse(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("refused", request=request)

        real_client = httpx.Client
        with patch(
            "dataforge.app.service_probe.httpx.Client",
            lambda **kwargs: real_client(**kwargs, transport=httpx.MockTransport(refuse)),
        ):
            response = client.post(
                "/api/settings/probe",
                json={"service": "ai_toolkit", "base_url": "http://127.0.0.1:1"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["reachable"])

    def test_changing_retention_prunes_right_away(self) -> None:
        with patch("dataforge.app.api.settings.prune_history") as prune:
            client.put("/api/settings", json={"job_history_days": 7})
            client.put("/api/settings", json={"vision_model": "model-b"})

        self.assertEqual(prune.call_count, 1)

    def test_an_unknown_reset_key_is_refused(self) -> None:
        response = client.put("/api/settings", json={"reset": ["log_level"]})

        self.assertEqual(response.status_code, 422)

    def test_changing_vision_origin_clears_key_and_keeps_explicit_new_key(self) -> None:
        first = client.put(
            "/api/settings",
            json={
                "vision_base_url": "http://127.0.0.1:8080/v1",
                "vision_api_key": "first-secret",
            },
        )
        self.assertEqual(first.status_code, 200)
        self.assertEqual(effective_settings().vision_api_key, "first-secret")

        changed = client.put("/api/settings", json={"vision_base_url": "http://127.0.0.1:8081/v1"})
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(effective_settings().vision_api_key, "EMPTY")

        replaced = client.put(
            "/api/settings",
            json={
                "vision_base_url": "http://127.0.0.1:8082/v1",
                "vision_api_key": "second-secret",
            },
        )
        self.assertEqual(replaced.status_code, 200)
        self.assertEqual(effective_settings().vision_api_key, "second-secret")

    def test_changing_trainer_url_resets_cached_trainer_snapshot(self) -> None:
        with patch.object(context.training, "reset_snapshot") as reset:
            response = client.put(
                "/api/settings", json={"ai_toolkit_base_url": "http://127.0.0.1:8676"}
            )
        self.assertEqual(response.status_code, 200)
        reset.assert_called_once()


class ServiceProbeEventTests(unittest.IsolatedAsyncioTestCase):
    def tearDown(self) -> None:
        context.events.clear_subscribers()
        context.service_status.invalidate()
        forget_saved_settings()

    async def test_probing_configured_services_publishes_service_status_events(self) -> None:
        effective = context.settings.effective()
        context.service_status.invalidate()
        with context.events.subscribe("tab-settings") as sub:
            with patch(
                "dataforge.app.api.settings.probe_service",
                return_value=ServiceProbeResponse(reachable=True, models=[]),
            ):
                resp = await asyncio.to_thread(
                    client.post,
                    "/api/settings/probe",
                    json={"service": "vision", "base_url": effective.vision_base_url},
                )
            self.assertEqual(resp.status_code, 200)
            raw_vision = await sub.next_event(1.0)
            self.assertIsNotNone(raw_vision)
            vision_event = ServiceStatusEvent.model_validate(raw_vision)
            assert vision_event.vision is not None
            self.assertTrue(vision_event.vision.reachable)
            self.assertFalse(vision_event.vision.loaded)
            self.assertEqual(vision_event.vision.detail, "No model is loaded on the server")

            with patch(
                "dataforge.app.api.settings.probe_service",
                return_value=ServiceProbeResponse(reachable=True),
            ):
                comfy_resp = await asyncio.to_thread(
                    client.post,
                    "/api/settings/probe",
                    json={"service": "comfy", "base_url": effective.comfy_base_url},
                )
            self.assertEqual(comfy_resp.status_code, 200)
            raw_comfy = await sub.next_event(1.0)
            self.assertIsNotNone(raw_comfy)
            comfy_event = ServiceStatusEvent.model_validate(raw_comfy)
            assert comfy_event.comfy is not None
            self.assertTrue(comfy_event.comfy.available)


class ThumbnailCacheEndpointTests(CacheFolderTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.write_thumbnail("ab" * 32, 64, used_at=1_000)

    def test_reports_the_cache_size(self) -> None:
        body = client.get("/api/thumbnails/cache").json()

        self.assertEqual(body["file_count"], 1)
        self.assertEqual(body["size_bytes"], 64)
        self.assertEqual(body["directory"], str(self.cache_dir))

    def test_clears_the_cache(self) -> None:
        body = client.delete("/api/thumbnails/cache").json()

        self.assertEqual(body, {"removed_files": 1, "freed_bytes": 64})
        self.assertEqual(client.get("/api/thumbnails/cache").json()["file_count"], 0)


if __name__ == "__main__":
    unittest.main()

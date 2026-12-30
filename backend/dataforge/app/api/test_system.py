from __future__ import annotations

import unittest
from unittest.mock import patch

from dataforge.app.api._test_client import client
from dataforge.platform.model_server.served_model import ServedModel


class SystemSpecsEndpointTests(unittest.TestCase):
    def test_returns_system_specs(self) -> None:
        from dataforge.app.api._test_client import context
        from dataforge.modules.system.specs import SystemSpecs

        def get_default_context():
            return context

        expected = SystemSpecs(
            cpu_name="Intel Core i7-12700K",
            cpu_cores=16,
            cpu_load_percent=37.5,
            cpu_temperature_celsius=54.0,
            cpu_power_watts=95.5,
            memory_total_bytes=32 * 1024**3,
            memory_used_bytes=8 * 1024**3,
            gpu_name="NVIDIA GeForce RTX 3080",
            gpu_memory_bytes=10 * 1024**3,
            gpu_memory_used_bytes=4 * 1024**3,
            gpu_load_percent=91.0,
            gpu_temperature_celsius=72.0,
            gpu_power_watts=280.0,
            gpu_power_limit_watts=320.0,
            gpu_fan_percent=55.0,
            gpu_available=True,
        )

        with patch.object(get_default_context().system, "specs", return_value=expected):
            response = client.get("/api/system/specs")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "cpu_name": "Intel Core i7-12700K",
                "cpu_cores": 16,
                "cpu_load_percent": 37.5,
                "cpu_temperature_celsius": 54.0,
                "cpu_power_watts": 95.5,
                "memory_total_bytes": 32 * 1024**3,
                "memory_used_bytes": 8 * 1024**3,
                "gpu_name": "NVIDIA GeForce RTX 3080",
                "gpu_memory_bytes": 10 * 1024**3,
                "gpu_memory_used_bytes": 4 * 1024**3,
                "gpu_load_percent": 91.0,
                "gpu_temperature_celsius": 72.0,
                "gpu_power_watts": 280.0,
                "gpu_power_limit_watts": 320.0,
                "gpu_fan_percent": 55.0,
                "gpu_available": True,
            },
        )


class SystemPerformanceEndpointTests(unittest.TestCase):
    @patch("dataforge.modules.system.service.gpu_details")
    def test_serves_the_machine_with_drives_and_per_core_load(self, details) -> None:
        from dataforge.modules.system.performance import GpuDetails

        details.return_value = GpuDetails()

        response = client.get("/api/system/performance")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertGreater(body["cpu_threads"], 0)
        self.assertIsInstance(body["cpu_core_load_percents"], list)
        self.assertIsInstance(body["disks"], list)
        for disk in body["disks"]:
            self.assertEqual(
                set(disk), {"name", "mountpoint", "filesystem", "total_bytes", "used_bytes"}
            )
        self.assertIn("process_memory_bytes", body)


class VisionLlmInfoEndpointTests(unittest.TestCase):
    @patch("dataforge.app.service_status.model_client")
    @patch(
        "dataforge.app.service_status.get_openai_base_url", return_value="http://127.0.0.1:8888/v1"
    )
    @patch("dataforge.app.service_status.get_openai_model", return_value="qwen38")
    def test_returns_the_configured_and_served_model(self, _model, _base_url, _client) -> None:
        from dataforge.app.api._test_client import context

        cases = (
            (ServedModel("Qwen3.8-27B.gguf", ("off", "low", "xhigh")), ["off", "low", "xhigh"]),
            (ServedModel("gemma", ("off", "on")), ["off", "on"]),
            (ServedModel("qwen38", loaded=False), None),
            (ServedModel(problem="No model is loaded on the server", loaded=False), None),
            (ServedModel(problem="The server refused the API key", loaded=False), None),
            (
                ServedModel(problem="The server did not answer", reachable=False, loaded=False),
                None,
            ),
        )
        for served, choices in cases:
            context.service_status.invalidate("vision")
            with (
                self.subTest(served=served),
                patch(
                    "dataforge.app.service_status.read_served_model", return_value=served
                ) as read,
            ):
                response = client.get("/api/system/vision-llm")

                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    response.json(),
                    {
                        "model": "qwen38",
                        "base_url": "http://127.0.0.1:8888/v1",
                        "served_model": served.model,
                        "thinking_choices": choices,
                        "detail": served.problem,
                        "reachable": served.reachable,
                        "loaded": served.loaded,
                    },
                )
                self.assertEqual(read.call_args.args[1], "qwen38")

    @patch("dataforge.app.service_status.model_client")
    @patch(
        "dataforge.app.service_status.get_openai_base_url", return_value="http://127.0.0.1:8888/v1"
    )
    @patch("dataforge.app.service_status.get_openai_model", return_value="qwen38")
    def test_vision_llm_refresh_bypasses_cache_freshness(self, _model, _base_url, _client) -> None:
        from dataforge.app.api._test_client import context

        context.service_status.invalidate("vision")
        answers = iter(
            [
                ServedModel(problem="The server did not answer", reachable=False, loaded=False),
                ServedModel("Qwen4-35B.gguf", ("off", "low"), reachable=True),
            ]
        )
        with patch(
            "dataforge.app.service_status.read_served_model", side_effect=lambda *_a: next(answers)
        ) as read:
            first = client.get("/api/system/vision-llm")
            self.assertEqual(first.status_code, 200)
            self.assertFalse(first.json()["reachable"])
            self.assertEqual(read.call_count, 1)

            cached = client.get("/api/system/vision-llm")
            self.assertEqual(cached.status_code, 200)
            self.assertFalse(cached.json()["reachable"])
            self.assertEqual(read.call_count, 1)

            refreshed = client.get("/api/system/vision-llm?refresh=true")
            self.assertEqual(refreshed.status_code, 200)
            self.assertTrue(refreshed.json()["reachable"])
            self.assertEqual(refreshed.json()["served_model"], "Qwen4-35B.gguf")
            self.assertEqual(read.call_count, 2)


class AboutEndpointTests(unittest.TestCase):
    def test_reports_the_version_and_where_ffmpeg_came_from(self) -> None:
        with patch(
            "dataforge.app.about.locate_ffmpeg", return_value=("/opt/ffmpeg/bin/ffmpeg", "path")
        ):
            body = client.get("/api/system/about").json()

        self.assertRegex(body["version"], r"^\d+\.\d+\.\d+")
        self.assertEqual(body["ffmpeg_path"], "/opt/ffmpeg/bin/ffmpeg")
        self.assertEqual(body["ffmpeg_source"], "path")
        self.assertTrue(body["database_path"])
        self.assertTrue(body["workflows_dir"])
        self.assertTrue(body["watermark_image_path"])

    def test_says_so_when_ffmpeg_is_missing(self) -> None:
        with patch("dataforge.app.about.locate_ffmpeg", return_value=None):
            body = client.get("/api/system/about").json()

        self.assertIsNone(body["ffmpeg_path"])
        self.assertIsNone(body["ffmpeg_source"])


if __name__ == "__main__":
    unittest.main()

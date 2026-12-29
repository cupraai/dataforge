from __future__ import annotations

import threading
import time
import unittest
from dataclasses import replace
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client, context
from dataforge.app.wire import ServiceProbeResponse


def get_default_catalog():
    return context.catalog


def get_default_context():
    return context


from dataforge.assets.changes import Changes
from dataforge.engine.operation import PlanContext, PlanServices, RunContext
from dataforge.engine.wire import OperationPlan
from dataforge.modules.captions.wire import CaptionEditPreviewSample, EditCaptionsPreviewResponse
from dataforge.modules.editing.wire import WatermarkImageInfo
from dataforge.platform.comfy.workflows import ComfyCustomInput, ComfyPreset
from dataforge.platform.compute import InlineComputePool
from dataforge.platform.model_server.served_model import ServedModel
from dataforge.platform.settings import EffectiveSettings
from testing_fixtures import (
    TempMediaFolder,
    reset_job_manager,
    stub_served_model,
    wait_for_job,
    write_media,
    write_safetensors,
    write_txt_caption,
)


def setUpModule() -> None:
    stub_served_model()


class GenericOperationRoutesTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()
        get_default_context().service_status.invalidate()

    def tearDown(self) -> None:
        ctx = get_default_context()
        ctx.service_status.invalidate()
        ctx.service_status.wait(timeout=2.0)

    def test_catalog_lists_all_19_operations_with_metadata(self) -> None:
        response = client.get("/api/operations/catalog")
        self.assertEqual(response.status_code, 200, response.text)
        entries = response.json()["operations"]
        self.assertEqual(len(entries), 19)
        by_id = {entry["id"]: entry for entry in entries}
        self.assertEqual(by_id["trim_video"]["undo_kind"], "originals")
        self.assertEqual(by_id["batch_rename"]["step_last"], True)
        self.assertEqual(by_id["comfy_showcase"]["step_eligible"], False)
        self.assertEqual(by_id["edit_captions"]["sample_mode"], "manual")
        self.assertEqual(by_id["edit_captions"]["needs"], "vision")
        self.assertEqual(by_id["comfy_run"]["needs"], "comfy")
        for entry in entries:
            if entry["id"] == "edit_captions":
                expected_mode = "manual"
            elif entry["id"] in {"replace_captions", "restore_captions", "resize"}:
                expected_mode = "preview"
            else:
                expected_mode = "none"
            self.assertEqual(entry["sample_mode"], expected_mode)

    def test_unknown_operation_returns_404_on_plan_start_and_sample(self) -> None:
        with TempMediaFolder() as root:
            for suffix in ("plan", "start", "sample"):
                with self.subTest(suffix=suffix):
                    resp = client.post(
                        f"/api/operations/not_real/{suffix}?path={quote(str(root))}",
                        json={},
                    )
                    self.assertEqual(resp.status_code, 404)

    def test_direct_edit_and_fill_operations_are_registered_but_hidden_from_catalog(self) -> None:
        direct_ids = (
            "image_fill",
            "image_edit",
            "video_edit",
            "audio_edit",
            "animation_to_mp4",
        )
        catalog = get_default_catalog()
        for op_id in direct_ids:
            with self.subTest(op_id=op_id):
                op = catalog.maybe_get(op_id)
                self.assertIsNotNone(op)
                assert op is not None
                self.assertIsNotNone(op.direct)

        listed_ids = {
            entry["id"] for entry in client.get("/api/operations/catalog").json()["operations"]
        }
        self.assertTrue(listed_ids.isdisjoint(direct_ids))

        with TempMediaFolder() as root:
            for op_id in direct_ids:
                for suffix in ("plan", "start", "sample"):
                    with self.subTest(op_id=op_id, suffix=suffix):
                        resp = client.post(
                            f"/api/operations/{op_id}/{suffix}?path={quote(str(root))}",
                            json={},
                        )
                        self.assertEqual(resp.status_code, 404)

    def test_sample_endpoint_runs_edit_captions_and_refuses_operations_without_sample(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "A sunny garden.")

            no_sample = client.post(
                f"/api/operations/trim_video/sample?path={quote(str(root))}",
                json={},
            )
            self.assertEqual(no_sample.status_code, 404)

            canned = EditCaptionsPreviewResponse(
                samples=[
                    CaptionEditPreviewSample(
                        name="photo.png",
                        before="A sunny garden.",
                        after="A sunlit garden.",
                    )
                ],
            )
            with patch(
                "dataforge.modules.captions.operations.edit_captions.preview_caption_edits",
                return_value=canned,
            ) as preview:
                resp = client.post(
                    f"/api/operations/edit_captions/sample?path={quote(str(root))}",
                    json={"settings": {"instruction": "Say sunlit."}},
                )

            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertEqual(resp.json()["samples"][0]["after"], "A sunlit garden.")
            preview.assert_called_once()

    def test_generic_start_runs_adapted_operation_and_refuses_bad_selection(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")

            bad_empty = client.post(
                f"/api/operations/set_captions/start?path={quote(str(root))}",
                json={"paths": [], "settings": {"caption": "Hello."}},
            )
            self.assertEqual(bad_empty.status_code, 422)

            bad_missing = client.post(
                f"/api/operations/set_captions/start?path={quote(str(root))}",
                json={"paths": [str(root / "missing.png")], "settings": {"caption": "Hello."}},
            )
            self.assertEqual(bad_missing.status_code, 400)

            started = client.post(
                f"/api/operations/set_captions/start?path={quote(str(root))}",
                json={"paths": [str(media)], "settings": {"caption": "Hello.", "overwrite": True}},
            )
            self.assertEqual(started.status_code, 200, started.text)
            finished = wait_for_job(started.json()["id"])
            self.assertEqual(finished.status, "completed")
            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8").strip(), "Hello."
            )

    def test_plan_populates_plan_services_without_blocking_and_tracks_cache_updates(self) -> None:
        ctx = get_default_context()
        catalog = get_default_catalog()
        captured: dict[str, PlanServices] = {}

        def capture_plan(op_id: str):
            def plan(ctx_plan: PlanContext, _scope, _settings) -> OperationPlan:
                captured[op_id] = ctx_plan.services
                return OperationPlan()

            return plan

        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            # Vision op: cold offline server returns "checking" without blocking, then caches.
            auto_op = replace(catalog.get("auto_caption"), plan=capture_plan("auto_caption"))
            probe_started = threading.Event()
            release_probe = threading.Event()

            def slow_offline_vision(_client, _model):
                probe_started.set()
                release_probe.wait(timeout=5.0)
                return ServedModel(reachable=False, problem="The server did not answer")

            with (
                patch.object(catalog, "maybe_get", return_value=auto_op),
                patch(
                    "dataforge.app.service_status.read_served_model",
                    side_effect=slow_offline_vision,
                ),
                patch("dataforge.app.service_status.probe_available") as comfy_probe,
                patch(
                    "dataforge.modules.editing.operations.watermark.read_watermark_image_info"
                ) as wm_info,
            ):
                t0 = time.perf_counter()
                resp = client.post(
                    f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                )
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                self.assertEqual(resp.status_code, 200, resp.text)
                self.assertEqual(captured["auto_caption"].vision, "checking")
                self.assertEqual(captured["auto_caption"].comfy, "unconfigured")
                self.assertLess(elapsed_ms, 100.0)
                self.assertTrue(probe_started.wait(timeout=2.0))
                comfy_probe.assert_not_called()
                wm_info.assert_not_called()

                release_probe.set()
                self.assertTrue(ctx.service_status.wait("vision", timeout=2.0))

                # Second /plan serves the cached "offline" result immediately.
                resp = client.post(
                    f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                )
                self.assertEqual(resp.status_code, 200)
                self.assertEqual(captured["auto_caption"].vision, "offline")

            # GET /api/system/vision-llm updates the vision status cache immediately.
            ctx.service_status.invalidate("vision")
            with (
                patch(
                    "dataforge.app.service_status.read_served_model",
                    return_value=ServedModel(model="qwen", reachable=True),
                ) as bg_vision,
                patch.object(catalog, "maybe_get", return_value=auto_op),
            ):
                info_resp = client.get("/api/system/vision-llm")
                self.assertEqual(info_resp.status_code, 200, info_resp.text)
                resp = client.post(
                    f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                )
                self.assertEqual(resp.status_code, 200)
                self.assertEqual(captured["auto_caption"].vision, "ready")
                self.assertEqual(bg_vision.call_count, 1)

            # POST /api/settings/probe updates cache for the configured URL, not an unsaved URL.
            effective = ctx.settings.effective()
            with (
                patch(
                    "dataforge.app.api.settings.probe_service",
                    return_value=ServiceProbeResponse(reachable=False, detail="Connection refused"),
                ),
                patch.object(catalog, "maybe_get", return_value=auto_op),
                patch("dataforge.app.service_status.read_served_model") as bg_vision,
            ):
                # Different URL leaves the configured service's cached "ready" untouched.
                other = client.post(
                    "/api/settings/probe",
                    json={"service": "vision", "base_url": "http://127.0.0.1:9999/v1"},
                )
                self.assertEqual(other.status_code, 200)
                client.post(f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={})
                self.assertEqual(captured["auto_caption"].vision, "ready")

                # Configured URL updates cache to "offline" immediately.
                same = client.post(
                    "/api/settings/probe",
                    json={"service": "vision", "base_url": effective.vision_base_url},
                )
                self.assertEqual(same.status_code, 200)
                client.post(f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={})
                self.assertEqual(captured["auto_caption"].vision, "offline")
                bg_vision.assert_not_called()

            # PUT /api/settings invalidates cached vision status when vision settings change.
            with (
                patch.object(catalog, "maybe_get", return_value=auto_op),
                patch(
                    "dataforge.app.service_status.read_served_model",
                    return_value=ServedModel(model="new-model", reachable=True),
                ),
            ):
                prev_model = effective.vision_model
                try:
                    upd = client.put("/api/settings", json={"vision_model": "new-model"})
                    self.assertEqual(upd.status_code, 200, upd.text)
                    client.post(
                        f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                    )
                    self.assertEqual(captured["auto_caption"].vision, "checking")
                    self.assertTrue(ctx.service_status.wait("vision", timeout=2.0))
                    client.post(
                        f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                    )
                    self.assertEqual(captured["auto_caption"].vision, "ready")
                finally:
                    client.put("/api/settings", json={"vision_model": prev_model})
                    ctx.service_status.invalidate("vision")

            # Unconfigured vision base URL returns "unconfigured" without probing.
            with (
                patch.object(catalog, "maybe_get", return_value=auto_op),
                patch(
                    "dataforge.platform.settings.SettingsStore.effective",
                    return_value=EffectiveSettings().model_copy(update={"vision_base_url": ""}),
                ),
                patch("dataforge.app.service_status.read_served_model") as vision_probe,
            ):
                resp = client.post(
                    f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(captured["auto_caption"].vision, "unconfigured")
            vision_probe.assert_not_called()

            # Comfy op: presets check populates cache, presets metadata loads without vision probe.
            comfy_op = replace(catalog.get("comfy_run"), plan=capture_plan("comfy_run"))
            preset = ComfyPreset(
                name="upscale-2x",
                modified_at=1.0,
                accepts_prompt=True,
                accepts_seed=True,
                custom_inputs=(
                    ComfyCustomInput(
                        name="steps", node="3", key="steps", kind="integer", default=20
                    ),
                ),
                generates=False,
                accepts_loras=True,
                source_kind="image",
            )
            ctx.service_status.invalidate("comfy")
            with (
                patch(
                    "dataforge.app.service_status.probe_available", return_value=True
                ) as bg_comfy,
                patch("dataforge.app.api.comfy_presets.list_comfy_presets", return_value=[preset]),
                patch.object(catalog, "maybe_get", return_value=comfy_op),
                patch("dataforge.app.api.operations.list_comfy_presets", return_value=[preset]),
                patch("dataforge.app.service_status.read_served_model") as vision_probe,
            ):
                presets_resp = client.get("/api/automation/comfy-process/presets")
                self.assertEqual(presets_resp.status_code, 200, presets_resp.text)
                resp = client.post(
                    f"/api/operations/comfy_run/plan?path={quote(str(root))}", json={}
                )
                self.assertEqual(resp.status_code, 200, resp.text)
                self.assertEqual(captured["comfy_run"].comfy, "ready")
                self.assertIn("upscale-2x", captured["comfy_run"].comfy_presets)
                info = captured["comfy_run"].comfy_presets["upscale-2x"]
                self.assertEqual(info.generates, False)
                self.assertEqual(info.source_kind, "image")
                self.assertEqual(info.custom_input_kinds, {"steps": "integer"})
                self.assertEqual(bg_comfy.call_count, 1)
                vision_probe.assert_not_called()

            ctx.service_status.invalidate("comfy")
            with (
                patch("dataforge.app.service_status.probe_available", return_value=False),
                patch("dataforge.app.api.comfy_presets.list_comfy_presets", return_value=[]),
                patch.object(catalog, "maybe_get", return_value=comfy_op),
                patch("dataforge.app.api.operations.list_comfy_presets", return_value=[]),
            ):
                client.get("/api/automation/comfy-process/presets")
                resp = client.post(
                    f"/api/operations/comfy_run/plan?path={quote(str(root))}", json={}
                )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(captured["comfy_run"].comfy, "offline")

            with (
                patch.object(catalog, "maybe_get", return_value=comfy_op),
                patch(
                    "dataforge.platform.settings.SettingsStore.effective",
                    return_value=EffectiveSettings().model_copy(update={"comfy_base_url": ""}),
                ),
                patch("dataforge.app.service_status.probe_available") as comfy_probe,
                patch("dataforge.app.api.operations.list_comfy_presets", return_value=[]),
            ):
                resp = client.post(
                    f"/api/operations/comfy_run/plan?path={quote(str(root))}", json={}
                )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(captured["comfy_run"].comfy, "unconfigured")
            comfy_probe.assert_not_called()

            # Watermark op: populates watermark_image_ready without probing vision or comfy.
            wm_op = replace(catalog.get("watermark"), plan=capture_plan("watermark"))
            with (
                patch.object(catalog, "maybe_get", return_value=wm_op),
                patch(
                    "dataforge.modules.editing.operations.watermark.read_watermark_image_info",
                    return_value=WatermarkImageInfo(available=True, width=64, height=64),
                ),
                patch("dataforge.app.service_status.read_served_model") as vision_probe,
                patch("dataforge.app.service_status.probe_available") as comfy_probe,
            ):
                resp = client.post(
                    f"/api/operations/watermark/plan?path={quote(str(root))}", json={}
                )
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertTrue(captured["watermark"].watermark_image_ready)
            vision_probe.assert_not_called()
            comfy_probe.assert_not_called()

    def test_sample_route_passes_live_changes_and_compute_in_run_context(self) -> None:
        catalog = get_default_catalog()
        seen: list[RunContext] = []

        def fake_sample(ctx: RunContext, _scope, _settings) -> EditCaptionsPreviewResponse:
            seen.append(ctx)
            return EditCaptionsPreviewResponse(samples=[])

        edit_op = replace(catalog.get("edit_captions"), sample=fake_sample)
        with TempMediaFolder() as root, patch.object(catalog, "maybe_get", return_value=edit_op):
            write_media(root, "photo.png")
            resp = client.post(
                f"/api/operations/edit_captions/sample?path={quote(str(root))}",
                json={"settings": {"instruction": "Shorten."}},
            )

        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertEqual(len(seen), 1)
        self.assertIsInstance(seen[0].changes, Changes)
        self.assertIsInstance(seen[0].compute, InlineComputePool)

    def test_whole_folder_plans_exclude_model_files_cold_and_warm(self) -> None:
        with (
            TempMediaFolder() as root,
            patch("dataforge.app.service_status.probe_available", return_value=True),
            patch("dataforge.app.api.operations.list_comfy_presets", return_value=[]),
        ):
            write_media(root, "photo.png")
            (root / "clip.wav").write_bytes(b"RIFF\x24\x00\x00\x00WAVEfmt ")
            write_safetensors(root, "demo_lora.safetensors")
            encoded = quote(str(root))

            # Cold (ScanFolderView) before any folder listing populates SnapshotService.
            for op_id in ("set_captions", "trim_video", "comfy_showcase"):
                resp = client.post(f"/api/operations/{op_id}/plan?path={encoded}", json={})
                self.assertEqual(resp.status_code, 200, resp.text)
                names = [entry["name"] for entry in resp.json()["files"]]
                self.assertNotIn("demo_lora.safetensors", names, f"cold {op_id}")
                self.assertIn("photo.png", names)

            # Warm (SnapshotFolderView) after listing keeps the model in gallery items only.
            listed = client.get(f"/api/folders/contents?path={encoded}")
            self.assertEqual(listed.status_code, 200, listed.text)
            listed_names = [item["file"]["name"] for item in listed.json()["items"]]
            self.assertIn("demo_lora.safetensors", listed_names)

            for op_id in ("set_captions", "trim_video", "comfy_showcase"):
                resp = client.post(f"/api/operations/{op_id}/plan?path={encoded}", json={})
                self.assertEqual(resp.status_code, 200, resp.text)
                names = [entry["name"] for entry in resp.json()["files"]]
                self.assertNotIn("demo_lora.safetensors", names, f"warm {op_id}")
                self.assertIn("photo.png", names)
            get_default_context().service_status.wait("comfy", timeout=2.0)

    def test_whole_folder_start_skips_snapshot_folder_view(self) -> None:
        ctx = get_default_context()
        with (
            TempMediaFolder() as root,
            patch.object(
                ctx.snapshots,
                "folder_view",
                side_effect=AssertionError("whole-folder start must not scan snapshot"),
            ),
        ):
            write_media(root, "photo.png")
            resp = client.post(
                f"/api/operations/set_captions/start?path={quote(str(root))}",
                json={"settings": {"caption": "Hi.", "overwrite": True}},
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            wait_for_job(resp.json()["id"])


if __name__ == "__main__":
    unittest.main()

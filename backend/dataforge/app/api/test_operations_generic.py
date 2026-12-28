from __future__ import annotations

import unittest
from dataclasses import replace
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client
from dataforge.app.catalog import get_default_catalog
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
    write_txt_caption,
)


def setUpModule() -> None:
    stub_served_model()


class GenericOperationRoutesTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_job_manager()

    def test_catalog_lists_all_19_operations_with_metadata(self) -> None:
        response = client.get("/api/operations/catalog")
        self.assertEqual(response.status_code, 200, response.text)
        entries = response.json()["operations"]
        self.assertEqual(len(entries), 19)
        by_id = {entry["id"]: entry for entry in entries}
        self.assertEqual(by_id["trim_video"]["undo_kind"], "originals")
        self.assertEqual(by_id["batch_rename"]["step_last"], True)
        self.assertEqual(by_id["comfy_showcase"]["step_eligible"], False)
        self.assertEqual(by_id["edit_captions"]["has_sample"], True)
        self.assertEqual(by_id["edit_captions"]["sample_mode"], "manual")
        self.assertEqual(by_id["edit_captions"]["needs"], "vision")
        self.assertEqual(by_id["comfy_run"]["needs"], "comfy")
        for entry in entries:
            if entry["id"] == "edit_captions":
                expected_mode = "manual"
            elif entry["id"] in {"replace_captions", "restore_captions"}:
                expected_mode = "preview"
            else:
                expected_mode = "none"
            self.assertEqual(entry["sample_mode"], expected_mode)
            self.assertEqual(entry["has_sample"], expected_mode != "none")

    def test_unknown_operation_returns_404_on_plan_start_and_sample(self) -> None:
        with TempMediaFolder() as root:
            for suffix in ("plan", "start", "sample"):
                with self.subTest(suffix=suffix):
                    resp = client.post(
                        f"/api/operations/not_real/{suffix}?path={quote(str(root))}",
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

    def test_plan_populates_plan_services_for_vision_comfy_and_watermark(self) -> None:
        catalog = get_default_catalog()
        captured: dict[str, PlanServices] = {}

        def capture_plan(op_id: str):
            def plan(ctx: PlanContext, _scope, _settings) -> OperationPlan:
                captured[op_id] = ctx.services
                return OperationPlan()

            return plan

        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            # Vision op: probes vision only; reports ready, offline, and unconfigured states.
            auto_op = replace(catalog.get("auto_caption"), plan=capture_plan("auto_caption"))
            with (
                patch.object(catalog, "maybe_get", return_value=auto_op),
                patch(
                    "dataforge.app.api.operations.read_served_model",
                    return_value=ServedModel(model="qwen", reachable=True),
                ),
                patch("dataforge.app.api.operations.probe_available") as comfy_probe,
                patch("dataforge.app.api.operations.read_watermark_image_info") as wm_info,
            ):
                resp = client.post(
                    f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                )
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertEqual(captured["auto_caption"].vision, "ready")
            self.assertEqual(captured["auto_caption"].comfy, "unconfigured")
            comfy_probe.assert_not_called()
            wm_info.assert_not_called()

            with (
                patch.object(catalog, "maybe_get", return_value=auto_op),
                patch(
                    "dataforge.app.api.operations.read_served_model",
                    return_value=ServedModel(reachable=False, problem="The server did not answer"),
                ),
            ):
                resp = client.post(
                    f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(captured["auto_caption"].vision, "offline")

            with (
                patch.object(catalog, "maybe_get", return_value=auto_op),
                patch(
                    "dataforge.platform.settings.SettingsStore.effective",
                    return_value=EffectiveSettings().model_copy(update={"vision_base_url": ""}),
                ),
                patch("dataforge.app.api.operations.read_served_model") as vision_probe,
            ):
                resp = client.post(
                    f"/api/operations/auto_caption/plan?path={quote(str(root))}", json={}
                )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(captured["auto_caption"].vision, "unconfigured")
            vision_probe.assert_not_called()

            # Comfy op: populates comfy state and preset metadata without probing vision.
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
            with (
                patch.object(catalog, "maybe_get", return_value=comfy_op),
                patch("dataforge.app.api.operations.probe_available", return_value=True),
                patch("dataforge.app.api.operations.list_comfy_presets", return_value=[preset]),
                patch("dataforge.app.api.operations.read_served_model") as vision_probe,
            ):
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
            vision_probe.assert_not_called()

            with (
                patch.object(catalog, "maybe_get", return_value=comfy_op),
                patch("dataforge.app.api.operations.probe_available", return_value=False),
                patch("dataforge.app.api.operations.list_comfy_presets", return_value=[]),
            ):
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
                patch("dataforge.app.api.operations.probe_available") as comfy_probe,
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
                    "dataforge.app.api.operations.read_watermark_image_info",
                    return_value=WatermarkImageInfo(available=True, width=64, height=64),
                ),
                patch("dataforge.app.api.operations.read_served_model") as vision_probe,
                patch("dataforge.app.api.operations.probe_available") as comfy_probe,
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


if __name__ == "__main__":
    unittest.main()

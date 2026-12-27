from __future__ import annotations

import unittest
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client
from dataforge.modules.captions.wire import CaptionEditPreviewSample, EditCaptionsPreviewResponse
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
        self.assertEqual(by_id["edit_captions"]["needs"], "vision")
        self.assertEqual(by_id["comfy_run"]["needs"], "comfy")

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
                "dataforge.app.legacy_operations.preview_caption_edits", return_value=canned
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


if __name__ == "__main__":
    unittest.main()

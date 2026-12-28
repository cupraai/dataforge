from __future__ import annotations

import unittest
from functools import partial
from unittest import mock

from dataforge.app.api._test_client import client, context
from dataforge.app.operation_settings import remember_job_settings as _remember_job_settings
from dataforge.modules.review.quality_findings import quality_file_path
from dataforge.modules.review.quality_findings import (
    save_quality_findings as _save_quality_findings,
)
from dataforge.modules.review.wire import CheckQualityJobSettings, QualityFinding
from testing_fixtures import TempMediaFolder, write_media, write_txt_caption

remember_job_settings = partial(_remember_job_settings, context.db)
save_quality_findings = partial(_save_quality_findings, changes=context.changes)

SOFT = QualityFinding(check="soft", severity="warning", message="Soft at training size.")


def flag(media) -> None:
    stat = media.stat()
    save_quality_findings(media, [SOFT], size=stat.st_size, mtime_ns=stat.st_mtime_ns)


class DismissQualityTests(unittest.TestCase):
    def test_clears_the_findings_and_keeps_the_files(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "one.png")
            second = write_media(root, "two.png")
            write_txt_caption(first, "a caption")
            flag(first)
            flag(second)

            response = client.post(
                "/api/quality/dismiss", json={"paths": [str(first), str(second)]}
            )

            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json(), {"cleared": ["one.png", "two.png"], "failed": []})
            self.assertTrue(first.is_file())
            self.assertTrue(second.is_file())
            self.assertTrue(first.with_suffix(".txt").is_file())
            self.assertFalse(quality_file_path(first).exists())
            self.assertFalse(quality_file_path(second).exists())

    def test_a_file_without_findings_is_still_cleared(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "one.png")

            response = client.post("/api/quality/dismiss", json={"paths": [str(media)]})

            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["cleared"], ["one.png"])

    def test_a_missing_file_clears_nothing(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "one.png")
            flag(media)

            response = client.post(
                "/api/quality/dismiss", json={"paths": [str(media), str(root / "gone.png")]}
            )

            self.assertEqual(response.status_code, 404)
            self.assertTrue(quality_file_path(media).is_file())

    def test_refuses_an_empty_request(self) -> None:
        response = client.post("/api/quality/dismiss", json={"paths": []})

        self.assertEqual(response.status_code, 422)


class CheckQualityTests(unittest.TestCase):
    def test_saves_and_lists_the_new_findings(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "small.png", width=320, height=240)

            response = client.post("/api/quality/check", json={"path": str(media)})

            self.assertEqual(response.status_code, 200, response.text)
            item = response.json()["item"]
            self.assertEqual(item["file"]["path"], str(media))
            checks = [finding["check"] for finding in item["review"]["quality_findings"]]
            self.assertIn("low_resolution", checks)
            self.assertTrue(quality_file_path(media).is_file())

    def test_uses_the_folder_settings_the_job_last_ran_with(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "small.png", width=320, height=240)
            remember_job_settings(
                "check_quality", CheckQualityJobSettings(resolution=256), folder_path=str(root)
            )

            response = client.post("/api/quality/check", json={"path": str(media)})

            self.assertEqual(response.status_code, 200, response.text)
            checks = [
                finding["check"]
                for finding in response.json()["item"]["review"]["quality_findings"]
            ]
            self.assertNotIn("low_resolution", checks)

    def test_a_file_that_passes_loses_its_old_findings(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "fixed.png")
            flag(media)

            with mock.patch("dataforge.app.api.quality.media_quality_findings", return_value=[]):
                response = client.post("/api/quality/check", json={"path": str(media)})

            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["item"]["review"]["quality_findings"], [])
            self.assertFalse(quality_file_path(media).exists())

    def test_refuses_audio(self) -> None:
        with TempMediaFolder() as root:
            clip = root / "voice.wav"
            clip.write_bytes(b"RIFF")

            response = client.post("/api/quality/check", json={"path": str(clip)})

            self.assertEqual(response.status_code, 400)
            self.assertFalse(quality_file_path(clip).exists())


if __name__ == "__main__":
    unittest.main()

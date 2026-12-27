from __future__ import annotations

import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from PIL import Image

from dataforge.app.api._test_client import client
from dataforge.assets import edit_state as edit_sidecars
from dataforge.modules.editing.wire import ImageEditSpec
from testing_fixtures import (
    TempMediaFolder,
    claimed_elsewhere,
    write_animated_webp,
    write_edit_backup,
    write_edit_spec,
    write_gif,
    write_image,
    write_mp4_video,
)

EDIT_URL = "/api/media/image-edit"


def edit_url(media: Path, suffix: str = "") -> str:
    return f"{EDIT_URL}{suffix}?path={quote(str(media))}"


class ImageEditStateTests(unittest.TestCase):
    def test_an_unedited_image_reports_no_backup_and_no_spec(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            response = client.get(edit_url(media))

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(payload["path"], str(media))
            self.assertFalse(payload["has_backup"])
            self.assertIsNone(payload["spec"])

    def test_an_edited_image_reports_the_spec_it_was_rendered_with(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")
            edit_sidecars.backup_path_for(media).write_bytes(b"original")
            write_edit_spec(media, ImageEditSpec(rotate=90, mirror_h=True, scale=0.5))

            payload = client.get(edit_url(media)).json()

            self.assertTrue(payload["has_backup"])
            self.assertEqual(payload["spec"]["rotate"], 90)
            self.assertTrue(payload["spec"]["mirror_h"])
            self.assertEqual(payload["spec"]["scale"], 0.5)

    def test_rejects_non_image_media(self) -> None:
        """Videos and GIFs (which keep frame capture) are refused by the image editor."""
        with TempMediaFolder() as root:
            video = write_mp4_video(root, "clip.mp4")
            gif = write_gif(root, "loop.gif")
            cases = (
                ("get video", "GET", video, None),
                ("get gif", "GET", gif, None),
                ("post video", "POST", video, {"rotate": 90}),
            )
            for label, method, media, body in cases:
                with self.subTest(label):
                    response = client.request(method, edit_url(media), json=body)

                    self.assertEqual(response.status_code, 400)


class ApplyImageEditTests(unittest.TestCase):
    def test_a_valid_spec_renders_and_reports_the_new_file(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=40, height=20)

            response = client.post(edit_url(media), json={"rotate": 90})

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(payload["path"], str(media))
            self.assertTrue(payload["has_backup"])
            self.assertEqual(payload["width"], 20)
            self.assertEqual(payload["height"], 40)
            self.assertEqual(payload["size"], media.stat().st_size)

    def test_an_edit_that_changes_nothing_is_refused(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            response = client.post(edit_url(media), json={})

            self.assertEqual(response.status_code, 400)
            self.assertFalse(edit_sidecars.backup_path_for(media).exists())

    def test_an_out_of_range_scale_is_rejected_by_the_schema(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            self.assertEqual(client.post(edit_url(media), json={"scale": 2.0}).status_code, 422)
            self.assertEqual(client.post(edit_url(media), json={"scale": 0.0}).status_code, 422)

    def test_an_unreadable_source_surfaces_as_a_500_rather_than_a_crash(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            with patch(
                "dataforge.modules.editing.image.load_image_for_edit",
                side_effect=OSError("truncated"),
            ):
                response = client.post(edit_url(media), json={"rotate": 90})

            self.assertEqual(response.status_code, 500)
            self.assertIn("truncated", response.json()["detail"])

    def test_an_animated_webp_is_refused_and_left_as_it_was(self) -> None:
        with TempMediaFolder() as root:
            media = write_animated_webp(root)
            original = media.read_bytes()

            response = client.post(edit_url(media), json={"rotate": 90})

            self.assertEqual(response.status_code, 400)
            self.assertIn("Convert it to MP4", response.json()["detail"])
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(edit_sidecars.backup_path_for(media).exists())
            self.assertFalse(edit_sidecars.edit_spec_path(media).exists())


class RevertImageEditTests(unittest.TestCase):
    def test_reverting_restores_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=40, height=20)
            original = media.read_bytes()
            client.post(edit_url(media), json={"rotate": 90})

            response = client.post(edit_url(media, "/revert"))

            self.assertEqual(response.status_code, 200)
            self.assertFalse(response.json()["has_backup"])
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(edit_sidecars.edit_spec_path(media).exists())

    def test_reverting_without_a_backup_is_a_400(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            self.assertEqual(client.post(edit_url(media, "/revert")).status_code, 400)


class ServeOriginalTests(unittest.TestCase):
    def test_the_original_flag_serves_the_image_backup(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=40, height=20)
            original = media.read_bytes()
            client.post(edit_url(media), json={"rotate": 90})

            response = client.get(f"/api/media?path={quote(str(media))}&original=1")

            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.content, original)
            self.assertEqual(response.headers["content-type"], "image/png")

    def test_without_the_flag_the_edited_image_is_served(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png", width=40, height=20)
            client.post(edit_url(media), json={"rotate": 90})

            response = client.get(f"/api/media?path={quote(str(media))}")

            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.content, media.read_bytes())

    def test_the_original_flag_falls_back_to_the_file_itself(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            response = client.get(f"/api/media?path={quote(str(media))}&original=1")

            self.assertEqual(response.content, media.read_bytes())


class AutoAdjustImageTests(unittest.TestCase):
    def test_a_dark_image_is_suggested_more_exposure(self) -> None:
        with TempMediaFolder() as root:
            media = root / "photo.png"
            gradient = Image.linear_gradient("L").resize((64, 48)).point(lambda value: value // 3)
            Image.merge("RGB", (gradient, gradient, gradient)).save(media)

            response = client.post(edit_url(media, "/auto"), json={})

            self.assertEqual(response.status_code, 200)
            self.assertGreater(response.json()["suggestion"]["exposure"], 0)

    def test_the_original_is_read_rather_than_the_edited_file(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")
            write_edit_backup(media)

            with patch(
                "dataforge.app.api.image_edits.image_analysis_pixels",
                side_effect=ValueError("read"),
            ) as read:
                client.post(edit_url(media, "/auto"), json={})

            self.assertEqual(read.call_args.args[0], edit_sidecars.backup_path_for(media))

    def test_the_crop_and_masks_of_the_draft_are_read(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")
            body = {
                "crop": {"x": 0.25, "y": 0.0, "width": 0.5, "height": 1.0},
                "masks": [{"x": 0.3, "y": 0.1, "width": 0.2, "height": 0.2, "mode": "blackout"}],
            }

            with patch(
                "dataforge.app.api.image_edits.image_analysis_pixels",
                side_effect=ValueError("read"),
            ) as read:
                client.post(edit_url(media, "/auto"), json=body)

            _, masks, crop = read.call_args.args
            self.assertEqual(crop.x, 0.25)
            self.assertEqual(masks[0].mode, "blackout")

    def test_a_fully_masked_frame_is_a_400(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")
            body = {"masks": [{"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0}]}

            response = client.post(edit_url(media, "/auto"), json=body)

            self.assertEqual(response.status_code, 400)

    def test_reading_does_not_wait_for_a_render_in_flight(self) -> None:
        with TempMediaFolder() as root:
            media = write_image(root, "photo.png")

            with claimed_elsewhere(media):
                response = client.post(edit_url(media, "/auto"), json={})

            self.assertEqual(response.status_code, 200)


if __name__ == "__main__":
    unittest.main()

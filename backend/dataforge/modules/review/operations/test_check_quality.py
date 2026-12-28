from __future__ import annotations

import json
import shutil
import unittest
from pathlib import Path

from testing_fixtures import isolate_test_database

isolate_test_database()

from PIL import Image

from dataforge.assets.rename import rename_media_file
from dataforge.assets.scan import scan_folder
from dataforge.library.listing import list_media_from_scan
from dataforge.modules.review.operations.check_quality import (
    run_check_quality_job,
    validate_check_quality_folder,
)
from dataforge.modules.review.quality_findings import quality_file_path
from dataforge.modules.review.test_quality_checks import textured
from testing_fixtures import TempMediaFolder, get_test_context, playable_video_bytes, write_media


def _changes():
    return get_test_context().changes


def _snapshots():
    return get_test_context().snapshots


def write_textured(root: Path, name: str, width: int = 1024, height: int = 1024) -> Path:
    path = root / name
    Image.fromarray(textured(width, height)).save(path)
    return path


def listed(root: Path) -> dict[str, list[dict]]:
    scan = scan_folder(root)
    assert scan is not None
    return {
        item["file"]["name"]: item["review"]["quality_findings"]
        for item in list_media_from_scan(scan, snapshots=_snapshots())
    }


class CheckQualityJobTests(unittest.TestCase):
    def test_flags_what_trains_badly_and_leaves_clean_files_alone(self) -> None:
        with TempMediaFolder() as root:
            write_textured(root, "clean.png")
            small = write_textured(root, "small.png", 300, 300)
            clip = root / "clip.mp4"
            clip.write_bytes(playable_video_bytes(duration=2))

            result = run_check_quality_job(root, changes=_changes())

            self.assertEqual(
                result["stats"],
                {
                    "total": 3,
                    "success": 3,
                    "flagged": 2,
                    "unusable": 2,
                    "read_error": 0,
                    "write_error": 0,
                    "cancelled": 0,
                },
            )
            self.assertFalse(quality_file_path(root / "clean.png").exists())
            stored = json.loads(quality_file_path(small).read_text(encoding="utf-8"))
            self.assertEqual(stored["checked"]["size"], small.stat().st_size)
            items = listed(root)
            self.assertEqual(items["clean.png"], [])
            self.assertEqual([f["check"] for f in items["small.png"]], ["low_resolution"])
            # testsrc2 at 64 x 48 and 10 fps: too small, and slower than the 24 fps target.
            clip_checks = {f["check"]: f["severity"] for f in items["clip.mp4"]}
            self.assertEqual(clip_checks["low_resolution"], "error")
            self.assertEqual(clip_checks["low_frame_rate"], "warning")

    def test_settings_set_the_target(self) -> None:
        with TempMediaFolder() as root:
            small = write_textured(root, "small.png", 300, 300)

            run_check_quality_job(root, resolution=256, changes=_changes())

            self.assertFalse(quality_file_path(small).exists())

    def test_a_rerun_clears_what_no_longer_applies(self) -> None:
        with TempMediaFolder() as root:
            media = write_textured(root, "photo.png", 300, 300)
            run_check_quality_job(root, changes=_changes())
            self.assertTrue(quality_file_path(media).exists())

            shutil.copyfile(write_textured(root, "big.tmp.png"), media)
            (root / "big.tmp.png").unlink()
            self.assertEqual(listed(root)["photo.png"], [])

            run_check_quality_job(root, selected_paths=[media], changes=_changes())

            self.assertFalse(quality_file_path(media).exists())

    def test_findings_follow_a_rename(self) -> None:
        with TempMediaFolder() as root:
            media = write_textured(root, "photo.png", 300, 300)
            run_check_quality_job(root, changes=_changes())

            rename_media_file(media, "renamed", changes=_changes())

            self.assertTrue(quality_file_path(root / "renamed.png").is_file())
            self.assertEqual([f["check"] for f in listed(root)["renamed.png"]], ["low_resolution"])

    def test_refuses_a_folder_without_media(self) -> None:
        with TempMediaFolder() as root:
            (root / "notes.txt").write_text("text", encoding="utf-8")
            with self.assertRaises(ValueError):
                validate_check_quality_folder(root)

    def test_a_check_is_not_a_caption(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            run_check_quality_job(root, changes=_changes())

            self.assertTrue(quality_file_path(media).exists())
            self.assertFalse(listed(root) == {})
            scan = scan_folder(root)
            assert scan is not None
            [item] = list_media_from_scan(scan, snapshots=_snapshots())
            self.assertFalse(item["caption"]["has_caption_file"])


if __name__ == "__main__":
    unittest.main()

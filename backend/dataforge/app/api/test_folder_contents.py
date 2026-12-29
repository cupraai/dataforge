from __future__ import annotations

import unittest
from functools import partial
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client, context
from dataforge.assets.constants import LAST_FOLDER_KEY, STAGING_DIR_NAME
from dataforge.library.wire import SubfolderStatsResponse
from dataforge.modules.captions.operations.backup_captions import (
    run_backup_captions_job as _run_backup_captions_job,
)
from dataforge.modules.review.duplicates import DuplicateFinding
from dataforge.modules.review.duplicates import (
    save_duplicate_finding as _save_duplicate_finding,
)
from testing_fixtures import (
    TempMediaFolder,
    write_caption_rules,
    write_gif,
    write_media,
    write_mp4_video,
    write_sysprompt,
    write_txt_caption,
)

get_preference = context.db.get_preference
set_preference = context.db.set_preference
run_backup_captions_job = partial(_run_backup_captions_job, changes=context.changes)
save_duplicate_finding = partial(_save_duplicate_finding, changes=context.changes)


def get_default_context():
    return context


def clear_snapshots_for_tests() -> None:
    context.snapshots.clear()


def _listing(folder: Path) -> dict:
    response = client.get(f"/api/folders/contents?path={quote(str(folder))}")
    assert response.status_code == 200, response.text
    return response.json()


def _items_by_name(folder: Path) -> dict[str, dict]:
    return {item["file"]["name"]: item for item in _listing(folder)["items"]}


class FolderContentsEndpointTests(unittest.TestCase):
    def test_lists_media_with_caption_metadata(self) -> None:
        with TempMediaFolder() as root:
            captioned = write_media(root, "captioned.png")
            write_txt_caption(captioned, "Has text.")
            write_media(root, "plain.png")

            payload = _listing(root)

        self.assertEqual(payload["path"], str(root.resolve()))
        self.assertEqual(payload["item_count"], 2)
        self.assertFalse(payload["has_sysprompt"])
        by_name = {item["file"]["name"]: item for item in payload["items"]}
        self.assertTrue(by_name["captioned.png"]["caption"]["has_description"])
        self.assertEqual(by_name["captioned.png"]["caption"]["status"], "text")
        self.assertFalse(by_name["plain.png"]["caption"]["has_description"])
        self.assertEqual(by_name["plain.png"]["caption"]["status"], "none")

    def test_includes_subfolders_breadcrumbs_and_navigation_fields(self) -> None:
        with TempMediaFolder() as root:
            child = root / "album"
            child.mkdir()
            captioned = write_media(child, "done.png")
            write_txt_caption(captioned, "Captioned.")
            save_duplicate_finding(
                captioned, DuplicateFinding(group="abc123", max_distance=0, threshold="exact")
            )
            write_media(child, "pending.png")
            (child / "nested").mkdir()
            (root / ".git").mkdir()
            (root / ".cache").mkdir()

            payload = _listing(root)
            stats = client.get(f"/api/folders/subfolder-stats?path={quote(str(root))}")

        self.assertEqual(payload["parent"], str(root.parent.resolve()))
        self.assertTrue(payload["home"])
        self.assertEqual(payload["breadcrumbs"][-1]["name"], root.name)
        self.assertEqual(payload["subfolder_count"], 2)
        # The client decides whether to show hidden folders.
        self.assertEqual(
            [(entry["name"], entry["hidden"]) for entry in payload["subfolders"]],
            [(".cache", True), ("album", False)],
        )

        # Counts are deferred so the grid renders first.
        album = payload["subfolders"][1]
        self.assertEqual(album["name"], "album")
        self.assertIsNone(album["file_count"])
        self.assertIsNone(album["captioned_count"])

        self.assertEqual(stats.status_code, 200)
        counted = next(
            entry for entry in stats.json()["subfolders"] if entry["path"] == album["path"]
        )
        self.assertEqual(counted["path"], album["path"])
        self.assertEqual(counted["file_count"], 2)
        self.assertEqual(counted["captioned_count"], 1)
        self.assertEqual(counted["duplicate_count"], 1)
        self.assertEqual(
            sorted(Path(entry["path"]).name for entry in counted["cover"]),
            ["done.png", "pending.png"],
        )

    def test_lists_video_without_reading_its_header(self) -> None:
        # Nothing parses a video.
        with TempMediaFolder() as root:
            write_mp4_video(root, sample_count=120, timescale=30_000, sample_delta=1_000)

            item = _listing(root)["items"][0]

        self.assertEqual(item["file"]["media_type"], "video")
        self.assertNotIn("fps", item["file"])

    def test_reports_whether_an_edited_video_can_still_be_reverted(self) -> None:
        with TempMediaFolder() as root:
            write_mp4_video(root, "plain.mp4")
            write_mp4_video(root, "edited.mp4")
            (root / "edited.mp4.bak").write_bytes(b"pristine-original")

            by_name = _items_by_name(root)

        self.assertEqual(sorted(by_name), ["edited.mp4", "plain.mp4"])
        self.assertTrue(by_name["edited.mp4"]["edit"]["has_backup"])
        self.assertFalse(by_name["plain.mp4"]["edit"]["has_backup"])

    def test_lists_gif_without_decoding_its_frames(self) -> None:
        # Otherwise opening a folder decodes every GIF.
        with TempMediaFolder() as root:
            write_gif(root, "loop.gif", frames=8)

            with patch("dataforge.assets.probe.animation_frames.animation_frame_count") as count:
                by_name = _items_by_name(root)

        count.assert_not_called()
        self.assertIn("loop.gif", by_name)

    def test_reports_caption_backup_presence(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "A plain caption.")

            before = _listing(root)
            run_backup_captions_job(root)
            after = _listing(root)

        self.assertFalse(before["has_caption_backup"])
        self.assertTrue(after["has_caption_backup"])

    def test_defaults_to_home_without_path_or_saved_folder(self) -> None:
        set_preference(LAST_FOLDER_KEY, "")

        response = client.get("/api/folders/contents")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["path"])

    def test_remembers_last_opened_folder(self) -> None:
        with TempMediaFolder() as root:
            _listing(root)

            second = client.get("/api/folders/contents")

        self.assertEqual(second.status_code, 200)
        self.assertEqual(second.json()["path"], str(root.resolve()))
        self.assertEqual(get_preference(LAST_FOLDER_KEY), str(root.resolve()))

    def test_a_prefetch_is_neither_remembered_nor_watched(self) -> None:
        with TempMediaFolder() as opened, TempMediaFolder() as hovered:
            _listing(opened)

            with patch.object(get_default_context().watch, "touch") as touch:
                response = client.get(
                    f"/api/folders/contents?path={quote(str(hovered))}&tab=tab-1&prefetch=true"
                )

            self.assertEqual(response.status_code, 200)
            # A hover must not push the open folder out.
            touch.assert_not_called()
            self.assertEqual(get_preference(LAST_FOLDER_KEY), str(opened.resolve()))

    def test_opening_a_folder_by_its_changes_remembers_it(self) -> None:
        with TempMediaFolder() as first, TempMediaFolder() as second:
            listed = _listing(second)
            _listing(first)
            since = listed["revision"]

            polled = client.get(f"/api/folders/changes?path={quote(str(second))}&since={since}")
            self.assertEqual(polled.status_code, 200)
            # A poll is not the user going back there.
            self.assertEqual(get_preference(LAST_FOLDER_KEY), str(first.resolve()))

            client.get(f"/api/folders/changes?path={quote(str(second))}&since={since}&opened=true")
            self.assertEqual(get_preference(LAST_FOLDER_KEY), str(second.resolve()))

    def test_returns_404_for_missing_folder(self) -> None:
        with TempMediaFolder() as root:
            missing = root / "does-not-exist"

            for route in ("contents", "subfolder-stats"):
                with self.subTest(route=route):
                    response = client.get(f"/api/folders/{route}?path={quote(str(missing))}")
                    self.assertEqual(response.status_code, 404)
                    self.assertEqual(
                        response.json(), {"detail": "Folder not found", "code": "folder_not_found"}
                    )

    def test_counts_folders_from_anywhere_and_leaves_out_missing_ones(self) -> None:
        with TempMediaFolder() as root, TempMediaFolder() as other:
            captioned = write_media(root, "alpha.png")
            captioned.with_suffix(".txt").write_text("A caption.", encoding="utf-8")
            write_media(root, "beta.png")
            write_media(other, "gamma.png")
            asked = [str(root), str(root / "gone"), str(other)]

            response = client.get("/api/folders/counts", params={"path": asked})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json()["folders"],
            [
                {"path": str(root), "file_count": 2, "captioned_count": 1},
                {"path": str(other), "file_count": 1, "captioned_count": 0},
            ],
        )

    def test_an_unreadable_folder_is_an_error_not_an_empty_listing(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "alpha.png")

            with patch("dataforge.library.snapshots.scan_folder", return_value=None):
                for route in ("contents", "changes"):
                    with self.subTest(route=route):
                        response = client.get(
                            f"/api/folders/{route}?path={quote(str(root))}&since=999999"
                        )
                        self.assertEqual(response.status_code, 503)

    def test_returns_400_when_path_is_a_file(self) -> None:
        with TempMediaFolder() as root:
            file_path = root / "file.txt"
            file_path.write_text("x", encoding="utf-8")

            response = client.get(f"/api/folders/contents?path={quote(str(file_path))}")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["detail"], "Path is not a directory")

    def test_reports_the_folder_own_sysprompt_and_whether_one_applies(self) -> None:
        with TempMediaFolder() as root:
            write_sysprompt(root, "# Describe scenes in detail.")
            child = root / "portraits"
            child.mkdir()

            own = _listing(root)
            inherited = _listing(child)

        self.assertEqual(own["items"], [])
        self.assertTrue(own["has_sysprompt"])
        self.assertTrue(own["sysprompt_applies"])
        self.assertFalse(inherited["has_sysprompt"])
        self.assertTrue(inherited["sysprompt_applies"])

    def test_reports_whether_the_folder_has_its_own_caption_rules(self) -> None:
        with TempMediaFolder() as root:
            child = root / "portraits"
            child.mkdir()
            write_caption_rules(root, "repeated_phrases: 4\n")

            own = _listing(root)
            inherited = _listing(child)

        self.assertTrue(own["has_caption_rules"])
        self.assertFalse(inherited["has_caption_rules"])

    def test_listing_skips_subfolder_counting_entirely(self) -> None:
        with TempMediaFolder() as root:
            album = root / "Album"
            album.mkdir()
            write_media(album, "one.png")

            clear_snapshots_for_tests()
            self.addCleanup(clear_snapshots_for_tests)
            with patch(
                "dataforge.library.snapshots.SnapshotService.summarize",
                side_effect=AssertionError("a folder listing must not count subfolder contents"),
            ):
                payload = _listing(root)

        self.assertEqual(payload["subfolders"][0]["name"], "Album")

    def test_subfolder_covers_follow_the_requested_order(self) -> None:
        with TempMediaFolder() as root:
            empty = SubfolderStatsResponse(folder=str(root.resolve()), subfolders=[])
            with patch(
                "dataforge.app.api.folder_contents.build_subfolder_stats_response",
                return_value=empty,
            ) as build:
                for params, expected in (
                    ({"path": str(root)}, "oldest"),
                    ({"path": str(root), "cover": "newest"}, "newest"),
                    ({"path": str(root), "cover": "starred"}, "starred"),
                ):
                    with self.subTest(cover=expected):
                        response = client.get("/api/folders/subfolder-stats", params=params)
                        self.assertEqual(response.status_code, 200)
                        self.assertEqual(build.call_args.args, (root.resolve(), expected))

            refused = client.get(
                "/api/folders/subfolder-stats", params={"path": str(root), "cover": "random"}
            )
            self.assertEqual(refused.status_code, 422)

    def test_folder_contents_survive_out_of_range_mtimes(self) -> None:
        from dataforge.assets.scan import scan_folder as real_scan

        with TempMediaFolder() as root:
            write_media(root, "ancient.png")

            def scan_with_pre_1970(folder: Path):
                scanned = real_scan(folder)
                assert scanned is not None
                for item in scanned.media:
                    object.__setattr__(item, "mtime", -1e12)
                    object.__setattr__(item, "ctime", -1e12)
                return scanned

            with patch("dataforge.library.snapshots.scan_folder", side_effect=scan_with_pre_1970):
                response = client.get("/api/folders/contents", params={"path": str(root)})

            self.assertEqual(response.status_code, 200)
            self.assertEqual(
                [item["file"]["name"] for item in response.json()["items"]], ["ancient.png"]
            )

    def test_reports_orphaned_staged_candidate_count(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "paired.jpg")
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            write_media(staging, "paired.png")
            write_media(staging, "orphan.jpg")
            (staging / "orphan.jpg.comfy.json").write_text(
                '{"preset": "Upscale", "source_name": "orphan.jpg"}', encoding="utf-8"
            )
            (staging / "notes.txt").write_text("ignored non-media", encoding="utf-8")

            payload = _listing(root)

        self.assertEqual(payload["orphaned_candidate_count"], 1)

    def test_staging_listing_populates_preset_from_sibling_comfy_sidecar(self) -> None:
        with TempMediaFolder() as root:
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            write_media(staging, "orphan.jpg")
            (staging / "orphan.jpg.comfy.json").write_text(
                '{"preset": "example_lanczos_2x", "source_name": "orphan.jpg"}',
                encoding="utf-8",
            )
            write_media(staging, "bare.jpg")

            payload = _listing(staging)

        by_name = {item["file"]["name"]: item for item in payload["items"]}
        self.assertFalse(by_name["orphan.jpg"]["candidate"]["has_candidate"])
        self.assertIsNone(by_name["orphan.jpg"]["candidate"]["name"])
        self.assertEqual(by_name["orphan.jpg"]["candidate"]["preset"], "example_lanczos_2x")
        self.assertIsNone(by_name["bare.jpg"]["candidate"]["preset"])


if __name__ == "__main__":
    unittest.main()

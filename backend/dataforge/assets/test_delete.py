from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.assets.candidate_pairing import candidate_sidecar_path
from dataforge.assets.constants import CAPTION_BACKUP_DIR_NAME, STAGING_DIR_NAME
from dataforge.assets.delete import (
    MediaReappearedError,
    delete_leftovers,
    delete_media_with_sidecars,
    restore_media_with_sidecars,
)
from dataforge.assets.stars import (
    folder_star_times,
    set_star_times,
    starred_at_text,
    starred_us_from_text,
)
from dataforge.modules.captions.files import issue_file_path
from dataforge.platform.files.trash import delete_path, restore_from_trash
from testing_fixtures import (
    TempMediaFolder,
    get_test_context,
    private_trash,
    write_media,
    write_mp4_video,
    write_txt_caption,
    write_wav,
)


def _ctx():
    return get_test_context()


def _fail_txt_only(path: Path, **_kwargs: object) -> None:
    if path.suffix == ".txt":
        raise OSError("locked")
    path.unlink(missing_ok=True)


#: The platforms whose trash runs here; macOS has no CI.
HAS_TRASH = sys.platform == "win32" or sys.platform.startswith("linux")


class DeletePathTests(unittest.TestCase):
    def test_without_a_trash_it_unlinks_permanently(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")

            self.assertFalse(delete_path(media, trash=_ctx().trash))

            self.assertFalse(media.exists())

    @unittest.skipUnless(sys.platform == "win32", "Recycle Bin is a Windows concern")
    def test_windows_routes_through_recycle_bin(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")

            with (
                private_trash(),
                patch("dataforge.platform.files.trash._send_to_recycle_bin") as recycle,
            ):
                delete_path(media, trash=_ctx().trash)

            recycle.assert_called_once_with(media)
            # Helper under test must not also unlink; the recycle call owns removal.
            self.assertTrue(media.exists())


class DeleteMediaWithSidecarsTests(unittest.TestCase):
    def test_deletes_media_caption_and_issue_sidecars(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "Golden hour.")
            json_caption = media.with_suffix(".json")
            json_caption.write_text('{"description":"JSON"}', encoding="utf-8")
            issue = issue_file_path(media)
            issue.write_text('{"issues":[]}', encoding="utf-8")

            with patch("dataforge.assets.changes.delete_path") as mock_delete:
                result = delete_media_with_sidecars(media, changes=_ctx().changes)

            deleted_paths = [call.args[0] for call in mock_delete.call_args_list]
            self.assertEqual(deleted_paths[0], media)
            self.assertEqual(
                set(deleted_paths[1:]),
                {
                    media.with_suffix(".txt"),
                    json_caption,
                    issue,
                },
            )
            self.assertEqual(result["path"], str(media))
            self.assertEqual(
                set(result["deleted"]),
                {"sunset.png", "sunset.txt", "sunset.json", "sunset.png.issue.json"},
            )

    def test_main_file_failure_propagates(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")

            with patch(
                "dataforge.assets.changes.delete_path",
                side_effect=OSError("access denied"),
            ):
                with self.assertRaises(OSError) as ctx:
                    delete_media_with_sidecars(media, changes=_ctx().changes)

            self.assertIn("Failed to delete sunset.png", str(ctx.exception))

    def test_a_sidecar_that_cannot_be_deleted_is_reported_as_retained(self) -> None:
        """The response must say so when the caption stays behind."""
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            caption = write_txt_caption(media, "caption")

            with patch("dataforge.assets.changes.delete_path", side_effect=_fail_txt_only):
                result = delete_media_with_sidecars(media, changes=_ctx().changes)

            self.assertEqual(result["deleted"], ["sunset.png"])
            self.assertEqual(result["retained"], [{"path": str(caption), "message": "locked"}])

    def test_a_retained_sidecar_can_be_cleaned_up_once_it_is_free(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            caption = write_txt_caption(media, "caption")
            with patch("dataforge.assets.changes.delete_path", side_effect=_fail_txt_only):
                delete_media_with_sidecars(media, changes=_ctx().changes)

            with patch("dataforge.assets.changes.delete_path", lambda path, **_kw: path.unlink()):
                result = delete_leftovers(media, [caption], changes=_ctx().changes)

            self.assertEqual(result["deleted"], ["sunset.txt"])
            self.assertEqual(result["retained"], [])
            self.assertFalse(caption.exists())

    def test_cleanup_refuses_a_caption_a_sibling_still_shares(self) -> None:
        with TempMediaFolder() as root:
            caption = write_txt_caption(write_media(root, "scene.png"), "caption")

            with self.assertRaises(ValueError):
                delete_leftovers(root / "scene.jpg", [caption], changes=_ctx().changes)

            self.assertTrue(caption.exists())

    def test_cleanup_refuses_once_the_media_is_back(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            caption = write_txt_caption(media, "caption")

            with self.assertRaises(MediaReappearedError):
                delete_leftovers(media, [caption], changes=_ctx().changes)

    def test_a_stale_copy_from_a_failed_publish_goes_too(self) -> None:
        """A folder sweep would move it back onto the deleted name."""
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            stale = root / "sunset.png.edit-stale"
            stale.write_bytes(b"previous")

            with patch("dataforge.assets.changes.delete_path", lambda path, **_kw: path.unlink()):
                delete_media_with_sidecars(media, changes=_ctx().changes)

            self.assertFalse(stale.exists())


class DeleteVideoEditSidecarTests(unittest.TestCase):
    def test_deleting_a_video_takes_its_original_and_its_edit_spec(self) -> None:
        """A backup left behind is an original nothing in the app can reach again."""
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            backup = root / "clip.mp4.bak"
            backup.write_bytes(b"pristine-original")
            spec = root / "clip.mp4.edit.json"
            spec.write_text("{}", encoding="utf-8")

            result = delete_media_with_sidecars(media, changes=_ctx().changes)

            self.assertEqual(
                set(result["deleted"]), {"clip.mp4", "clip.mp4.bak", "clip.mp4.edit.json"}
            )
            self.assertFalse(backup.exists())
            self.assertFalse(spec.exists())


class DeleteNameLinkedFilesTests(unittest.TestCase):
    def test_deletes_the_backup_caption_and_staged_candidate(self) -> None:
        # Left behind, a later file of the same name would inherit both.
        with TempMediaFolder() as root:
            media = write_media(root, "photo.jpg")
            backup = root / CAPTION_BACKUP_DIR_NAME / "photo.txt"
            backup.parent.mkdir()
            backup.write_text("Original.", encoding="utf-8")
            (root / STAGING_DIR_NAME).mkdir()
            candidate = write_media(root / STAGING_DIR_NAME, "photo.png")
            record = candidate_sidecar_path(candidate)
            record.write_text("{}", encoding="utf-8")
            unrelated = write_media(root / STAGING_DIR_NAME, "other.png")

            delete_media_with_sidecars(media, changes=_ctx().changes)

            self.assertFalse(backup.exists())
            self.assertFalse(candidate.exists())
            self.assertFalse(record.exists())
            self.assertTrue(unrelated.is_file())


class SharedStemDeleteTests(unittest.TestCase):
    def test_a_sibling_keeps_the_caption_they_share(self) -> None:
        with TempMediaFolder() as root:
            jpg = write_media(root, "item.jpg")
            png = write_media(root, "item.png")
            caption = write_txt_caption(png, "Shared.")

            delete_media_with_sidecars(jpg, changes=_ctx().changes)

            self.assertFalse(jpg.exists())
            self.assertEqual(caption.read_text(encoding="utf-8"), "Shared.")

    def test_an_audio_sibling_keeps_the_caption_they_share(self) -> None:
        with TempMediaFolder() as root:
            cover = write_media(root, "song.png")
            write_wav(root, "song.wav")
            caption = write_txt_caption(cover, "Shared.")

            delete_media_with_sidecars(cover, changes=_ctx().changes)

            self.assertEqual(caption.read_text(encoding="utf-8"), "Shared.")

    def test_the_last_owner_takes_the_caption_with_it(self) -> None:
        with TempMediaFolder() as root:
            png = write_media(root, "item.png")
            caption = write_txt_caption(png, "Mine.")

            delete_media_with_sidecars(png, changes=_ctx().changes)

            self.assertFalse(caption.exists())


@unittest.skipUnless(HAS_TRASH, "needs a trash this test can use")
class RestoreMediaWithSidecarsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(private_trash())

    def test_a_delete_reports_what_it_recycled_and_undoes_it(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            caption = write_txt_caption(media, "Golden hour.")

            deleted = delete_media_with_sidecars(media, changes=_ctx().changes)
            self.assertEqual(deleted["recycled"], [str(media), str(caption)])

            media_path, *files = deleted["recycled"]
            result = restore_media_with_sidecars(
                Path(media_path), [Path(raw) for raw in files], changes=_ctx().changes
            )

            self.assertEqual(
                result, {"restored": [str(media), str(caption)], "missing": [], "failed": []}
            )
            self.assertEqual(caption.read_text(encoding="utf-8"), "Golden hour.")

    def test_an_undone_delete_gives_the_star_back(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            starred_us = 1_700_000_000_000_000
            set_star_times(_ctx().db, {media: starred_us})

            deleted = delete_media_with_sidecars(media, changes=_ctx().changes)
            self.assertEqual(deleted["starred_at"], starred_at_text(starred_us))
            self.assertEqual(folder_star_times(_ctx().db, root), {})

            restore_media_with_sidecars(
                media, [], starred_us_from_text(deleted["starred_at"]), changes=_ctx().changes
            )

            self.assertEqual(list(folder_star_times(_ctx().db, root).values()), [starred_us])

    def test_restores_only_files_of_the_restored_media(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            other = write_media(root, "beach.png")
            delete_media_with_sidecars(media, changes=_ctx().changes)
            delete_path(other, trash=_ctx().trash)

            result = restore_media_with_sidecars(media, [other], changes=_ctx().changes)

            self.assertEqual(result["restored"], [str(media)])
            self.assertEqual([entry["path"] for entry in result["failed"]], [str(other)])
            self.assertFalse(other.exists())
            # Taken back out of the real bin on Windows.
            self.assertTrue(restore_from_trash(other, trash=_ctx().trash))

    def test_reports_media_the_bin_no_longer_holds(self) -> None:
        with TempMediaFolder() as root:
            media = root / "gone.png"

            result = restore_media_with_sidecars(media, [], changes=_ctx().changes)

            self.assertEqual(result, {"restored": [], "missing": [str(media)], "failed": []})


class RecycledListTests(unittest.TestCase):
    def test_permanent_deletes_report_nothing_recyclable(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")

            result = delete_media_with_sidecars(media, changes=_ctx().changes)

            self.assertEqual(result["recycled"], [])


if __name__ == "__main__":
    unittest.main()

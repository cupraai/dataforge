from __future__ import annotations

import os
import shutil
import unittest
from functools import partial
from urllib.parse import quote

from dataforge.app.api._test_client import client, context
from dataforge.assets.constants import (
    CAPTION_BACKUP_DIR_NAME,
    CAPTION_RULES_FILENAME,
    STAGING_DIR_NAME,
    SYSPROMPT_FILENAME,
    WATERMARK_DIR_NAME,
)
from dataforge.modules.captions.operations.backup_captions import (
    run_backup_captions_job as _run_backup_captions_job,
)
from testing_fixtures import (
    TempMediaFolder,
    write_media,
    write_txt_caption,
)

run_backup_captions_job = partial(_run_backup_captions_job, changes=context.changes)


def clear_snapshots_for_tests() -> None:
    context.snapshots.clear()


class FolderChangesTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_snapshots_for_tests()

    def _listing(self, root) -> dict:
        return client.get(f"/api/folders/contents?path={quote(str(root))}").json()

    def _changes(self, root, since: int) -> dict:
        return client.get(f"/api/folders/changes?path={quote(str(root))}&since={since}").json()

    def test_an_unchanged_folder_reports_nothing(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            listed = self._listing(root)

            changes = self._changes(root, listed["revision"])

            self.assertFalse(changes["full"])
            self.assertEqual(changes["changed"], [])
            self.assertEqual(changes["removed"], [])
            self.assertEqual(changes["revision"], listed["revision"])

    def test_a_rewritten_caption_returns_only_that_item(self) -> None:
        """One caption changing must not cost a whole folder."""
        with TempMediaFolder() as root:
            edited = write_media(root, "edited.png")
            write_media(root, "untouched.png")
            write_media(root, "also-untouched.png")
            listed = self._listing(root)

            write_txt_caption(edited, "A newly written caption for this one file.")

            changes = self._changes(root, listed["revision"])

            self.assertFalse(changes["full"])
            self.assertEqual([item["file"]["name"] for item in changes["changed"]], ["edited.png"])
            self.assertEqual(
                changes["changed"][0]["caption"]["description"],
                "A newly written caption for this one file.",
            )
            self.assertEqual(changes["removed"], [])

    def test_a_new_file_arrives_in_changed(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "first.png")
            listed = self._listing(root)

            write_media(root, "second.png")

            changes = self._changes(root, listed["revision"])

            self.assertFalse(changes["full"])
            self.assertEqual([item["file"]["name"] for item in changes["changed"]], ["second.png"])

    def test_a_deleted_file_is_reported_by_path(self) -> None:
        with TempMediaFolder() as root:
            doomed = write_media(root, "doomed.png")
            write_media(root, "survivor.png")
            listed = self._listing(root)

            doomed.unlink()

            changes = self._changes(root, listed["revision"])

            self.assertFalse(changes["full"])
            self.assertEqual(changes["changed"], [])
            self.assertEqual(changes["removed"], [str(root.resolve() / "doomed.png")])

    def test_an_unknown_baseline_asks_for_a_full_reload(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            self._listing(root)

            changes = self._changes(root, 999999999)

            self.assertTrue(changes["full"])
            self.assertGreater(changes["revision"], 0)

    def test_cleared_snapshots_like_a_restart_ask_for_a_full_reload(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            listed = self._listing(root)
            clear_snapshots_for_tests()

            changes = self._changes(root, listed["revision"])

            self.assertTrue(changes["full"])
            self.assertGreater(changes["revision"], listed["revision"])

    def test_dropped_events_fold_multiple_steps_and_stale_subfolders(self) -> None:
        with TempMediaFolder() as root:
            alpha = write_media(root, "alpha.png")
            beta = write_media(root, "beta.png")
            (root / STAGING_DIR_NAME).mkdir()
            listed = self._listing(root)

            # Step 1: add gamma and stage candidate for alpha.
            gamma = write_media(root, "gamma.png")
            write_media(root / STAGING_DIR_NAME, "alpha.png")
            step1 = self._changes(root, listed["revision"])
            self.assertFalse(step1["full"])

            # Step 2: remove gamma (cancels add) and delete beta.
            gamma.unlink()
            beta.unlink()
            step2 = self._changes(root, step1["revision"])
            self.assertFalse(step2["full"])

            # Client missed step1 and asks directly from the original listing revision.
            merged = self._changes(root, listed["revision"])
            self.assertFalse(merged["full"])
            self.assertEqual(merged["revision"], step2["revision"])
            self.assertEqual([item["file"]["name"] for item in merged["changed"]], [alpha.name])
            self.assertEqual(merged["removed"], [str(root.resolve() / "beta.png")])
            self.assertEqual(merged["stale_subfolders"], [str(root / STAGING_DIR_NAME)])

    def test_no_baseline_at_all_asks_for_a_full_reload(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")

            changes = client.get(f"/api/folders/changes?path={quote(str(root))}").json()

            self.assertTrue(changes["full"])

    def test_a_new_candidate_returns_only_that_item(self) -> None:
        """Staging is a child directory."""
        with TempMediaFolder() as root:
            write_media(root, "upscaled.png")
            write_media(root, "untouched.png")
            (root / STAGING_DIR_NAME).mkdir()
            listed = self._listing(root)

            write_media(root / STAGING_DIR_NAME, "upscaled.png")

            changes = self._changes(root, listed["revision"])

            self.assertFalse(changes["full"])
            self.assertEqual(
                [item["file"]["name"] for item in changes["changed"]], ["upscaled.png"]
            )
            self.assertTrue(changes["changed"][0]["candidate"]["has_candidate"])
            self.assertEqual(changes["removed"], [])

    def test_a_png_candidate_for_a_jpeg_source_arrives_in_changes(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.jpg")
            write_media(root, "untouched.png")
            (root / STAGING_DIR_NAME).mkdir()
            listed = self._listing(root)

            write_media(root / STAGING_DIR_NAME, "photo.png")

            changes = self._changes(root, listed["revision"])

            self.assertFalse(changes["full"])
            self.assertEqual([item["file"]["name"] for item in changes["changed"]], ["photo.jpg"])
            self.assertTrue(changes["changed"][0]["candidate"]["has_candidate"])
            self.assertEqual(changes["changed"][0]["candidate"]["name"], "photo.png")
            self.assertNotEqual(changes["revision"], listed["revision"])

    def test_a_new_candidate_marks_the_staging_counts_stale(self) -> None:
        """Staging's counts must be named or its card goes stale."""
        with TempMediaFolder() as root:
            write_media(root, "upscaled.png")
            (root / STAGING_DIR_NAME).mkdir()
            listed = self._listing(root)
            unchanged = self._changes(root, listed["revision"])

            write_media(root / STAGING_DIR_NAME, "upscaled.png")

            changes = self._changes(root, listed["revision"])

            self.assertEqual(unchanged["stale_subfolders"], [])
            self.assertFalse(changes["full"])
            self.assertEqual(changes["stale_subfolders"], [str(root / STAGING_DIR_NAME)])

    def test_an_unpaired_staged_file_still_marks_the_staging_counts_stale(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            (root / STAGING_DIR_NAME).mkdir()
            # Only the folder's mtime sees an unpaired file.
            os.utime(root / STAGING_DIR_NAME, (1_000_000_000, 1_000_000_000))
            listed = self._listing(root)

            write_media(root / STAGING_DIR_NAME, "orphan.png")

            changes = self._changes(root, listed["revision"])

            self.assertFalse(changes["full"])
            self.assertNotEqual(changes["revision"], listed["revision"])
            self.assertEqual(changes["changed"], [])
            self.assertEqual(changes["stale_subfolders"], [str(root / STAGING_DIR_NAME)])
            self.assertEqual(changes["orphaned_candidate_count"], 1)

    def test_orphan_candidate_lifecycle_updates_count_in_changes(self) -> None:
        with TempMediaFolder() as root:
            source = write_media(root, "paired.jpg")
            staging = root / STAGING_DIR_NAME
            staging.mkdir()
            staged = write_media(staging, "paired.jpg")
            listed = self._listing(root)
            self.assertEqual(listed["orphaned_candidate_count"], 0)

            # Deleting the source leaves the staged file orphaned.
            source.unlink()
            orphaned = self._changes(root, listed["revision"])
            self.assertFalse(orphaned["full"])
            self.assertEqual(orphaned["orphaned_candidate_count"], 1)

            # Removing the orphaned staged candidate clears the count incrementally.
            staged.unlink()
            cleared = self._changes(root, orphaned["revision"])
            self.assertFalse(cleared["full"])
            self.assertEqual(cleared["changed"], [])
            self.assertEqual(cleared["removed"], [])
            self.assertEqual(cleared["orphaned_candidate_count"], 0)

    def test_a_new_watermarked_copy_returns_only_its_source(self) -> None:
        """The copy lives in a child directory, so its counts are named stale too."""
        with TempMediaFolder() as root:
            write_media(root, "marked.png")
            write_media(root, "untouched.png")
            (root / WATERMARK_DIR_NAME).mkdir()
            listed = self._listing(root)

            write_media(root / WATERMARK_DIR_NAME, "marked.png")

            changes = self._changes(root, listed["revision"])

            self.assertFalse(changes["full"])
            self.assertEqual([item["file"]["name"] for item in changes["changed"]], ["marked.png"])
            self.assertTrue(changes["changed"][0]["edit"]["has_watermarked_copy"])
            self.assertEqual(changes["stale_subfolders"], [str(root / WATERMARK_DIR_NAME)])

    def test_a_new_subfolder_asks_for_a_full_reload(self) -> None:
        """Subfolders are not part of a delta."""
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            listed = self._listing(root)

            (root / "album").mkdir()

            changes = self._changes(root, listed["revision"])

            self.assertTrue(changes["full"])

    def test_new_caption_rules_ask_for_a_full_reload(self) -> None:
        """Only a full reload refreshes has_caption_rules."""
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            listed = self._listing(root)

            (root / CAPTION_RULES_FILENAME).write_text("repeated_phrases: 4\n", encoding="utf-8")

            changes = self._changes(root, listed["revision"])

            self.assertTrue(changes["full"])

    def test_editing_an_inherited_instruction_file_asks_for_a_full_reload(self) -> None:
        """A parent's prompt and rules apply here."""
        with TempMediaFolder() as root:
            child = root / "album"
            child.mkdir()
            write_media(child, "photo.png")
            (root / SYSPROMPT_FILENAME).write_text("# Describe the scene.", encoding="utf-8")
            (root / CAPTION_RULES_FILENAME).write_text("repeated_phrases: 4\n", encoding="utf-8")
            edits = {
                SYSPROMPT_FILENAME: "# Describe the morning light.",
                CAPTION_RULES_FILENAME: "repeated_phrases: 4\ncolour: blue\n",
            }

            for name, text in edits.items():
                with self.subTest(name):
                    listed = self._listing(child)
                    (root / name).write_text(text, encoding="utf-8")

                    changes = self._changes(child, listed["revision"])

                    self.assertTrue(changes["full"])

    def test_a_new_caption_backup_asks_for_a_full_reload(self) -> None:
        """The backup lives in a skipped folder."""
        with TempMediaFolder() as root:
            write_txt_caption(write_media(root, "photo.png"), "A plain caption.")
            listed = self._listing(root)

            run_backup_captions_job(root)

            changes = self._changes(root, listed["revision"])
            self.assertTrue(changes["full"])
            self.assertNotEqual(changes["revision"], listed["revision"])
            self.assertTrue(self._listing(root)["has_caption_backup"])

    def test_losing_the_caption_backup_asks_for_a_full_reload(self) -> None:
        with TempMediaFolder() as root:
            write_txt_caption(write_media(root, "photo.png"), "A plain caption.")
            run_backup_captions_job(root)
            listed = self._listing(root)

            shutil.rmtree(root / CAPTION_BACKUP_DIR_NAME)

            changes = self._changes(root, listed["revision"])
            self.assertTrue(changes["full"])
            self.assertFalse(self._listing(root)["has_caption_backup"])

    def test_a_parent_system_prompt_asks_the_subfolder_for_a_full_reload(self) -> None:
        """An inherited prompt decides sysprompt_applies."""
        with TempMediaFolder() as root:
            album = root / "album"
            album.mkdir()
            write_media(album, "photo.png")
            listed = self._listing(album)

            (root / SYSPROMPT_FILENAME).write_text("# Describe the photo.", encoding="utf-8")

            changes = self._changes(album, listed["revision"])
            self.assertTrue(changes["full"])
            self.assertTrue(self._listing(album)["sysprompt_applies"])

    def test_the_returned_revision_becomes_the_next_baseline(self) -> None:
        with TempMediaFolder() as root:
            edited = write_media(root, "photo.png")
            listed = self._listing(root)

            write_txt_caption(edited, "A newly written caption for this one file.")
            first = self._changes(root, listed["revision"])

            second = self._changes(root, first["revision"])

            self.assertFalse(second["full"])
            self.assertEqual(second["changed"], [])


if __name__ == "__main__":
    unittest.main()

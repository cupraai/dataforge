from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import os
import sys
import time
import unittest
from collections.abc import Generator
from contextlib import contextmanager, suppress
from pathlib import Path
from unittest.mock import patch

from dataforge.assets import edit_state as edit_sidecars
from dataforge.assets.claims import ClaimRegistry
from dataforge.modules.editing.wire import (
    AutoAdjust,
    ColorAdjust,
    EditCropRect,
    ImageEditSpec,
    VideoEditSpec,
)
from testing_fixtures import (
    ProcessKilled,
    TempMediaFolder,
    claimed_elsewhere,
    create_test_changes,
    write_edit_backup,
    write_edit_spec,
    write_media,
    write_mp4_video,
)

_CLAIMS = ClaimRegistry()
_CHANGES = create_test_changes(claims=_CLAIMS)


def _publish(media: Path, data: bytes, spec: ImageEditSpec | VideoEditSpec) -> None:
    """What a render does once it has its output: a temp file published with its spec."""
    temp = edit_sidecars.temp_path_for(media)
    temp.write_bytes(data)
    with _CHANGES.begin([media], "render") as change:
        edit_sidecars.publish_with_spec(media, spec, claims=_CLAIMS, change=change)


@contextmanager
def _killed_at_the_publish() -> Generator[None]:
    """Dies as the file would move into place; ``finally`` cleanups do not run in a real kill."""
    with (
        patch("dataforge.assets.edit_state.publish_replacing", side_effect=ProcessKilled),
        patch("dataforge.assets.edit_state.unlink_quietly"),
        suppress(ProcessKilled),
    ):
        yield


def _publish_killed_before_the_file_lands(media: Path, data: bytes, spec: ImageEditSpec) -> None:
    """A render killed between writing its record and moving its file into place."""
    temp = edit_sidecars.temp_path_for(media)
    temp.write_bytes(data)
    with _CHANGES.begin([media], "render") as change, _killed_at_the_publish():
        edit_sidecars.publish_with_spec(media, spec, claims=_CLAIMS, change=change)


def _replace_externally(media: Path, data: bytes) -> None:
    """Another program writing the file: new bytes, and a time the published record never saw."""
    media.write_bytes(data)
    stat = media.stat()
    os.utime(media, ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_000_000_000))


class EditRecordTests(unittest.TestCase):
    def test_a_published_spec_reads_back_unchanged(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            spec = VideoEditSpec(
                trim_start=1.0,
                trim_end=5.0,
                speed=2.0,
                scale=0.5,
                crop=EditCropRect(x=0.1, y=0.1, width=0.8, height=0.8),
            )

            _publish(media, b"rendered", spec)

            self.assertEqual(edit_sidecars.read_spec(media, VideoEditSpec), spec)

    def test_auto_keeps_manual_values_for_a_reopened_adjustment_at_its_limit(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            spec = ImageEditSpec(
                adjust=ColorAdjust(exposure=1.0),
                auto_adjust=AutoAdjust(
                    amount=0.5,
                    suggestion=ColorAdjust(exposure=0.2),
                    base=ColorAdjust(exposure=0.95),
                ),
            )
            write_edit_spec(media, spec)
            self.assertEqual(edit_sidecars.read_spec(media, ImageEditSpec), spec)

    def test_an_unedited_file_has_no_spec(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            self.assertIsNone(edit_sidecars.read_spec(media, VideoEditSpec))

    def test_an_unreadable_record_is_ignored_rather_than_raised(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            edit_sidecars.edit_spec_path(media).write_text("{not json", encoding="utf-8")

            with self.assertLogs(edit_sidecars.logger, level="WARNING"):
                self.assertIsNone(edit_sidecars.read_spec(media, VideoEditSpec))

    def test_writing_without_a_claim_is_refused(self) -> None:
        """Every writer claims first; a publish outside one could race a delete."""
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            temp = edit_sidecars.temp_path_for(media)
            temp.write_bytes(b"rendered")

            with self.assertRaises(RuntimeError):
                with _CHANGES.begin([media], "render") as change:
                    with patch.object(_CLAIMS, "holds_claim", return_value=False):
                        edit_sidecars.publish_with_spec(
                            media, ImageEditSpec(rotate=90), claims=_CLAIMS, change=change
                        )

    def test_a_failed_publish_rolls_back_the_spec(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            with patch(
                "dataforge.assets.edit_state.publish_replacing", side_effect=OSError("denied")
            ):
                with self.assertRaises(OSError):
                    _publish(media, b"first", ImageEditSpec(rotate=90))
            self.assertFalse(edit_sidecars.edit_spec_path(media).exists())

            _publish(media, b"first", ImageEditSpec(rotate=90))
            with patch(
                "dataforge.assets.edit_state.publish_replacing", side_effect=OSError("denied")
            ):
                with self.assertRaises(OSError):
                    _publish(media, b"second", ImageEditSpec(rotate=180))
            self.assertEqual(
                edit_sidecars.read_spec(media, ImageEditSpec), ImageEditSpec(rotate=90)
            )


class SidecarPathTests(unittest.TestCase):
    def test_the_backup_and_spec_keep_the_whole_filename(self) -> None:
        """A photo.jpg and a photo.png in one folder must share neither."""
        with TempMediaFolder() as root:
            names = {
                path.name
                for media in (root / "photo.jpg", root / "photo.png")
                for path in (
                    edit_sidecars.backup_path_for(media),
                    edit_sidecars.edit_spec_path(media),
                )
            }
            self.assertEqual(
                names,
                {"photo.jpg.bak", "photo.png.bak", "photo.jpg.edit.json", "photo.png.edit.json"},
            )

    def test_the_temp_and_stale_names_end_on_a_non_media_suffix(self) -> None:
        """folder_scan classifies on the last suffix alone, so neither may look like media."""
        with TempMediaFolder() as root:
            for path in (
                edit_sidecars.temp_path_for(root / "clip.mp4"),
                edit_sidecars.stale_path_for(root / "clip.mp4"),
            ):
                self.assertNotIn(path.suffix.lower(), {".mp4", ".jpg", ".png"})

    def test_edits_render_from_the_backup_once_there_is_one(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.jpg")
            self.assertEqual(edit_sidecars.original_path_for(media), media)

            write_edit_backup(media)
            self.assertEqual(
                edit_sidecars.original_path_for(media), edit_sidecars.backup_path_for(media)
            )


class BeginEditTests(unittest.TestCase):
    def test_the_first_edit_stores_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            original = media.read_bytes()

            with _CHANGES.begin([media], "render") as change:
                start = edit_sidecars.begin_edit(media, claims=_CLAIMS, change=change)

            self.assertEqual(start.source.name, "clip.mp4.bak")
            self.assertEqual(start.source.read_bytes(), original)
            self.assertEqual(media.read_bytes(), original)
            self.assertFalse(start.adopted)

    def test_an_existing_backup_is_never_rewritten(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")
            backup = write_edit_backup(media, b"the-real-original")

            with _CHANGES.begin([media], "render") as change:
                edit_sidecars.begin_edit(media, claims=_CLAIMS, change=change)

            self.assertEqual(backup.read_bytes(), b"the-real-original")

    def test_a_failed_copy_leaves_no_partial_backup(self) -> None:
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "clip.mp4")

            with (
                _CHANGES.begin([media], "render") as change,
                patch("dataforge.assets.edit_state.shutil.copy2", side_effect=OSError("disk full")),
                self.assertRaises(OSError),
            ):
                edit_sidecars.begin_edit(media, claims=_CLAIMS, change=change)

            self.assertFalse(edit_sidecars.backup_path_for(media).exists())
            self.assertEqual(list(root.glob("*-tmp")), [])


class ExternalReplacementTests(unittest.TestCase):
    def _edited(self, root: Path) -> Path:
        media = write_media(root, "sunset.png")
        write_edit_backup(media, b"pristine-original")
        _publish(media, b"rendered", ImageEditSpec(rotate=90))
        return media

    def test_a_file_this_app_published_keeps_its_edit_state(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)

            self.assertTrue(edit_sidecars.has_backup(media))
            self.assertEqual(
                edit_sidecars.read_spec(media, ImageEditSpec), ImageEditSpec(rotate=90)
            )

    def test_a_replaced_file_reads_as_unedited_without_anything_changing(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            _replace_externally(media, b"replacement")

            self.assertFalse(edit_sidecars.has_backup(media))
            self.assertIsNone(edit_sidecars.read_spec(media, ImageEditSpec))
            self.assertEqual(edit_sidecars.original_path_for(media), media)
            self.assertTrue(edit_sidecars.backup_path_for(media).exists())

    def test_the_next_edit_adopts_the_replacement_as_its_original(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            _replace_externally(media, b"replacement")

            with patch(
                "dataforge.assets.edit_state.delete_path", lambda path, **_kw: path.unlink()
            ):
                with _CHANGES.begin([media], "render") as change:
                    start = edit_sidecars.begin_edit(media, claims=_CLAIMS, change=change)

            self.assertTrue(start.adopted)
            self.assertEqual(start.source.read_bytes(), b"replacement")
            self.assertFalse(edit_sidecars.edit_spec_path(media).exists())

    def test_a_revert_of_a_replaced_file_keeps_the_replacement(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            _replace_externally(media, b"replacement")

            with patch(
                "dataforge.assets.edit_state.delete_path", lambda path, **_kw: path.unlink()
            ):
                with _CHANGES.begin([media], "render") as change:
                    reverted = edit_sidecars.restore_backup(media, claims=_CLAIMS, change=change)

            self.assertFalse(reverted)
            self.assertEqual(media.read_bytes(), b"replacement")
            self.assertFalse(edit_sidecars.backup_path_for(media).exists())

    def test_an_in_app_rewrite_keeps_the_lineage(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            rewritten = root / "stripped.png"
            rewritten.write_bytes(b"metadata stripped")

            with _CHANGES.begin([media], "strip") as change:
                edit_sidecars.publish_rewrite(rewritten, media, claims=_CLAIMS, change=change)

            self.assertEqual(media.read_bytes(), b"metadata stripped")
            self.assertTrue(edit_sidecars.has_backup(media))
            self.assertEqual(
                edit_sidecars.read_spec(media, ImageEditSpec), ImageEditSpec(rotate=90)
            )

    def test_a_rewrite_of_a_replaced_file_does_not_claim_the_old_original(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            _replace_externally(media, b"replacement")
            rewritten = root / "stripped.png"
            rewritten.write_bytes(b"replacement, stripped")

            with _CHANGES.begin([media], "strip") as change:
                edit_sidecars.publish_rewrite(rewritten, media, claims=_CLAIMS, change=change)

            self.assertEqual(media.read_bytes(), b"replacement, stripped")
            self.assertFalse(edit_sidecars.has_backup(media))

    def test_a_rewrite_killed_before_the_file_lands_is_finished_by_the_next_edit(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            rewritten = root / "stripped.png"
            rewritten.write_bytes(b"metadata stripped")
            with _CHANGES.begin([media], "strip") as change, _killed_at_the_publish():
                edit_sidecars.publish_rewrite(rewritten, media, claims=_CLAIMS, change=change)

            with (
                _CHANGES.begin([media], "render") as change,
                self.assertLogs(edit_sidecars.logger, "WARNING"),
            ):
                start = edit_sidecars.begin_edit(media, claims=_CLAIMS, change=change)

            self.assertFalse(start.adopted)
            self.assertEqual(media.read_bytes(), b"metadata stripped")
            self.assertEqual(start.source.read_bytes(), b"pristine-original")

    def test_a_backup_without_a_record_is_trusted(self) -> None:
        """Nothing says the file changed, so the original stays the one to render from."""
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            backup = write_edit_backup(media, b"pristine-original")

            with _CHANGES.begin([media], "render") as change:
                start = edit_sidecars.begin_edit(media, claims=_CLAIMS, change=change)

            self.assertFalse(start.adopted)
            self.assertEqual(start.source, backup)


class CutOffPublishTests(unittest.TestCase):
    """A process killed mid-publish must never cost the file its original."""

    def _edited(self, root: Path) -> Path:
        media = write_media(root, "sunset.png")
        write_edit_backup(media, b"pristine-original")
        _publish(media, b"first render", ImageEditSpec(rotate=90))
        return media

    def test_the_cut_off_edit_still_reads_as_edited(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            _publish_killed_before_the_file_lands(
                media, b"second render", ImageEditSpec(rotate=180)
            )

            self.assertTrue(edit_sidecars.has_backup(media))
            self.assertEqual(
                edit_sidecars.original_path_for(media), edit_sidecars.backup_path_for(media)
            )
            self.assertEqual(
                edit_sidecars.read_spec(media, ImageEditSpec), ImageEditSpec(rotate=180)
            )

    def test_the_next_edit_finishes_the_publish_instead_of_adopting_it(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            _publish_killed_before_the_file_lands(
                media, b"second render", ImageEditSpec(rotate=180)
            )

            with (
                _CHANGES.begin([media], "render") as change,
                self.assertLogs(edit_sidecars.logger, "WARNING"),
            ):
                start = edit_sidecars.begin_edit(media, claims=_CLAIMS, change=change)

            self.assertFalse(start.adopted)
            self.assertEqual(media.read_bytes(), b"second render")
            self.assertEqual(start.source.read_bytes(), b"pristine-original")
            self.assertFalse(edit_sidecars.temp_path_for(media).exists())

    def test_a_revert_after_the_cut_off_edit_restores_the_original(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            _publish_killed_before_the_file_lands(
                media, b"second render", ImageEditSpec(rotate=180)
            )

            with (
                _CHANGES.begin([media], "render") as change,
                self.assertLogs(edit_sidecars.logger, "WARNING"),
            ):
                self.assertTrue(edit_sidecars.restore_backup(media, claims=_CLAIMS, change=change))

            self.assertEqual(media.read_bytes(), b"pristine-original")

    def test_a_sweep_finishes_the_publish_whose_live_file_was_parked(self) -> None:
        """Killed between parking the live file and moving the render in: only the stale copy."""
        with TempMediaFolder() as root:
            media = self._edited(root)
            _publish_killed_before_the_file_lands(
                media, b"second render", ImageEditSpec(rotate=180)
            )
            os.replace(media, edit_sidecars.stale_path_for(media))

            with self.assertLogs(edit_sidecars.logger, "WARNING"):
                edit_sidecars.sweep_edit_temp_files(root, claims=_CLAIMS)

            self.assertEqual(media.read_bytes(), b"second render")
            self.assertFalse(edit_sidecars.stale_path_for(media).exists())
            self.assertTrue(edit_sidecars.has_backup(media))

    def test_a_cut_off_publish_of_a_busy_file_is_left_to_its_owner(self) -> None:
        with TempMediaFolder() as root:
            media = self._edited(root)
            _publish_killed_before_the_file_lands(
                media, b"second render", ImageEditSpec(rotate=180)
            )

            with claimed_elsewhere(media, claims=_CLAIMS):
                edit_sidecars.sweep_edit_temp_files(root, claims=_CLAIMS)

            self.assertEqual(media.read_bytes(), b"first render")
            self.assertTrue(edit_sidecars.temp_path_for(media).exists())


class RestoreBackupTests(unittest.TestCase):
    def test_the_original_comes_back_and_both_sidecars_go(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_edit_backup(media, b"pristine-original")
            write_edit_spec(media, ImageEditSpec(rotate=180))

            with _CHANGES.begin([media], "render") as change:
                self.assertTrue(edit_sidecars.restore_backup(media, claims=_CLAIMS, change=change))

            self.assertEqual(media.read_bytes(), b"pristine-original")
            self.assertFalse(edit_sidecars.backup_path_for(media).exists())
            self.assertFalse(edit_sidecars.edit_spec_path(media).exists())

    def test_restoring_without_a_backup_is_rejected(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")

            with _CHANGES.begin([media], "render") as change, self.assertRaises(ValueError):
                edit_sidecars.restore_backup(media, claims=_CLAIMS, change=change)

    def test_a_failed_install_keeps_the_backup(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            backup = write_edit_backup(media, b"pristine-original")

            with (
                _CHANGES.begin([media], "render") as change,
                patch(
                    "dataforge.assets.edit_state.publish_replacing", side_effect=OSError("denied")
                ),
                self.assertRaises(OSError),
            ):
                edit_sidecars.restore_backup(media, claims=_CLAIMS, change=change)

            self.assertEqual(backup.read_bytes(), b"pristine-original")


@unittest.skipUnless(
    sys.platform in ("win32", "darwin"), "only Windows and macOS let a creation time be set"
)
class CreationTimeTests(unittest.TestCase):
    """The edited file is the same file to the user: only its modified date moves."""

    def assertCreatedAt(self, path: Path, created: float) -> None:
        # macOS reports creation as a float, so a nanosecond round trip may drift a little.
        self.assertAlmostEqual(path.stat().st_birthtime, created, delta=1e-6)

    def test_an_edit_keeps_the_files_creation_time(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            created = media.stat().st_birthtime
            modified = media.stat().st_mtime_ns
            # So the temp file is visibly younger than the original.
            time.sleep(0.05)

            _publish(media, b"rendered", ImageEditSpec(rotate=90))

            self.assertCreatedAt(media, created)
            self.assertGreater(media.stat().st_mtime_ns, modified)
            self.assertEqual(
                edit_sidecars.read_spec(media, ImageEditSpec), ImageEditSpec(rotate=90)
            )

    def test_a_revert_keeps_the_files_creation_time(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            created = media.stat().st_birthtime
            write_edit_backup(media, b"pristine-original")
            time.sleep(0.05)

            with _CHANGES.begin([media], "render") as change:
                self.assertTrue(edit_sidecars.restore_backup(media, claims=_CLAIMS, change=change))

            self.assertEqual(media.read_bytes(), b"pristine-original")
            self.assertCreatedAt(media, created)


class StagedEditTests(unittest.TestCase):
    def test_failed_first_edit_cleans_temp_and_created_backup(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            with (
                _CHANGES.begin([media], "render") as change,
                self.assertRaisesRegex(RuntimeError, "boom"),
            ):
                with edit_sidecars.staged_edit(media, claims=_CLAIMS, change=change) as edit:
                    edit.temp_path.write_bytes(b"partial")
                    self.assertTrue(edit.created_backup)
                    raise RuntimeError("boom")

            self.assertFalse(edit_sidecars.temp_path_for(media).exists())
            self.assertFalse(edit_sidecars.backup_path_for(media).exists())

    def test_failed_follow_up_edit_keeps_existing_backup(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_edit_backup(media, b"pristine")
            with (
                _CHANGES.begin([media], "render") as change,
                self.assertRaisesRegex(RuntimeError, "boom"),
            ):
                with edit_sidecars.staged_edit(media, claims=_CLAIMS, change=change) as edit:
                    edit.temp_path.write_bytes(b"partial")
                    self.assertFalse(edit.created_backup)
                    raise RuntimeError("boom")

            self.assertFalse(edit_sidecars.temp_path_for(media).exists())
            self.assertEqual(edit_sidecars.backup_path_for(media).read_bytes(), b"pristine")

    def test_publish_commits_temp_and_preserves_backup(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            original = media.read_bytes()
            spec = ImageEditSpec(rotate=90)
            with _CHANGES.begin([media], "render") as change:
                with edit_sidecars.staged_edit(media, claims=_CLAIMS, change=change) as edit:
                    edit.temp_path.write_bytes(b"rendered")
                    edit.publish(spec)

            self.assertEqual(media.read_bytes(), b"rendered")
            self.assertEqual(edit_sidecars.backup_path_for(media).read_bytes(), original)
            self.assertEqual(edit_sidecars.read_spec(media, ImageEditSpec), spec)


if __name__ == "__main__":
    unittest.main()

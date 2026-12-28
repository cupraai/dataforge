from __future__ import annotations

from testing_fixtures import (
    create_test_changes,
    isolate_test_database,
    write_edit_spec,
)

isolate_test_database()

_CHANGES = create_test_changes()

import errno
import shutil
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest.mock import patch

from dataforge.assets.constants import CAPTION_BACKUP_DIR_NAME, SYSPROMPT_FILENAME
from dataforge.assets.edit_state import edit_spec_path, publish_rewrite
from dataforge.library.operations.batch_rename import run_rename_media_job
from dataforge.modules.captions.files import read_caption, save_caption, save_issue_findings
from dataforge.modules.captions.instructions import save_instruction_file
from dataforge.modules.captions.operations.backup_captions import (
    back_up_caption,
    run_backup_captions_job,
)
from dataforge.modules.captions.operations.restore_captions import run_restore_captions_job
from dataforge.modules.editing.wire import ImageEditSpec
from dataforge.modules.generation.candidates import write_candidate_sidecar
from dataforge.modules.generation.wire import ComfyCandidateSidecar
from dataforge.modules.review.duplicates import DuplicateFinding, save_duplicate_finding
from dataforge.platform.files.write import copy_file_atomic, write_text_atomic
from testing_fixtures import TempMediaFolder, write_media, write_txt_caption


def _snapshot(folder: Path) -> dict[Path, bytes]:
    return {
        path.relative_to(folder): path.read_bytes() for path in folder.rglob("*") if path.is_file()
    }


_write_text = Path.write_text
_write_bytes = Path.write_bytes


def _failing_atomic_writes():
    """The disk fills up halfway through every atomic write's temporary file."""

    def failing(real):
        def write(path: Path, data, *args, **kwargs):
            if not path.name.startswith(".write-"):
                return real(path, data, *args, **kwargs)
            _write_bytes(path, b"partial")
            raise OSError(errno.ENOSPC, "Disk is full")

        return write

    return patch.multiple(Path, write_text=failing(_write_text), write_bytes=failing(_write_bytes))


def _save_landscape_caption(media: Path) -> None:
    save_caption(
        media, "A landscape.", base_revision=read_caption(media).revision, changes=_CHANGES
    )


def _record_edit(media: Path) -> None:
    if not edit_spec_path(media).exists():
        write_edit_spec(media, ImageEditSpec(rotate=90))
    rewritten = media.with_name(f"rewritten{media.suffix}")
    rewritten.write_bytes(media.read_bytes())
    with _CHANGES.begin([media], "strip") as change:
        publish_rewrite(rewritten, media, claims=_CHANGES.claims, change=change)


def _failed_copy(source, destination, *args, **kwargs) -> None:
    Path(destination).write_bytes(b"partial")
    raise OSError(errno.ENOSPC, "Disk is full")


class SidecarWriteSafetyTests(unittest.TestCase):
    def test_failed_writes_preserve_existing_sidecars(self) -> None:
        writers: dict[str, Callable[[Path], object]] = {
            "caption": _save_landscape_caption,
            "issue": lambda media: save_issue_findings(
                media, "fixes", ["Describe the trees."], revision=None, changes=_CHANGES
            ),
            "duplicate": lambda media: save_duplicate_finding(
                media, DuplicateFinding("sample", 1, "8"), changes=_CHANGES
            ),
            "instructions": lambda media: save_instruction_file(
                media.parent, SYSPROMPT_FILENAME, "Describe the scene.", changes=_CHANGES
            ),
            "edit": _record_edit,
            "candidate": lambda media: write_candidate_sidecar(
                media,
                ComfyCandidateSidecar(
                    source_name=media.name, preset="sample", created_at="2026-01-01T00:00:00.000Z"
                ),
                changes=_CHANGES,
            ),
        }
        for name, writer in writers.items():
            with self.subTest(writer=name):
                self._assert_failed_write_preserves_files(writer)

    def _assert_failed_write_preserves_files(self, writer: Callable[[Path], object]) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "landscape.png")
            writer(media)
            before = _snapshot(root)

            with _failing_atomic_writes(), self.assertRaises(OSError):
                writer(media)

            self.assertEqual(_snapshot(root), before)


class CaptionBackupWriteSafetyTests(unittest.TestCase):
    def test_failed_backup_overwrite_preserves_previous_backup(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "landscape.png")
            write_txt_caption(media, "A landscape.")
            run_backup_captions_job(root, changes=_CHANGES)
            write_txt_caption(media, "An updated landscape.")
            before = _snapshot(root)

            with patch("shutil.copy2", _failed_copy):
                result = run_backup_captions_job(root, changes=_CHANGES)

            self.assertEqual(result["stats"]["write_error"], 1)
            self.assertEqual(_snapshot(root), before)

    def test_failed_restore_preserves_current_caption(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "landscape.png")
            write_txt_caption(media, "A landscape.")
            run_backup_captions_job(root, changes=_CHANGES)
            write_txt_caption(media, "An updated landscape.")
            before = _snapshot(root)

            with _failing_atomic_writes():
                result = run_restore_captions_job(root, changes=_CHANGES)

            self.assertEqual(result["stats"]["write_error"], 1)
            self.assertEqual(_snapshot(root), before)

    def test_failed_automatic_backup_does_not_poison_the_next_attempt(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "landscape.png")
            caption = write_txt_caption(media, "A landscape.")
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()

            with patch("shutil.copy2", _failed_copy):
                with self.assertRaises(OSError):
                    back_up_caption(caption, backup_dir, changes=_CHANGES)

            self.assertEqual(list(backup_dir.iterdir()), [])
            back_up_caption(caption, backup_dir, changes=_CHANGES)
            self.assertEqual((backup_dir / caption.name).read_bytes(), caption.read_bytes())


class RenameFailureSafetyTests(unittest.TestCase):
    def test_partial_group_failure_restores_original_names(self) -> None:
        for phase in (1, 2):
            with self.subTest(phase=phase):
                self._assert_rename_failure_restores_original_names(phase)

    def _assert_rename_failure_restores_original_names(self, phase: int) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "landscape.png")
            write_txt_caption(media, "A landscape.")
            before = _snapshot(root)
            real_rename = Path.rename

            def rename(source, destination):
                destination = Path(destination)
                if source.suffix == ".txt" and (
                    (phase == 1 and source.stem == media.stem)
                    or (phase == 2 and destination.stem == "sample_001")
                ):
                    raise PermissionError("Caption is locked")
                return real_rename(source, destination)

            # The lock never clears, so waiting it out would only slow the test.
            with (
                patch.object(Path, "rename", rename),
                patch("dataforge.platform.files.write.LOCKED_RETRY_DELAYS", ()),
            ):
                result = run_rename_media_job(root, stem="sample", changes=_CHANGES)

            self.assertEqual(result["stats"]["rename_error"], 1)
            self.assertEqual(_snapshot(root), before)


class AtomicPublicationTests(unittest.TestCase):
    def test_failed_publication_preserves_existing_file_and_cleans_temporary_files(self) -> None:
        writers: dict[str, Callable[[Path], object]] = {
            "text": lambda destination: write_text_atomic(destination, "New caption."),
            "copy": lambda destination: copy_file_atomic(
                destination.with_name("source.txt"), destination
            ),
        }
        for name, writer in writers.items():
            with self.subTest(writer=name), TempMediaFolder() as root:
                (root / "source.txt").write_text("New caption.", encoding="utf-8")
                destination = root / "landscape.txt"
                destination.write_text("Original caption.", encoding="utf-8")
                before = _snapshot(root)

                with patch(
                    "dataforge.platform.files.write.os.replace",
                    side_effect=PermissionError("File is locked"),
                ):
                    with self.assertRaises(PermissionError):
                        writer(destination)

                self.assertEqual(_snapshot(root), before)

    def test_backup_created_during_copy_is_preserved_without_overwrite(self) -> None:
        with TempMediaFolder() as root:
            source = root / "source.txt"
            source.write_bytes(b"new caption")
            destination = root / "backup.txt"
            real_copy = shutil.copy2

            def copy(source, target):
                real_copy(source, target)
                destination.write_bytes(b"original caption")

            with patch("dataforge.platform.files.write.shutil.copy2", copy):
                copied = copy_file_atomic(source, destination, overwrite=False)

            self.assertFalse(copied)
            self.assertEqual(destination.read_bytes(), b"original caption")
            self.assertEqual(set(root.iterdir()), {source, destination})


if __name__ == "__main__":
    unittest.main()

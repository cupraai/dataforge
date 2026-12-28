from __future__ import annotations

import json
import os
import time
import unittest
from contextlib import nullcontext, suppress
from datetime import datetime
from pathlib import Path
from unittest import mock

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.assets.candidate_pairing import candidate_path_for
from dataforge.assets.changes import Changes
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.companions import group_target
from dataforge.assets.constants import CAPTION_BACKUP_DIR_NAME, STAGING_DIR_NAME
from dataforge.assets.rename_journal import RENAME_TEMP_PREFIX, rename_media_group
from dataforge.engine.operation import FolderFile, PlanContext, RunContext, Scope
from dataforge.library.operations.batch_rename import (
    BATCH_RENAME_OPERATION,
    MAX_RENAME_JOURNAL_BYTES,
    RENAME_JOURNAL_NAME,
    _rollback_after_phase2_failure,
    build_target_name,
    list_rename_media,
    normalize_name_stem,
    normalize_start_number,
    plan_batch_rename,
    restore_interrupted_rename,
    run_rename_media_job,
    sequence_padding,
    validate_rename_media_folder,
)
from dataforge.library.wire import BatchRenameJobSettings
from dataforge.modules.captions.files import issue_file_path
from dataforge.modules.generation.candidates import (
    candidate_sidecar_path,
    read_candidate_sidecar,
    validate_candidate_destination,
    write_candidate_sidecar,
)
from dataforge.modules.generation.wire import ComfyCandidateSidecar
from testing_fixtures import (
    ProcessKilled,
    TempMediaFolder,
    claimed_elsewhere,
    create_test_changes,
    create_test_db,
    get_test_context,
    write_issue_sidecar,
    write_media,
    write_mp4_video,
    write_txt_caption,
)


def _changes() -> Changes:
    return get_test_context().changes


def _rename_group(source: Path, target: Path) -> None:
    ctx = get_test_context()
    rename_media_group(source, target, companions=ctx.companions, db=ctx.db)


class RenameMediaHelpersTests(unittest.TestCase):
    def test_sequence_padding_uses_at_least_three_digits(self) -> None:
        self.assertEqual(sequence_padding(3), 3)
        self.assertEqual(sequence_padding(99), 3)
        self.assertEqual(sequence_padding(100), 3)
        self.assertEqual(sequence_padding(1000), 4)

    def test_build_target_name(self) -> None:
        self.assertEqual(build_target_name("portugal", 1, 3, ".png"), "portugal_001.png")

    def test_sequence_padding_counts_from_the_start_number(self) -> None:
        # The highest number decides the width.
        self.assertEqual(sequence_padding(5, 996), 4)
        self.assertEqual(sequence_padding(5, 100), 3)

    def test_normalize_start_number_rejects_invalid_values(self) -> None:
        self.assertEqual(normalize_start_number("42"), 42)
        with self.assertRaisesRegex(ValueError, "whole number"):
            normalize_start_number("ten")
        with self.assertRaisesRegex(ValueError, "negative"):
            normalize_start_number(-1)

    def test_normalize_name_stem_rejects_invalid_values(self) -> None:
        with self.assertRaisesRegex(ValueError, "cannot be empty"):
            normalize_name_stem("   ")
        with self.assertRaisesRegex(ValueError, "invalid characters"):
            normalize_name_stem("bad/name")


class RenameMediaListingTests(unittest.TestCase):
    def test_lists_supported_media_oldest_to_newest(self) -> None:
        with TempMediaFolder() as root:
            older = write_media(root, "older.png")
            newer = write_media(root, "newer.png")
            write_mp4_video(root, "clip.mp4")
            (root / "notes.txt").write_text("ignore", encoding="utf-8")

            now = time.time()
            os.utime(older, (now - 20, now - 20))
            os.utime(newer, (now - 10, now - 10))

            names = [path.name for path in list_rename_media(root)]

            self.assertEqual(names, ["older.png", "newer.png", "clip.mp4"])

    def test_validate_requires_supported_media(self) -> None:
        with TempMediaFolder() as root:
            with self.assertRaisesRegex(ValueError, "No supported images or videos"):
                validate_rename_media_folder(root, stem="sample", changes=_changes())


class RenameMediaJobTests(unittest.TestCase):
    def test_renames_media_and_sidecars_with_numbered_stem(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "alpha.png")
            second = write_media(root, "beta.png")
            write_txt_caption(first, "Caption one.")

            now = time.time()
            os.utime(first, (now - 20, now - 20))
            os.utime(second, (now - 10, now - 10))

            result = run_rename_media_job(root, stem="portugal", changes=_changes())

            self.assertEqual(result["total"], 2)
            self.assertEqual(result["stats"]["success"], 2)
            self.assertTrue((root / "portugal_001.png").is_file())
            self.assertTrue((root / "portugal_002.png").is_file())
            self.assertEqual(
                (root / "portugal_001.txt").read_text(encoding="utf-8").strip(),
                "Caption one.",
            )
            self.assertFalse(first.exists())
            self.assertFalse(second.exists())

    def test_numbers_from_the_requested_start_number(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "alpha.png")
            second = write_media(root, "beta.png")
            write_txt_caption(first, "Caption one.")

            now = time.time()
            os.utime(first, (now - 20, now - 20))
            os.utime(second, (now - 10, now - 10))

            result = run_rename_media_job(root, stem="portugal", start_number=7, changes=_changes())

            self.assertEqual(result["stats"]["success"], 2)
            self.assertTrue((root / "portugal_007.png").is_file())
            self.assertTrue((root / "portugal_008.png").is_file())
            self.assertTrue((root / "portugal_007.txt").is_file())

    def test_start_number_widens_padding_when_the_sequence_passes_999(self) -> None:
        with TempMediaFolder() as root:
            first = write_media(root, "alpha.png")
            second = write_media(root, "beta.png")

            now = time.time()
            os.utime(first, (now - 20, now - 20))
            os.utime(second, (now - 10, now - 10))

            run_rename_media_job(root, stem="portugal", start_number=999, changes=_changes())

            self.assertTrue((root / "portugal_0999.png").is_file())
            self.assertTrue((root / "portugal_1000.png").is_file())

    def test_rejects_conflicts_against_the_start_number_range(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            (root / "portugal_005.png").mkdir()

            validate_rename_media_folder(root, stem="portugal", changes=_changes())
            with self.assertRaisesRegex(ValueError, "already exists"):
                validate_rename_media_folder(
                    root, stem="portugal", start_number=5, changes=_changes()
                )

    def test_renames_txt_json_and_issue_sidecars(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            write_txt_caption(media, "Caption one.")
            shadowed = media.with_suffix(".json")
            shadowed.write_text('{"description": "Json caption."}\n', encoding="utf-8")
            write_issue_sidecar(media, 'Change "standing" to "kneeling".')

            result = run_rename_media_job(root, stem="portugal", changes=_changes())

            self.assertEqual(result["stats"]["success"], 1)
            self.assertTrue((root / "portugal_001.png").is_file())
            self.assertEqual(
                (root / "portugal_001.txt").read_text(encoding="utf-8").strip(),
                "Caption one.",
            )
            self.assertFalse(shadowed.exists())
            self.assertTrue((root / "portugal_001.json").is_file())
            self.assertIn(
                'Change \\"standing\\" to \\"kneeling\\".',
                (root / "portugal_001.png.issue.json").read_text(encoding="utf-8"),
            )
            self.assertFalse(issue_file_path(media).exists())

    def test_renames_issue_sidecar_when_no_json_caption_exists(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "alpha.png")
            write_issue_sidecar(media, 'Change "standing" to "kneeling".')

            run_rename_media_job(root, stem="portugal", changes=_changes())

            self.assertTrue((root / "portugal_001.png.issue.json").is_file())
            self.assertFalse((root / "portugal_001.json").exists())

    def test_rejects_conflicting_target_names_for_selection(self) -> None:
        with TempMediaFolder() as root:
            selected = write_media(root, "photo.png")
            write_media(root, "keeper.png")
            # The target name when only one file is selected.
            write_media(root, "portugal_001.png")

            # Full-folder validation may pass; the selection must reject.
            with self.assertRaisesRegex(ValueError, "already exists"):
                validate_rename_media_folder(
                    root, stem="portugal", selected_paths=[selected], changes=_changes()
                )

    def test_rejects_sidecar_target_conflict(self) -> None:
        with TempMediaFolder() as root:
            selected = write_media(root, "photo.png")
            write_txt_caption(selected, "sidecar content")
            # Collides with the .txt target, not the media target.
            (root / "portugal_001.txt").write_text("colliding sidecar", encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "already exists"):
                validate_rename_media_folder(
                    root, stem="portugal", selected_paths=[selected], changes=_changes()
                )

    def test_renames_the_backed_up_caption_with_its_media(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "photo.png")
            write_txt_caption(photo, "Edited caption.")
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            (backup_dir / "photo.txt").write_text("Original caption.", encoding="utf-8")
            (backup_dir / "unrelated.txt").write_text("Someone else's.", encoding="utf-8")

            result = run_rename_media_job(root, stem="portugal", changes=_changes())

            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(
                (backup_dir / "portugal_001.txt").read_text(encoding="utf-8"), "Original caption."
            )
            self.assertEqual(
                (root / "portugal_001.txt").read_text(encoding="utf-8").strip(), "Edited caption."
            )
            self.assertFalse((backup_dir / "photo.txt").exists())
            self.assertTrue((backup_dir / "unrelated.txt").is_file())

    def test_rejects_a_backed_up_caption_target_conflict(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            (backup_dir / "photo.txt").write_text("Original caption.", encoding="utf-8")
            (backup_dir / "portugal_001.txt").write_text("A stale backup.", encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "already exists"):
                validate_rename_media_folder(root, stem="portugal", changes=_changes())

    def test_cancel_restores_the_backed_up_caption_name(self) -> None:
        with TempMediaFolder() as root:
            files = [write_media(root, name) for name in ("a.png", "b.png")]
            backup_dir = root / CAPTION_BACKUP_DIR_NAME
            backup_dir.mkdir()
            (backup_dir / "a.txt").write_text("Original caption.", encoding="utf-8")
            now = time.time()
            for index, path in enumerate(files):
                os.utime(path, (now - 30 + index, now - 30 + index))

            cancel = {"armed": False}

            def on_progress(*_args: object) -> None:
                cancel["armed"] = True

            result = run_rename_media_job(
                root,
                stem="sample",
                on_progress=on_progress,
                should_cancel=lambda: cancel["armed"],
                changes=_changes(),
            )

            self.assertGreater(result["stats"]["cancelled"], 0)
            self.assertEqual([path.name for path in backup_dir.iterdir()], ["a.txt"])

    def _stage_candidate(self, media: Path, name: str) -> Path:
        staging = media.parent / STAGING_DIR_NAME
        staging.mkdir(exist_ok=True)
        candidate = write_media(staging, name)
        write_candidate_sidecar(
            candidate,
            ComfyCandidateSidecar(source_name=media.name, preset="upscale", created_at="now"),
            changes=_changes(),
        )
        return candidate

    def test_renames_the_staged_candidate_so_it_still_pairs(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "photo.jpg")
            self._stage_candidate(photo, "photo.png")

            result = run_rename_media_job(root, stem="portugal", changes=_changes())

            self.assertEqual(result["stats"]["success"], 1)
            renamed = root / "portugal_001.jpg"
            candidate = root / STAGING_DIR_NAME / "portugal_001.png"
            self.assertEqual(candidate_path_for(renamed), candidate)
            self.assertFalse((root / STAGING_DIR_NAME / "photo.png").exists())
            self.assertFalse(candidate_sidecar_path(root / STAGING_DIR_NAME / "photo.png").exists())
            record = read_candidate_sidecar(candidate)
            assert record is not None
            self.assertEqual(record.source_name, "portugal_001.jpg")
            # Its own candidate is not a stranger's.
            validate_candidate_destination(renamed, candidate)

    def test_renames_a_same_name_candidate(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "photo.png")
            self._stage_candidate(photo, "photo.png")

            run_rename_media_job(root, stem="portugal", changes=_changes())

            self.assertEqual(
                candidate_path_for(root / "portugal_001.png"),
                root / STAGING_DIR_NAME / "portugal_001.png",
            )

    def test_rejects_a_staged_candidate_target_conflict(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "photo.jpg")
            self._stage_candidate(photo, "photo.png")
            write_media(root / STAGING_DIR_NAME, "portugal_001.png")

            with self.assertRaisesRegex(ValueError, "already exists"):
                validate_rename_media_folder(root, stem="portugal", changes=_changes())

    def test_rejects_a_sibling_that_would_claim_the_renamed_candidate(self) -> None:
        with TempMediaFolder() as root:
            photo = write_media(root, "photo.jpg")
            self._stage_candidate(photo, "photo.png")
            write_media(root, "portugal_001.png")

            with self.assertRaisesRegex(ValueError, "already exists"):
                validate_rename_media_folder(
                    root, stem="portugal", selected_paths=[photo], changes=_changes()
                )

    def test_cancel_restores_the_staged_candidate(self) -> None:
        with TempMediaFolder() as root:
            files = [write_media(root, name) for name in ("a.jpg", "b.jpg")]
            self._stage_candidate(files[0], "a.png")
            now = time.time()
            for index, path in enumerate(files):
                os.utime(path, (now - 30 + index, now - 30 + index))

            cancel = {"armed": False}

            def on_progress(*_args: object) -> None:
                cancel["armed"] = True

            run_rename_media_job(
                root,
                stem="sample",
                on_progress=on_progress,
                should_cancel=lambda: cancel["armed"],
                changes=_changes(),
            )

            candidate = candidate_path_for(root / "a.jpg")
            self.assertEqual(candidate, root / STAGING_DIR_NAME / "a.png")
            assert candidate is not None
            record = read_candidate_sidecar(candidate)
            assert record is not None
            self.assertEqual(record.source_name, "a.jpg")

    def test_refuses_while_a_file_is_rendering_or_being_accepted(self) -> None:
        # Either would write back under the old name.
        for activity in ("render", "settle"):
            with self.subTest(activity=activity), TempMediaFolder() as root:
                media = write_media(root, "photo.png")

                with (
                    claimed_elsewhere(media, activity=activity),
                    self.assertRaisesRegex(ValueError, "is being changed"),
                ):
                    validate_rename_media_folder(root, stem="portugal", changes=_changes())

    def test_progress_counts_files_not_rename_passes(self) -> None:
        with TempMediaFolder() as root:
            for name in ("a.png", "b.png", "c.png"):
                write_media(root, name)

            progress_samples: list[tuple[int, int]] = []

            def on_progress(
                _path: str,
                _name: str,
                processed: int,
                total: int,
                _stats: dict[str, int],
            ) -> None:
                progress_samples.append((processed, total))

            result = run_rename_media_job(
                root, stem="sample", on_progress=on_progress, changes=_changes()
            )

            self.assertEqual(result["total"], 3)
            self.assertEqual(result["stats"]["success"], 3)
            self.assertEqual([total for _processed, total in progress_samples], [3] * 6)
            self.assertEqual(
                [processed for processed, _total in progress_samples],
                [1, 1, 2, 2, 3, 3],
            )
            processed_values = [processed for processed, _total in progress_samples]
            self.assertEqual(processed_values, sorted(processed_values))
            self.assertTrue(all(processed <= total for processed, total in progress_samples))

    def test_cancel_during_the_second_pass_restores_every_original_name(self) -> None:
        with TempMediaFolder() as root:
            files = [write_media(root, name) for name in ("a.png", "b.png", "c.png")]
            write_txt_caption(files[0], "Caption one.")
            now = time.time()
            for index, path in enumerate(files):
                os.utime(path, (now - 30 + index, now - 30 + index))

            cancel = {"armed": False}

            def on_progress(
                _path: str,
                _name: str,
                _processed: int,
                _total: int,
                stats: dict[str, int],
            ) -> None:
                if stats.get("success", 0) > 0:
                    cancel["armed"] = True

            result = run_rename_media_job(
                root,
                stem="sample",
                on_progress=on_progress,
                should_cancel=lambda: cancel["armed"],
                changes=_changes(),
            )

            self.assertGreater(result["stats"]["cancelled"], 0)
            self.assertTrue((root / "a.png").is_file())
            self.assertTrue((root / "b.png").is_file())
            self.assertTrue((root / "c.png").is_file())
            self.assertTrue((root / "a.txt").is_file())
            self.assertFalse((root / "sample_001.png").exists())
            self.assertFalse((root / "sample_001.txt").exists())
            self.assertFalse((root / "sample_002.png").exists())
            self.assertFalse((root / "sample_003.png").exists())


class RenameMediaInterruptionTests(unittest.TestCase):
    """Antivirus and indexers open a file as soon as it appears."""

    def _flaky_rename(self, failures: dict[str, OSError]):
        real_rename = Path.rename

        def rename(path: Path, target: str | Path) -> Path:
            error = failures.pop(Path(target).name, None)
            if error is not None:
                raise error
            return real_rename(path, target)

        return mock.patch.object(Path, "rename", rename)

    def _write_in_order(self, root: Path, *names: str) -> list[Path]:
        files = [write_media(root, name) for name in names]
        now = time.time()
        for index, path in enumerate(files):
            os.utime(path, (now - 30 + index, now - 30 + index))
        return files

    def test_waits_out_another_process_holding_the_file_open(self) -> None:
        with TempMediaFolder() as root:
            self._write_in_order(root, "a.png")
            locked = PermissionError(13, "The file is being used by another process")

            with self._flaky_rename({"portugal_001.png": locked}):
                result = run_rename_media_job(root, stem="portugal", changes=_changes())

            self.assertEqual(result["stats"]["success"], 1)
            self.assertEqual(sorted(path.name for path in root.iterdir()), ["portugal_001.png"])

    def test_logs_the_original_name_of_a_file_it_could_not_restore(self) -> None:
        with TempMediaFolder() as root:
            self._write_in_order(root, "a.png", "b.png")
            failures = {
                "portugal_002.png": OSError(5, "Input/output error"),
                "a.png": OSError(5, "Input/output error"),
            }

            with (
                self._flaky_rename(failures),
                self.assertLogs("dataforge.library.operations.batch_rename", "ERROR") as logs,
            ):
                result = run_rename_media_job(root, stem="portugal", changes=_changes())

            self.assertEqual(result["stats"]["rename_error"], 1)
            self.assertTrue((root / "b.png").is_file())
            self.assertTrue((root / ".__df_rename_media_1.png").is_file())
            self.assertTrue(
                any("a.png" in line and ".__df_rename_media_1.png" in line for line in logs.output)
            )

    def test_refuses_while_files_from_an_interrupted_rename_remain(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "photo.png")
            leftover = write_media(root, ".__df_rename_media_1.png")
            write_txt_caption(leftover, "Caption one.")

            with self.assertRaisesRegex(ValueError, r"\.__df_rename_media_1\..*interrupted"):
                validate_rename_media_folder(root, stem="portugal", changes=_changes())
            self.assertNotIn(leftover, list_rename_media(root))
            self.assertTrue(leftover.with_suffix(".txt").is_file())

    def test_renaming_a_file_onto_its_own_name_keeps_its_sidecars(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_txt_caption(media, "Caption one.")

            _rename_group(media, media)

            self.assertEqual(
                media.with_suffix(".txt").read_text(encoding="utf-8").strip(), "Caption one."
            )


def _killed_after(renames: int):
    """Lets ``renames`` group renames through, then dies on the next."""
    done = {"count": 0}

    def rename(
        source: Path,
        target: Path,
        *,
        companions=None,
        db=None,
        change=None,
        repoint: bool = True,
        repoint_from: Path | None = None,
    ) -> None:
        if done["count"] == renames:
            raise ProcessKilled
        done["count"] += 1
        ctx = get_test_context()
        rename_media_group(
            source,
            target,
            companions=companions or ctx.companions,
            db=db or ctx.db,
            change=change,
            repoint=repoint,
            repoint_from=repoint_from,
        )

    return mock.patch("dataforge.library.operations.batch_rename.rename_media_group", rename)


class RenameMediaRestartTests(unittest.TestCase):
    """A rename the server died in must give every file its name back."""

    def _captioned_in_order(self, root: Path, *names: str) -> None:
        now = time.time()
        for index, name in enumerate(names):
            media = write_media(root, name)
            write_txt_caption(media, f"Caption of {name}.")
            os.utime(media, (now - 30 + index, now - 30 + index))

    def _assert_original_names(self, root: Path, *names: str) -> None:
        expected = {name for media in names for name in (media, f"{Path(media).stem}.txt")}
        self.assertEqual({path.name for path in root.iterdir()}, expected)
        for media in names:
            caption = (root / f"{Path(media).stem}.txt").read_text(encoding="utf-8").strip()
            self.assertEqual(caption, f"Caption of {media}.")

    def _kill(self, root: Path, renames: int) -> None:
        with _killed_after(renames), suppress(ProcessKilled):
            run_rename_media_job(root, stem="sample", changes=_changes())
        self.assertTrue((root / RENAME_JOURNAL_NAME).is_file())

    def test_a_rename_killed_in_the_first_pass_is_undone(self) -> None:
        with TempMediaFolder() as root:
            self._captioned_in_order(root, "a.png", "b.png", "c.png")
            self._kill(root, renames=2)

            with self.assertLogs("dataforge.library.operations.batch_rename", "WARNING"):
                restore_interrupted_rename(root, changes=_changes())

            self._assert_original_names(root, "a.png", "b.png", "c.png")

    def test_a_rename_killed_in_the_second_pass_is_undone(self) -> None:
        """The targets reuse original names, so only the journal knows which file is which."""
        with TempMediaFolder() as root:
            self._captioned_in_order(root, "x.png", "sample_001.png", "sample_002.png")
            # All three to temporary names, then x.png onto sample_001.png.
            self._kill(root, renames=4)

            with self.assertLogs("dataforge.library.operations.batch_rename", "WARNING"):
                restore_interrupted_rename(root, changes=_changes())

            self._assert_original_names(root, "x.png", "sample_001.png", "sample_002.png")

    def test_the_next_rename_puts_the_names_back_first(self) -> None:
        with TempMediaFolder() as root:
            self._captioned_in_order(root, "a.png", "b.png")
            self._kill(root, renames=3)

            with self.assertLogs("dataforge.library.operations.batch_rename", "WARNING"):
                result = run_rename_media_job(root, stem="sample", changes=_changes())

            self.assertEqual(result["stats"]["success"], 2)
            self.assertEqual(
                (root / "sample_001.txt").read_text(encoding="utf-8").strip(), "Caption of a.png."
            )
            self.assertFalse((root / RENAME_JOURNAL_NAME).exists())

    def test_a_finished_or_cancelled_rename_leaves_no_journal(self) -> None:
        with TempMediaFolder() as root:
            self._captioned_in_order(root, "a.png", "b.png")
            run_rename_media_job(
                root, stem="sample", should_cancel=lambda: True, changes=_changes()
            )
            self.assertFalse((root / RENAME_JOURNAL_NAME).exists())

            run_rename_media_job(root, stem="sample", changes=_changes())
            self.assertFalse((root / RENAME_JOURNAL_NAME).exists())
            self.assertTrue((root / "sample_002.png").is_file())

    def test_a_folder_without_a_journal_is_left_alone(self) -> None:
        with TempMediaFolder() as root:
            self._captioned_in_order(root, "a.png")

            restore_interrupted_rename(root, changes=_changes())

            self._assert_original_names(root, "a.png")


class SharedStemRenameTests(unittest.TestCase):
    def test_each_renamed_sibling_keeps_the_caption_they_shared(self) -> None:
        with TempMediaFolder() as root:
            jpg = write_media(root, "pair.jpg")
            png = write_media(root, "pair.png")
            write_txt_caption(jpg, "Shared.")
            now = time.time()
            os.utime(jpg, (now - 20, now - 20))
            os.utime(png, (now - 10, now - 10))

            result = run_rename_media_job(root, stem="sample", changes=_changes())

            self.assertEqual(result["stats"]["success"], 2)
            for name in ("sample_001.txt", "sample_002.txt"):
                self.assertEqual((root / name).read_text(encoding="utf-8").strip(), "Shared.")
            self.assertFalse((root / "pair.txt").exists())

    def test_renaming_one_sibling_leaves_the_other_its_caption(self) -> None:
        with TempMediaFolder() as root:
            jpg = write_media(root, "pair.jpg")
            png = write_media(root, "pair.png")
            write_txt_caption(jpg, "Shared.")

            run_rename_media_job(root, stem="sample", selected_paths=[jpg], changes=_changes())

            self.assertTrue(png.is_file())
            self.assertEqual((root / "pair.txt").read_text(encoding="utf-8").strip(), "Shared.")
            self.assertEqual(
                (root / "sample_001.txt").read_text(encoding="utf-8").strip(), "Shared."
            )

    def test_journal_rejects_traversal_bad_entries_symlinks_and_oversized_files(self) -> None:
        bad_entries = [
            ["../escape.png", "tmp.png", "dst.png"],
            [r"C:\outside.png", "tmp.png", "dst.png"],
            ["C:relative.png", "tmp.png", "dst.png"],
            [r"\\host\share\a.png", "tmp.png", "dst.png"],
            ["a.png", "tmp\x00.png", "dst.png"],
            ["a.png", "tmp.png", "sub/dst.png"],
            ["..", "tmp.png", "dst.png"],
        ]
        for entry in bad_entries:
            with self.subTest(entry=entry), TempMediaFolder() as root:
                write_media(root, "photo.png")
                (root / RENAME_JOURNAL_NAME).write_text(
                    json.dumps({"phase": 1, "entries": [entry]}), encoding="utf-8"
                )
                with self.assertRaises(ValueError):
                    validate_rename_media_folder(root, stem="item", changes=_changes())

        with TempMediaFolder() as root:
            journal = root / RENAME_JOURNAL_NAME
            journal.write_text("{}", encoding="utf-8")

            with mock.patch.object(Path, "is_symlink", return_value=True):
                with self.assertRaisesRegex(ValueError, "symlink"):
                    restore_interrupted_rename(root, changes=_changes())

            fake_stat = os.stat_result(
                (0o100644, 0, 0, 1, 0, 0, MAX_RENAME_JOURNAL_BYTES + 1, 0, 0, 0)
            )
            with mock.patch.object(Path, "stat", return_value=fake_stat):
                with self.assertRaisesRegex(ValueError, "too large"):
                    restore_interrupted_rename(root, changes=_changes())

    def test_group_target_and_uppercase_batch_rename_preserve_whole_filename_sidecars(self) -> None:
        folder = Path("/tmp/set")
        src = folder / "photo.PNG"
        dst = folder / "item_001.png"
        self.assertEqual(
            group_target(src, dst, folder / "photo.PNG.bak"), folder / "item_001.png.bak"
        )
        self.assertEqual(group_target(src, dst, folder / "photo.txt"), folder / "item_001.txt")

        with TempMediaFolder() as root:
            media = write_media(root, "IMG_001.PNG")
            (root / "IMG_001.PNG.bak").write_bytes(media.read_bytes())
            (root / "IMG_001.PNG.edit.json").write_text("{}", encoding="utf-8")
            (root / "IMG_001.txt").write_text("caption", encoding="utf-8")

            result = run_rename_media_job(root, stem="set", changes=_changes())
            self.assertEqual(result["stats"]["success"], 1)  # type: ignore[index]

            self.assertTrue((root / "set_001.png").is_file())
            self.assertTrue((root / "set_001.png.bak").is_file())
            self.assertTrue((root / "set_001.png.edit.json").is_file())
            self.assertTrue((root / "set_001.txt").is_file())
            leftovers = [p for p in root.iterdir() if p.name.startswith(RENAME_TEMP_PREFIX)]
            self.assertEqual(leftovers, [])
            validate_rename_media_folder(root, stem="next", changes=_changes())

    def test_rename_media_group_refuses_overwrite_and_keeps_identical_sidecar_on_failure(
        self,
    ) -> None:
        with TempMediaFolder() as root:
            a = write_media(root, "a.png")
            b = write_media(root, "b.png")
            with self.assertRaises(FileExistsError):
                _rename_group(a, b)
            self.assertTrue(a.is_file())
            self.assertTrue(b.is_file())

        with TempMediaFolder() as root:
            a = write_media(root, "a.png")
            a_txt = root / "a.txt"
            a_txt.write_text("identical", encoding="utf-8")
            a_bak = root / "a.png.bak"
            a_bak.write_bytes(b"original-bak")
            b_txt = root / "b.txt"
            b_txt.write_text("identical", encoding="utf-8")

            real_rename = Path.rename

            def fail_on_bak(self_path: Path, target: Path) -> Path:
                if self_path.name == "a.png.bak":
                    raise OSError("bak locked")
                return real_rename(self_path, target)

            with mock.patch.object(Path, "rename", autospec=True, side_effect=fail_on_bak):
                with self.assertRaises(OSError):
                    _rename_group(a, root / "b.png")

            self.assertTrue(a.is_file())
            self.assertTrue(a_txt.is_file())
            self.assertTrue(b_txt.is_file())
            self.assertTrue(a_bak.is_file())

    def test_phase2_rollback_aborts_and_keeps_journal_when_undo_second_pass_fails(self) -> None:
        with TempMediaFolder() as root:
            a = root / "a.png"
            b = root / "b.png"
            c = root / "c.png"
            temp1 = root / f"{RENAME_TEMP_PREFIX}1.png"
            temp2 = root / f"{RENAME_TEMP_PREFIX}2.png"
            b.write_bytes(b"contents-of-a")
            temp2.write_bytes(b"contents-of-b")

            entries = [(a, temp1, b), (b, temp2, c)]
            (root / RENAME_JOURNAL_NAME).write_text(
                json.dumps(
                    {
                        "phase": 2,
                        "entries": [
                            [a.name, temp1.name, b.name],
                            [b.name, temp2.name, c.name],
                        ],
                    }
                ),
                encoding="utf-8",
            )

            real_rename = rename_media_group

            def fail_moving_b_back(
                src: Path,
                dst: Path,
                *,
                companions=None,
                db=None,
                change=None,
                repoint: bool = True,
                repoint_from: Path | None = None,
            ) -> None:
                if src == b and dst == temp1:
                    raise OSError("locked target")
                ctx = get_test_context()
                real_rename(
                    src,
                    dst,
                    companions=companions or ctx.companions,
                    db=db or ctx.db,
                    change=change,
                    repoint=repoint,
                    repoint_from=repoint_from,
                )

            with (
                mock.patch(
                    "dataforge.library.operations.batch_rename.rename_media_group",
                    side_effect=fail_moving_b_back,
                ),
                self.assertLogs("dataforge.library.operations.batch_rename", level="WARNING"),
            ):
                self.assertFalse(_rollback_after_phase2_failure(root, entries, changes=_changes()))
                self.assertEqual(b.read_bytes(), b"contents-of-a")
                self.assertEqual(temp2.read_bytes(), b"contents-of-b")

                restore_interrupted_rename(root, changes=_changes())
                self.assertTrue((root / RENAME_JOURNAL_NAME).is_file())
                self.assertEqual(b.read_bytes(), b"contents-of-a")
                self.assertEqual(temp2.read_bytes(), b"contents-of-b")


class _StubFolderView:
    """In-memory ``FolderView`` for verifying golden ``batch_rename`` plan scenarios."""

    def __init__(self, folder: Path, items: list[FolderFile]) -> None:
        self._folder = folder
        self._items = items

    @property
    def folder(self) -> Path:
        return self._folder

    def files(self, _scope: Scope) -> list[FolderFile]:
        return list(self._items)

    def resolve_paths(self, _requested: list[str] | None) -> list[Path] | None:
        return None

    def duration_of(self, item: FolderFile) -> float | None:
        return item.duration

    def dimensions_of(self, item: FolderFile) -> tuple[int, int] | None:
        if item.width is None or item.height is None:
            return None
        return (item.width, item.height)


class BatchRenameOperationTests(unittest.TestCase):
    def test_server_plan_matches_every_golden_batch_rename_scenario(self) -> None:
        golden_path = Path(__file__).resolve().parents[3] / "testdata" / "golden_job_plans.json"
        golden = json.loads(golden_path.read_text(encoding="utf-8"))
        files_by_key = golden["files"]
        file_sets = golden["file_sets"]
        scenarios = [s for s in golden["scenarios"] if s["job_type"] == "batch_rename"]
        self.assertEqual(len(scenarios), 8)

        folder = Path("/dataset")
        for scenario in scenarios:
            with self.subTest(scenario=scenario["id"]):
                raw_items = [files_by_key[key] for key in file_sets[scenario["input"]["file_set"]]]
                folder_files = []
                for item in raw_items:
                    mtime = datetime.fromisoformat(item["modified_at"]).timestamp()
                    folder_files.append(
                        FolderFile(
                            name=item["name"],
                            path=folder / item["name"],
                            media_type=item["media_type"],
                            mtime=mtime,
                            mtime_ns=int(mtime * 1_000_000_000),
                            size=item["size"],
                            has_backup=item["has_backup"],
                            duration=item["duration"],
                            width=item["width"],
                            height=item["height"],
                        )
                    )
                raw_settings = scenario["input"]["settings"]
                typed = BatchRenameJobSettings.model_construct(**raw_settings)
                ctx = PlanContext(
                    folder_view=_StubFolderView(folder, folder_files),
                    settings=get_test_context().settings.effective(),
                )
                plan = plan_batch_rename(ctx, Scope(folder=folder), typed)
                expected = scenario["expected"]

                expected_problem = (
                    expected["problems"][0]["message"] if expected["problems"] else None
                )
                self.assertEqual(plan.problem, expected_problem)
                self.assertEqual(plan.action_count, expected["action_count"])
                self.assertEqual(plan.makes, expected["makes"])
                self.assertEqual(plan.generates, expected["generates"])
                self.assertEqual(plan.verb, expected["verb"])
                self.assertEqual(plan.note, expected["note"])
                self.assertEqual(BATCH_RENAME_OPERATION.undo_kind, expected["undo_kind"])

                self.assertEqual(
                    [
                        {
                            "key": entry.key,
                            "tone": entry.tone,
                            "label": entry.label,
                            "count": entry.count,
                        }
                        for entry in plan.legend
                    ],
                    expected["legend"],
                )

                legend_by_key = {entry.key: entry for entry in plan.legend}
                ticks = [
                    {
                        "name": entry.name,
                        "tone": legend_by_key[entry.effect].tone,
                        "active": legend_by_key[entry.effect].active,
                        "height": 0.95 if legend_by_key[entry.effect].active else 0.35,
                        "detail": entry.text or legend_by_key[entry.effect].label,
                    }
                    for entry in plan.files
                ]
                self.assertEqual(ticks, expected["ticks"])
                active_files = [
                    entry.name for entry in plan.files if legend_by_key[entry.effect].active
                ]
                self.assertEqual(active_files, expected["active_files"])

                if "rename_preview" in expected:
                    ordered = sorted(
                        [item for item in folder_files if item.name in active_files],
                        key=lambda item: (item.mtime, item.name.lower()),
                    )
                    padding = sequence_padding(len(ordered), raw_settings["start_number"])
                    preview = [
                        {
                            "source": item.name,
                            "target": build_target_name(
                                raw_settings["stem"].strip(),
                                index,
                                padding,
                                item.path.suffix.lower(),
                            ),
                        }
                        for index, item in enumerate(ordered, start=raw_settings["start_number"])
                    ]
                    self.assertEqual(preview, expected["rename_preview"])

    def test_operation_contract_prepare_run_verdict_and_memory(self) -> None:
        op = BATCH_RENAME_OPERATION
        self.assertEqual(op.id, "batch_rename")
        self.assertEqual(op.label, "Rename")
        self.assertTrue(op.step_last)
        self.assertEqual(op.undo_kind, "irreversible")
        self.assertIs(op.step_settings, BatchRenameJobSettings)
        self.assertIsNotNone(op.prepare)
        self.assertIsNotNone(op.memory)

        root = self.enterContext(TempMediaFolder())
        db = create_test_db(root / "op_changes.db")
        self.addCleanup(db.close_all_connections)
        changes = create_test_changes(db=db, claims=ClaimRegistry())

        dataset = root / "dataset"
        dataset.mkdir()
        first = write_media(dataset, "alpha.png")
        second = write_media(dataset, "beta.png")
        write_txt_caption(first, "First caption.")
        now = time.time()
        os.utime(first, (now - 20, now - 20))
        os.utime(second, (now - 10, now - 10))

        progress: list[tuple[int, int]] = []
        app_ctx = get_test_context()
        ctx = RunContext(
            run_id="run-rename-1",
            changes=changes,
            compute=app_ctx.compute,
            settings=app_ctx.settings.effective(),
            should_cancel=lambda: False,
            on_progress=lambda _p, _n, done, total, _st: progress.append((done, total)),
            slot=lambda _r: nullcontext(),
            undo_journal=lambda _rec: None,
            thinking_recorder=lambda _t: None,
            events=app_ctx.events,
            media_cache=app_ctx.media_cache,
            claims=app_ctx.claims,
            db=app_ctx.db,
            revisions=app_ctx.revisions,
            trash=app_ctx.trash,
        )
        scope = Scope(folder=dataset)
        settings = BatchRenameJobSettings(stem="shot", start_number=5)

        assert op.prepare is not None
        prepared = op.prepare(ctx, scope, settings)
        result = op.run(ctx, scope, settings, prepared)

        self.assertEqual(result.total, 2)
        self.assertEqual(result.processed, 2)
        self.assertEqual(result.stats["success"], 2)
        self.assertTrue((dataset / "shot_005.png").is_file())
        self.assertTrue((dataset / "shot_006.png").is_file())
        self.assertEqual(
            (dataset / "shot_005.txt").read_text(encoding="utf-8").strip(), "First caption."
        )
        self.assertEqual(changes.list_rows(), [])
        self.assertTrue(progress)

        ok = op.verdict(result.stats, False)
        self.assertEqual(ok.status, "completed")
        self.assertTrue(ok.lets_next_start)

        busy = op.verdict({"total": 2, "success": 1, "busy": 1}, False)
        self.assertEqual(busy.status, "completed")
        self.assertFalse(busy.lets_next_start)

        failed = op.verdict({"total": 2, "success": 0, "rename_error": 1}, False)
        self.assertEqual(failed.status, "failed")
        self.assertIsNotNone(failed.error)
        self.assertFalse(failed.lets_next_start)

        assert op.memory is not None
        folder_key = str(dataset)
        op.memory.save(db, folder_key, settings)
        loaded = op.memory.load(db, folder_key)
        self.assertEqual(loaded, settings)
        assert op.memory.folder_keys is not None
        self.assertIn(folder_key, op.memory.folder_keys(db))
